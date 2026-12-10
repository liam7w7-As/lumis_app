import type { PoolConnection, RowDataPacket } from 'mysql2/promise';

/** Call with the company's license row locked. In-flight reads charge the current
 * plan/period on completion, including reads reserved just before a plan or month change.
 * Keep the previous period argument compatible with quotation and Reception callers. */
export async function pendingScanReservations(connection: PoolConnection, businessId: number, _period?: string) {
  const [rows] = await connection.query<RowDataPacket[]>(`
    SELECT
      (SELECT COUNT(*) FROM quote_scans WHERE business_id=? AND status='pending'
        AND started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 120 SECOND)) +
      (SELECT COUNT(*) FROM recepcion_sheet_scans WHERE business_id=? AND state='pending' AND period_key IS NOT NULL
        AND started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 120 SECOND)) +
      (SELECT COUNT(*) FROM supplier_catalog_scans WHERE business_id=? AND state='pending'
        AND started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 120 SECOND)) +
      (SELECT COUNT(*) FROM assistant_sheet_scans WHERE business_id=? AND state='pending'
        AND started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 120 SECOND)) AS total
  `, [businessId, businessId, businessId, businessId]);
  return Number(rows[0].total);
}

export async function recentMeteredScans(connection: PoolConnection, businessId: number) {
  // A failed receipt may have been created long ago and retried this minute.
  // Each route resets attempts after an inactive minute; count all fresh attempts,
  // not just new IDs, including pending and failed reads that still invoke AI.
  const [rows] = await connection.query<RowDataPacket[]>(`
    SELECT
      (SELECT COALESCE(SUM(attempts),0) FROM quote_scans WHERE business_id=?
        AND started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 MINUTE)) +
      (SELECT COALESCE(SUM(attempts),0) FROM recepcion_sheet_scans WHERE business_id=? AND period_key IS NOT NULL
        AND started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 MINUTE)) +
      (SELECT COALESCE(SUM(attempts),0) FROM supplier_catalog_scans WHERE business_id=?
        AND started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 MINUTE)) +
      (SELECT COALESCE(SUM(attempts),0) FROM assistant_sheet_scans WHERE business_id=?
        AND started_at > DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 MINUTE)) AS total
  `, [businessId, businessId, businessId, businessId]);
  return Number(rows[0].total);
}
