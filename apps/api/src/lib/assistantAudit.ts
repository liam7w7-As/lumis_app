import type { PoolConnection } from 'mysql2/promise';
import { z } from 'zod';
import { ApiError } from '../middlewares/errorHandler';
import type { AuthRequest } from '../middlewares/requireAuth';
import { assertAssistantBeta } from './assistantBeta';
export type AssistantWrite = 'change_prices' | 'draft_quote' | 'draft_sale' | 'edit_quote' | 'edit_sale' | 'convert_quote' | 'add_payment' | 'delivery' | 'receive_lot' | 'edit_inventory' | 'import_products' | 'create_product' | 'edit_supplier';
type Actor = { businessId: number; userId: number };

export async function assistantWriteId(req: AuthRequest, connection: PoolConnection, task: AssistantWrite) {
  const label = req.get('X-Lumis-Assistant-Task');
  if (!label) return null;
  if (label !== task) throw new ApiError(400, 'La acción no corresponde al cambio confirmado.');
  const id = z.string().uuid().parse(req.get('X-Lumis-Operation-Id')).toLowerCase();
  await assertAssistantBeta(req.userId!, req.businessId!, connection, true);
  return id;
}

export async function auditAssistantWrite(connection: PoolConnection, actor: Actor, id: string, task: AssistantWrite, details: unknown) {
  await connection.execute(
    'INSERT INTO assistant_business_audit (business_id,user_id,operation_id,task,details) VALUES (?,?,?,?,?)',
    [actor.businessId, actor.userId, id, task, JSON.stringify(details)],
  );
}
