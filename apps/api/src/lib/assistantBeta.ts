import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/pool';
import { ApiError } from '../middlewares/errorHandler';

export async function assistantBetaEnabled(userId: number, businessId: number, db: PoolConnection | typeof pool = pool, lock = false) {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT enabled, assistant_beta FROM users WHERE id=? AND business_id=?' + (lock ? ' FOR UPDATE' : ''),
    [userId, businessId],
  );
  return !!rows[0]?.enabled && !!rows[0]?.assistant_beta;
}

export async function assertAssistantBeta(userId: number, businessId: number, db?: PoolConnection, lock = false) {
  if (!await assistantBetaEnabled(userId, businessId, db, lock)) {
    throw new ApiError(403, 'El asistente beta no está habilitado para tu usuario.', 'ASSISTANT_DISABLED');
  }
}
