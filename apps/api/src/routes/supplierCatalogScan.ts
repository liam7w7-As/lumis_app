import { createHash, randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db/pool';
import { SUPPLIER_CATALOG_SCAN_LIMITS, type SupplierCatalogScanResult } from '../contracts/supplierCatalogScan';
import { assertAssistantBeta } from '../lib/assistantBeta';
import { decodeImage } from '../lib/imageUpload';
import { scannerAvailable } from '../lib/imageExtraction';
import { assertWritable, consumeUsage } from '../lib/licenses';
import { PLANS, monthKey } from '../lib/plans';
import { pendingScanReservations, recentMeteredScans } from '../lib/scanReservations';
import { parseSupplierCatalogScanPage, readSupplierCatalogPage, type SupplierCatalogImageReader } from '../lib/supplierCatalogVision';
import { ApiError, unauthorized } from '../middlewares/errorHandler';
import { authenticateUser, type AuthRequest } from '../middlewares/requireAuth';

const uuid = z.string().uuid().transform(value => value.toLowerCase());
const inputSchema = z.object({ scanId: uuid, catalogId: uuid.nullable().default(null),
  base64: z.string().min(1).max(Math.ceil(SUPPLIER_CATALOG_SCAN_LIMITS.imageBytes / 3) * 4 + 256) }).strict();
const pending = () => new ApiError(409, 'Hay una lectura en curso. Espera un momento y reintenta con la misma página.', 'SCAN_PENDING');
interface ScanRow extends RowDataPacket {
  catalog_id: string | null; image_hash: string; state: 'pending' | 'complete' | 'failed'; result_json: string | null;
  lease_token: string; attempts: number; lease_fresh: number; attempt_fresh: number;
}
async function lockAdministrator(connection: PoolConnection, businessId: number, userId: number, catalogId: string | null, assistant: boolean) {
  const [users] = await connection.query<RowDataPacket[]>(
    'SELECT enabled,role,business_id FROM users WHERE id=? FOR UPDATE', [userId]);
  if (!users[0]?.enabled || Number(users[0].business_id) !== businessId) throw unauthorized('Tu usuario ya no está disponible en esta empresa.');
  if (users[0].role !== 'admin') throw new ApiError(403, 'Solo el administrador puede leer catálogos de proveedores.', 'CATALOG_ACCESS_DENIED');
  if (assistant) await assertAssistantBeta(userId, businessId, connection, true);
  // Lock order matches catalog mutations: account, then company license, then catalog.
  const license = await assertWritable(businessId, userId, connection, true);
  // An unassigned scan is a private review receipt, not a published catalog.
  // Existing targets retain the same tenant-bound lock and validation.
  if (catalogId !== null) {
    const [catalogs] = await connection.query<RowDataPacket[]>(
      'SELECT id FROM supplier_catalogs WHERE business_id=? AND id=? FOR UPDATE', [businessId, catalogId]);
    if (!catalogs.length) throw new ApiError(404, 'El catálogo no está disponible en esta empresa.', 'CATALOG_NOT_FOUND');
  }
  return license;
}

/** Page images and full AI results remain isolated receipts until the administrator reviews and saves rows. */
export function createSupplierCatalogScanRouter(reader: SupplierCatalogImageReader = readSupplierCatalogPage, assistant = false, allowEmptyPage = false) {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  router.post('/', authenticateUser, async (req: AuthRequest, res, next) => {
    let connection: PoolConnection | undefined, lease: string | undefined;
    let identity: (string | number)[] = [];
    try {
      if (assistant) await assertAssistantBeta(req.userId!, req.businessId!);
      const input = inputSchema.parse(req.body), image = decodeImage(input.base64);
      if (assistant && input.catalogId !== null) throw new ApiError(400, 'El asistente importa a un catálogo nuevo.');
      if (image.buffer.length > SUPPLIER_CATALOG_SCAN_LIMITS.imageBytes) throw new ApiError(413, 'La imagen de la página supera 2 MB. Reduce su tamaño antes de leerla.', 'CATALOG_SCAN_TOO_LARGE');
      const businessId = req.businessId!, userId = req.userId!;
      identity = [businessId, userId, input.scanId];
      const hash = createHash('sha256').update(image.buffer).digest('hex');
      connection = await pool.getConnection(); await connection.beginTransaction();
      const license = await lockAdministrator(connection, businessId, userId, input.catalogId, assistant);
      const [rows] = await connection.query<ScanRow[]>(`
        SELECT catalog_id,image_hash,state,result_json,lease_token,attempts,
          (started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 120 SECOND)) AS lease_fresh,
          (started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 MINUTE)) AS attempt_fresh
        FROM supplier_catalog_scans WHERE business_id=? AND user_id=? AND scan_id=? FOR UPDATE
      `, identity);
      const old = rows[0];
      if (old && (old.image_hash !== hash || old.catalog_id !== input.catalogId)) {
        throw new ApiError(409, 'Esta lectura corresponde a otra página o catálogo. Vuelve a seleccionar el archivo.', 'SCAN_ID_REUSED');
      }
      if (old?.state === 'complete' && old.result_json) {
        const page = parseSupplierCatalogScanPage(JSON.parse(old.result_json), allowEmptyPage);
        await connection.commit();
        res.json({ scan: { id: input.scanId, items: page.items, warnings: page.warnings,
          ...(page.supplierName!==undefined?{supplierName:page.supplierName}:{}),...(page.currency!==undefined?{currency:page.currency}:{}),...(page.documentDate!==undefined?{documentDate:page.documentDate}:{}) } } satisfies SupplierCatalogScanResult);
        return;
      }
      if (old?.state === 'pending' && old.lease_fresh) throw pending();
      if (old?.attempt_fresh && Number(old.attempts) >= 3) throw new ApiError(429, 'Espera un minuto antes de volver a leer esta página.', 'SCAN_RATE_LIMITED');
      if (!scannerAvailable()) throw new ApiError(503, 'El escaneo aún no está configurado. Contacta con soporte.', 'SCANNER_UNAVAILABLE');
      const period = license.plan === 'free' ? 'lifetime' : monthKey();
      const [usage] = await connection.query<RowDataPacket[]>(
        "SELECT used FROM license_usage WHERE business_id=? AND meter='scans' AND period_key=?", [businessId, period]);
      const reserved = await pendingScanReservations(connection, businessId, period);
      if (Number(usage[0]?.used ?? 0) + reserved >= PLANS[license.plan].limits.scans) {
        throw reserved ? pending() : new ApiError(403, 'Alcanzaste el cupo de escaneos de tu plan.', 'PLAN_LIMIT_REACHED');
      }
      if (reserved >= 2) throw pending();
      if (await recentMeteredScans(connection, businessId) >= 20) throw new ApiError(429,
        'Realizaste varias lecturas seguidas. Espera un minuto antes de continuar.', 'SCAN_RATE_LIMITED');
      lease = randomUUID();
      await connection.query(`INSERT INTO supplier_catalog_scans
        (business_id,user_id,scan_id,catalog_id,image_hash,state,lease_token,period_key,started_at,attempts)
        VALUES (?,?,?,?,?,'pending',?,?,UTC_TIMESTAMP(),?) ON DUPLICATE KEY UPDATE
        state='pending',lease_token=VALUES(lease_token),period_key=VALUES(period_key),started_at=UTC_TIMESTAMP(),attempts=VALUES(attempts),result_json=NULL`,
      [...identity, input.catalogId, hash, lease, period, old?.attempt_fresh ? Number(old.attempts) + 1 : 1]);
      await connection.commit(); connection.release(); connection = undefined;

      const page = parseSupplierCatalogScanPage(await reader(image), allowEmptyPage);

      connection = await pool.getConnection(); await connection.beginTransaction();
      const currentLicense = await lockAdministrator(connection, businessId, userId, input.catalogId, assistant);
      const [current] = await connection.query<ScanRow[]>(`SELECT lease_token,state,
        (started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 120 SECOND)) AS lease_fresh
        FROM supplier_catalog_scans WHERE business_id=? AND user_id=? AND scan_id=? FOR UPDATE`, identity);
      if (current[0]?.lease_token !== lease || current[0]?.state !== 'pending' || !current[0].lease_fresh) throw pending();
      await consumeUsage(connection, businessId, userId, 'scans');
      const chargedPeriod = currentLicense.plan === 'free' ? 'lifetime' : monthKey();
      await connection.execute(`UPDATE supplier_catalog_scans SET state='complete',result_json=?,period_key=?
        WHERE business_id=? AND user_id=? AND scan_id=? AND lease_token=? AND state='pending'`,
      [JSON.stringify(page), chargedPeriod, ...identity, lease]);
      await connection.commit();
      res.json({ scan: { id: input.scanId, items: page.items, warnings: page.warnings,
        ...(page.supplierName!==undefined?{supplierName:page.supplierName}:{}),...(page.currency!==undefined?{currency:page.currency}:{}),...(page.documentDate!==undefined?{documentDate:page.documentDate}:{}) } } satisfies SupplierCatalogScanResult);
    } catch (error) {
      if (connection) { await connection.rollback().catch(() => {}); connection.release(); connection = undefined; }
      if (lease) await pool.execute(`UPDATE supplier_catalog_scans SET state='failed',result_json=NULL
        WHERE business_id=? AND user_id=? AND scan_id=? AND lease_token=? AND state='pending'`, [...identity, lease]).catch(() => {});
      next(error);
    } finally { connection?.release(); }
  });
  return router;
}
