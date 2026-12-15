import type { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db/pool';
import { assistantWriteId, auditAssistantWrite } from '../lib/assistantAudit';
import { documentClientSchema } from '../lib/documentClient';
import { documentDateSchema } from '../lib/documentDate';
import { assertWritable } from '../lib/licenses';
import { PLANS } from '../lib/plans';
import { quoteItemSchema, quoteItemPatchSchema } from '../lib/quoteItem';
import { reconcileCreditSale } from '../lib/saleTotals';
import { ApiError, badRequest, conflict, notFound } from '../middlewares/errorHandler';
import type { AuthRequest } from '../middlewares/requireAuth';

const amount = z.number().finite().min(0).max(9999999999.99).refine(value => Number(value.toFixed(2)) === value);
const quantity = amount.refine(value => value <= 99999999.99);
const id = z.number().int().positive().safe();
const itemFields = {
  description: z.string().trim().max(255), quantity, unit: z.string().trim().max(20), unitPrice: amount,
  marca: z.string().trim().max(100).nullable().optional(), procedencia: z.string().trim().max(100).nullable().optional(),
};
const patchSchema = z.object({
  clientDetails: documentClientSchema.optional(), createdAt: documentDateSchema.optional(), notes: z.string().trim().max(1000).nullable().optional(),
  showNotes: z.boolean().optional(), includeSeal: z.boolean().optional(), includeSignature: z.boolean().optional(),
}).strict();
const schema = z.object({
  patch: patchSchema,
  changes: z.array(z.discriminatedUnion('action', [
    z.object({ action: z.literal('add'), item: z.object({ ...itemFields, productId: id.nullable().optional(),
      codigoInterno: z.string().trim().max(50).nullable().optional() }).strict() }).strict(),
    z.object({ action: z.literal('update'), id, fields: z.object(itemFields).partial().strict().refine(value => Object.keys(value).length > 0) }).strict(),
    z.object({ action: z.literal('remove'), id }).strict(),
  ])).max(16),
}).strict().refine(value => Object.keys(value.patch).length + value.changes.length > 0, 'No hay cambios para guardar.');
const round2 = (value: number) => Math.round(value * 100) / 100;

/** One transaction for the complete reviewed proposal. The parent router supplies tenant and plan middleware,
 * and offlineSync serializes reads/writes and compares the reviewed document version before entering here. */
export function registerAssistantDocumentEdit(router: Router, kind: 'quote' | 'sale') {
  router.post('/:id/assistant-edit', async (req: AuthRequest, res, next) => {
    let connection;
    try {
      const documentId = id.parse(Number(req.params.id));
      if (!/^[a-f0-9]{64}$/.test(req.get('X-Lumis-Base-Version') ?? ''))
        throw new ApiError(400, 'Consulta el documento antes de confirmar sus cambios.', 'OFFLINE_VERSION_REQUIRED');
      const { patch, changes } = schema.parse(req.body);
      const changedIds = changes.filter(change => change.action !== 'add').map(change => change.id);
      if (new Set(changedIds).size !== changedIds.length) throw badRequest('Cada artículo debe modificarse una sola vez en la propuesta.');
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const task = kind === 'quote' ? 'edit_quote' : 'edit_sale';
      const operationId = await assistantWriteId(req, connection, task);
      if (!operationId) throw new ApiError(403, 'Esta acción requiere una confirmación del asistente beta.');
      const license = await assertWritable(req.businessId!, req.userId!, connection, true);
      if (!PLANS[license.plan].editDocuments) throw new ApiError(403, 'Modificar documentos guardados está disponible en Pro y Plus.', 'PLAN_FEATURE_REQUIRED');
      const table = kind === 'quote' ? 'quotes' : 'sales', itemsTable = kind === 'quote' ? 'quote_items' : 'sale_items';
      const foreignKey = kind === 'quote' ? 'quote_id' : 'sale_id';
      const [parents] = await connection.query<RowDataPacket[]>('SELECT * FROM ' + table + ' WHERE id=? AND business_id=? FOR UPDATE', [documentId, req.businessId]);
      const parent = parents[0];
      if (!parent) throw notFound('Documento no encontrado.');
      if (kind === 'quote' && (parent.status === 'convertida' || changes.length && parent.status !== 'borrador'))
        throw conflict('Los artículos solo se pueden modificar en una cotización en borrador; una convertida ya no puede modificarse.');
      if (kind === 'sale' && parent.estado !== 'activa') throw conflict('La venta está anulada.');
      const [items] = await connection.query<RowDataPacket[]>('SELECT * FROM ' + itemsTable + ' WHERE ' + foreignKey + '=? ORDER BY sort_order,id FOR UPDATE', [documentId]);
      let sortOrder = Math.max(0, ...items.map(item => Number(item.sort_order ?? 0)));
      for (const change of changes) {
        if (change.action === 'add') {
          const item = quoteItemSchema.parse(change.item);
          let snapshot: RowDataPacket | undefined;
          if (item.productId != null) {
            const [products] = await connection.query<RowDataPacket[]>(
              'SELECT codigo_interno,marca,procedencia FROM products WHERE id=? AND business_id=?', [item.productId, req.businessId]);
            snapshot = products[0];
            if (!snapshot) throw notFound('El producto no pertenece a esta empresa.');
          }
          await connection.execute<ResultSetHeader>('INSERT INTO ' + itemsTable + ' (' + foreignKey + ',product_id,description,quantity,unit,unit_price,subtotal,codigo_interno,marca,procedencia,sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [documentId, item.productId ?? null, item.description, item.quantity, item.unit, item.unitPrice, round2(item.quantity * item.unitPrice),
              snapshot?.codigo_interno ?? item.codigoInterno ?? null, item.marca === undefined ? snapshot?.marca ?? null : item.marca || null,
              item.procedencia === undefined ? snapshot?.procedencia ?? null : item.procedencia || null, ++sortOrder]);
          continue;
        }
        const current = items.find(item => Number(item.id) === change.id);
        if (!current) throw notFound('Un artículo no pertenece al documento que estás modificando.');
        if (change.action === 'remove') {
          await connection.execute('DELETE FROM ' + itemsTable + ' WHERE id=? AND ' + foreignKey + '=?', [change.id, documentId]);
          continue;
        }
        const fields = quoteItemPatchSchema(kind === 'quote' && Number(current.from_scan) === 1).parse(change.fields);
        const quantity = fields.quantity ?? Number(current.quantity), price = fields.unitPrice ?? Number(current.unit_price);
        const subtotal = round2(quantity * price);
        if (subtotal > 9999999999.99) throw badRequest('El subtotal supera el máximo permitido.');
        const sets = ['subtotal=?'], params: unknown[] = [subtotal];
        const columns = { description: 'description', quantity: 'quantity', unit: 'unit', unitPrice: 'unit_price', marca: 'marca', procedencia: 'procedencia' } as const;
        for (const field of Object.keys(columns) as (keyof typeof columns)[]) if (fields[field] !== undefined) {
          sets.push(columns[field] + '=?');
          params.push(field === 'marca' || field === 'procedencia' ? fields[field] || null : fields[field]);
        }
        await connection.query('UPDATE ' + itemsTable + ' SET ' + sets.join(',') + ' WHERE id=? AND ' + foreignKey + '=?', [...params, change.id, documentId]);
      }
      const [totals] = await connection.query<RowDataPacket[]>('SELECT COUNT(*) AS count,COALESCE(SUM(subtotal),0) AS total FROM ' + itemsTable + ' WHERE ' + foreignKey + '=?', [documentId]);
      const total = round2(Number(totals[0].total));
      if (changes.length && !Number(totals[0].count)) throw badRequest('El documento debe conservar al menos un artículo.');
      if (total > 9999999999.99) throw badRequest('El total supera el máximo permitido.');
      if (kind === 'sale') {
        const [payments] = await connection.query<RowDataPacket[]>('SELECT COALESCE(SUM(monto),0) AS paid FROM sale_payments WHERE sale_id=?', [documentId]);
        if (Number(payments[0].paid) > total + 0.005) throw conflict('El total no puede quedar por debajo de los abonos registrados. Revisa los pagos antes de cambiar la venta.');
      }
      const sets = ['total=?'], params: unknown[] = [total];
      if (patch.clientDetails) {
        sets.push('client_details=?'); params.push(JSON.stringify(patch.clientDetails));
        if (kind === 'quote') { sets.push('client_name_override=?'); params.push(patch.clientDetails.name); }
      }
      if (patch.createdAt !== undefined) { sets.push('created_at=?'); params.push(new Date(patch.createdAt)); }
      if (patch.notes !== undefined) { sets.push('notes=?'); params.push(patch.notes); }
      for (const [field, column] of [['showNotes', 'show_notes'], ['includeSeal', kind === 'quote' ? 'include_seal' : 'include_sello'], ['includeSignature', 'include_signature']] as const) {
        if (patch[field] !== undefined) { sets.push(column + '=?'); params.push(patch[field] ? 1 : 0); }
      }
      await connection.query('UPDATE ' + table + ' SET ' + sets.join(',') + ' WHERE id=? AND business_id=?', [...params, documentId, req.businessId]);
      if (kind === 'sale') await reconcileCreditSale(connection, documentId, total);
      await auditAssistantWrite(connection, { businessId: req.businessId!, userId: req.userId! }, operationId, task,
        { [kind === 'quote' ? 'quoteId' : 'saleId']: documentId, previousTotal: Number(parent.total), total, patch, changes });
      await connection.commit();
      res.json({ ok: true, id: documentId, total });
    } catch (error) { await connection?.rollback().catch(() => {}); next(error); }
    finally { connection?.release(); }
  });
}
