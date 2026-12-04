import { createHash, randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db/pool';
import { decodeImage } from '../lib/imageUpload';
import { readReceptionSheet, receptionSheetSchema, type ReceptionSheetReader } from '../lib/recepcionVision';
import { requireRecepcionAdmin, type RecepcionRequest } from '../lib/recepcionAuth';
import { ApiError } from '../middlewares/errorHandler';

const input = z.object({ scanId: z.string().uuid(), base64: z.string().min(1).max(666668) }).strict();
interface ScanRow extends RowDataPacket {
  image_hash: string; state: 'pending' | 'complete' | 'failed'; result_json: string | null; fresh: number;
}

export function createReceptionScanRouter(reader: ReceptionSheetReader = readReceptionSheet) {
  const router = Router();
  router.post('/', requireRecepcionAdmin, async (req: RecepcionRequest, res, next) => {
    let lease: string | undefined;
    let identity: (string | number)[] = [];
    try {
      const data = input.parse(req.body);
      const image = decodeImage(data.base64);
      if (image.buffer.length > 500000) throw new ApiError(413, 'La ficha debe pesar menos de 500 KB. Elige otra foto.');
      const hash = createHash('sha256').update(image.buffer).digest('hex');
      identity = [req.recepcionUser!.businessId, req.recepcionUser!.id, data.scanId];
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        await connection.execute(`INSERT IGNORE INTO recepcion_sheet_scans
          (business_id, user_id, scan_id, image_hash, state, lease_token, started_at)
          VALUES (?, ?, ?, ?, 'failed', ?, UTC_TIMESTAMP())`, [...identity, hash, randomUUID()]);
        const [rows] = await connection.execute<ScanRow[]>(`SELECT image_hash, state, result_json,
          (started_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 120 SECOND)) AS fresh
          FROM recepcion_sheet_scans WHERE business_id = ? AND user_id = ? AND scan_id = ? FOR UPDATE`, identity);
        const previous = rows[0];
        if (previous.image_hash !== hash) throw new ApiError(409, 'Esta lectura corresponde a otra foto. Elige la imagen de nuevo.', 'SCAN_ID_REUSED');
        if (previous.state === 'complete' && previous.result_json) {
          const sheet = receptionSheetSchema.parse(JSON.parse(previous.result_json));
          await connection.commit();
          res.json({ sheet });
          return;
        }
        if (previous.state === 'pending' && previous.fresh) throw new ApiError(409, 'La ficha se sigue leyendo. Espera un momento.', 'SCAN_PENDING');
        lease = randomUUID();
        await connection.execute(`UPDATE recepcion_sheet_scans SET state = 'pending', lease_token = ?,
          started_at = UTC_TIMESTAMP(), result_json = NULL WHERE business_id = ? AND user_id = ? AND scan_id = ?`, [lease, ...identity]);
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        lease = undefined;
        throw error;
      } finally { connection.release(); }

      const sheet = receptionSheetSchema.parse(await reader(image));
      await pool.execute(`UPDATE recepcion_sheet_scans SET state = 'complete', result_json = ?
        WHERE business_id = ? AND user_id = ? AND scan_id = ? AND lease_token = ? AND state = 'pending'`,
      [JSON.stringify(sheet), ...identity, lease]);
      res.json({ sheet });
    } catch (error) {
      if (lease) await pool.execute(`UPDATE recepcion_sheet_scans SET state = 'failed'
        WHERE business_id = ? AND user_id = ? AND scan_id = ? AND lease_token = ? AND state = 'pending'`, [...identity, lease]).catch(() => {});
      next(error);
    }
  });
  return router;
}
