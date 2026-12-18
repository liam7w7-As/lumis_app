import { createHash, randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { assertAssistantBeta } from '../lib/assistantBeta';
import { pool } from '../db/pool';
import { decodeImage } from '../lib/imageUpload';
import { assertWritable, consumeUsage } from '../lib/licenses';
import { monthKey, PLANS } from '../lib/plans';
import { resolveReceptionMembership } from '../lib/receptionModule';
import { readReceptionSheet, receptionSheetSchema, type ReceptionSheetReader } from '../lib/recepcionVision';
import { scannerAvailable } from '../lib/imageExtraction';
import { pendingScanReservations, recentMeteredScans } from '../lib/scanReservations';
import { ApiError, unauthorized } from '../middlewares/errorHandler';
import { authenticateUser, type AuthRequest } from '../middlewares/requireAuth';
const inputSchema = z.object({ scanId: z.string().uuid(), base64: z.string().min(1).max(666668), additionalPhotos: z.array(z.string().min(1).max(666668)).max(5).optional() }).strict();
const pending = () => new ApiError(409, 'La ficha se sigue leyendo. Espera un momento y reintenta con la misma foto.', 'SCAN_PENDING');
interface ScanRow extends RowDataPacket {
  image_hash: string; state: 'pending' | 'complete' | 'failed'; result_json: string | null;
  lease_token: string; attempts: number; lease_fresh: number; attempt_fresh: number;
}

/** Recheck the canonical account at reservation and commit, including changes during the external request. */
async function lockAdministrator(connection: PoolConnection, accountId: number, businessId: number, memberId: number) {
  const [rows] = await connection.query<RowDataPacket[]>(`
    SELECT u.enabled,u.role,r.enabled AS member_enabled
    FROM users u JOIN recepcion_users r ON r.lumis_user_id=u.id AND r.business_id=u.business_id
    WHERE u.id=? AND u.business_id=? AND r.id=? FOR UPDATE
  `, [accountId, businessId, memberId]);
  if (!rows[0] || !rows[0].enabled) throw unauthorized('Tu usuario ya no está disponible.');
  if (!rows[0].member_enabled || rows[0].role !== 'admin') {
    throw new ApiError(403, 'Solo el administrador puede escanear fichas en Recepción.', 'RECEPTION_ACTION_DENIED');
  }
}

export function createReceptionModuleScanRouter(reader: ReceptionSheetReader = readReceptionSheet, assistant = false) {
  const receiptTable = assistant ? 'assistant_sheet_scans' : 'recepcion_sheet_scans';
  const router = Router();
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  router.post('/', authenticateUser, async (req: AuthRequest, res, next) => {
    let connection: PoolConnection | undefined;
    let lease: string | undefined;
    let identity: (string | number)[] = [];
    try {
      const member = assistant ? null : await resolveReceptionMembership(req.userId!, req.businessId!);
      if (member && member.role !== 'admin') throw new ApiError(403, 'Solo el administrador puede escanear fichas en Recepción.', 'RECEPTION_ACTION_DENIED');
      if (assistant) await assertAssistantBeta(req.userId!, req.businessId!);
      const data = inputSchema.parse(req.body);
      const image: import('../lib/imageExtraction').VisionImage = decodeImage(data.base64);
      if (image.buffer.length > 500000) throw new ApiError(413, 'La ficha debe pesar menos de 500 KB. Elige otra foto.');
      const additionalImages = (data.additionalPhotos ?? []).map(decodeImage);
      if (additionalImages.some(photo => photo.buffer.length > 500000)) throw new ApiError(413, 'Cada foto debe pesar menos de 500 KB.');
      const hashState = createHash('sha256').update(image.buffer);
      for (const photo of additionalImages) hashState.update(':'+photo.buffer.length+':').update(photo.buffer);
      image.additionalImages = additionalImages;
      const hash = hashState.digest('hex');
      const businessId = req.businessId!, accountId = req.userId!;
      identity = [businessId, member?.member.id ?? accountId, data.scanId];
      connection = await pool.getConnection();
      await connection.beginTransaction();
      if (member) await lockAdministrator(connection, accountId, businessId, member.member.id);
      if (assistant) await assertAssistantBeta(accountId, businessId, connection, true);
      const license = await assertWritable(businessId, accountId, connection, true);
      const [rows] = await connection.query<ScanRow[]>(`
        SELECT image_hash,state,result_json,lease_token,attempts,
          (started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 120 SECOND)) AS lease_fresh,
          (started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 MINUTE)) AS attempt_fresh
        FROM ${receiptTable} WHERE business_id=? AND user_id=? AND scan_id=? FOR UPDATE
      `, identity);
      const old = rows[0];
      if (old && old.image_hash !== hash) throw new ApiError(409, 'Esta lectura corresponde a otra foto. Elige la imagen de nuevo.', 'SCAN_ID_REUSED');
      if (old?.state === 'complete' && old.result_json) {
        const sheet = receptionSheetSchema.parse(JSON.parse(old.result_json));
        await connection.commit();
        res.json({ sheet });
        return;
      }
      if (old?.state === 'pending' && old.lease_fresh) throw pending();
      if (old?.attempt_fresh && Number(old.attempts) >= 3) {
        throw new ApiError(429, 'Espera un minuto antes de volver a leer esta foto.', 'SCAN_RATE_LIMITED');
      }
      if (!scannerAvailable()) throw new ApiError(503, 'El escaneo mágico aún no está configurado. Contacta con soporte.', 'SCANNER_UNAVAILABLE');
      const period = license.plan === 'free' ? 'lifetime' : monthKey();
      const [usage] = await connection.query<RowDataPacket[]>(
        "SELECT used FROM license_usage WHERE business_id=? AND meter='scans' AND period_key=?", [businessId, period]);
      const reserved = await pendingScanReservations(connection, businessId, period);
      if (Number(usage[0]?.used ?? 0) + reserved >= PLANS[license.plan].limits.scans) {
        throw reserved > 0 ? pending() : new ApiError(403, 'Alcanzaste el cupo de escaneos de tu plan.', 'PLAN_LIMIT_REACHED');
      }
      if (reserved >= 2) throw pending();
      if (await recentMeteredScans(connection, businessId) >= 20) {
        throw new ApiError(429, 'Realizaste varias lecturas seguidas. Espera un minuto antes de continuar.', 'SCAN_RATE_LIMITED');
      }
      lease = randomUUID();
      await connection.query(`
        INSERT INTO ${receiptTable}
          (business_id,user_id,scan_id,image_hash,state,lease_token,started_at,period_key,attempts)
        VALUES (?,?,?,?,'pending',?,UTC_TIMESTAMP(),?,?)
        ON DUPLICATE KEY UPDATE state='pending',lease_token=VALUES(lease_token),started_at=UTC_TIMESTAMP(),
          period_key=VALUES(period_key),attempts=VALUES(attempts),result_json=NULL
      `, [...identity, hash, lease, period, old?.attempt_fresh ? Number(old.attempts) + 1 : 1]);
      await connection.commit();
      connection.release();
      connection = undefined;

      const extracted = receptionSheetSchema.safeParse(await reader(image));
      if (!extracted.success) throw new ApiError(422, 'No se pudo leer una ficha técnica clara. Usa otra foto o continúa escribiendo.', 'SCAN_UNREADABLE');
      const sheet = extracted.data;

      connection = await pool.getConnection();
      await connection.beginTransaction();
      if (member) await lockAdministrator(connection, accountId, businessId, member.member.id);
      if (assistant) await assertAssistantBeta(accountId, businessId, connection, true);
      await assertWritable(businessId, accountId, connection, true);
      const [current] = await connection.query<ScanRow[]>(
        `SELECT lease_token,state,(started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 120 SECOND)) AS lease_fresh
         FROM ${receiptTable} WHERE business_id=? AND user_id=? AND scan_id=? FOR UPDATE`, identity);
      if (current[0]?.lease_token !== lease || current[0]?.state !== 'pending' || Number(current[0].lease_fresh) !== 1) throw pending();
      await consumeUsage(connection, businessId, accountId, 'scans');
      await connection.execute(`UPDATE ${receiptTable} SET state='complete',result_json=?
        WHERE business_id=? AND user_id=? AND scan_id=? AND lease_token=? AND state='pending'`,
      [JSON.stringify(sheet), ...identity, lease]);
      await connection.commit();
      res.json({ sheet });
    } catch (error) {
      if (connection) { await connection.rollback().catch(() => {}); connection.release(); connection = undefined; }
      if (lease) await pool.execute(`UPDATE ${receiptTable} SET state='failed',result_json=NULL
        WHERE business_id=? AND user_id=? AND scan_id=? AND lease_token=? AND state='pending'`, [...identity, lease]).catch(() => {});
      next(error);
    } finally { connection?.release(); }
  });
  return router;
}
