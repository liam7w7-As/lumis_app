import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/pool';
import { ApiError } from '../middlewares/errorHandler';

async function assistantBetaAccount(userId: number, businessId: number, db: PoolConnection | typeof pool = pool, lock = false) {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT enabled, assistant_beta, name, role FROM users WHERE id=? AND business_id=?' + (lock ? ' FOR UPDATE' : ''),
    [userId, businessId],
  );
  return rows[0]?.enabled && rows[0]?.assistant_beta ? { name: rows[0].name as string, role: rows[0].role as 'admin' | 'seller' } : null;
}

export async function assistantBetaEnabled(userId: number, businessId: number) {
  return !!await assistantBetaAccount(userId, businessId);
}

export async function assertAssistantBeta(userId: number, businessId: number, db?: PoolConnection, lock = false) {
  const account = await assistantBetaAccount(userId, businessId, db, lock);
  if (!account) {
    throw new ApiError(403, 'El asistente beta no está habilitado para tu usuario.', 'ASSISTANT_DISABLED');
  }
  return account;
}
