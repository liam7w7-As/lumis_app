import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db/pool';
import { auditAssistantWrite } from '../lib/assistantAudit';
import { assertAssistantBeta } from '../lib/assistantBeta';
import { dashboardRange } from '../lib/dashboard';
import { assertWritable } from '../lib/licenses';
import { ApiError, conflict, notFound } from '../middlewares/errorHandler';
import type { AuthRequest } from '../middlewares/requireAuth';
import { assistantProductSheetRouter } from './assistantProductSheet';

const id = z.number().int().positive().safe();
const search = z.string().trim().max(150).default('');
const page = z.coerce.number().int().min(1).max(10000).default(1);
const money = z.number().min(0).max(9999999999.99).refine(value => Number(value.toFixed(2)) === value);
const pageSize = 25;
const literal = (value: string) => '%' + value.replace(/[!%_]/g, '!$&') + '%';
const productFields = 'id,name,description,price,stock,unit,codigo_interno AS codigoInterno,marca,procedencia';
const productOutput = (row: RowDataPacket) => ({ ...row, id: Number(row.id), price: Number(row.price), stock: Number(row.stock) });
const placeholders = (count: number) => Array(count).fill('?').join(',');

export const assistantBusinessRouter = Router();
assistantBusinessRouter.use(async (req: AuthRequest, _res, next) => {
  try { await assertAssistantBeta(req.userId!, req.businessId!); next(); }
  catch (error) { next(error); }
});
assistantBusinessRouter.use(assistantProductSheetRouter);

assistantBusinessRouter.get('/receipts/:id', async (req: AuthRequest, res, next) => {
  try {
    const id = z.string().uuid().parse(req.params.id).toLowerCase();
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT task,details FROM assistant_business_audit WHERE business_id=? AND user_id=? AND operation_id=?',
      [req.businessId, req.userId, id]);
    const receipt = rows[0];
    if (!receipt) throw notFound('La operación aún no tiene confirmación.');
    const details = typeof receipt.details === 'string' ? JSON.parse(receipt.details) : receipt.details;
    res.json({ task: receipt.task, quoteId: details.quoteId ?? null, saleId: details.saleId ?? null });
  } catch (error) { next(error); }
});

assistantBusinessRouter.get('/products', async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ search, page, ids: z.string().regex(/^\d+(,\d+)*$/)
      .transform(value => value.split(',').map(Number)).pipe(z.array(id).max(16)).optional() }).strict().parse(req.query);
    const terms = input.search.split(/\s+/).filter(Boolean).slice(0, 8);
    const filters = [req.businessId, ...terms.map(literal), ...(input.ids ?? [])];
    const fields = "CONCAT_WS(' ',name,description,codigo_interno,marca,procedencia,unit) COLLATE utf8mb4_unicode_ci";
    const where = 'business_id=?' + terms.map(() => ` AND ${fields} LIKE ? ESCAPE '!'`).join('') +
      (input.ids ? ' AND id IN (' + placeholders(input.ids.length) + ')' : '');
    const [[counts], [rows]] = await Promise.all([
      pool.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM products WHERE ' + where, filters),
      pool.query<RowDataPacket[]>('SELECT ' + productFields + ' FROM products WHERE ' + where + ' ORDER BY name,id LIMIT ? OFFSET ?',
        [...filters, pageSize, (input.page - 1) * pageSize]),
    ]);
    res.json({ products: rows.map(productOutput), total: Number(counts[0].total), pageSize });
  } catch (error) { next(error); }
});

const priceChange = z.object({ id, previous: money, price: money }).strict();
const priceInput = z.object({
  operationId: z.string().uuid(), changes: z.array(priceChange).min(1).max(16),
}).strict().refine(value => new Set(value.changes.map(change => change.id)).size === value.changes.length, 'Cada producto debe aparecer una sola vez.');

assistantBusinessRouter.post('/prices', async (req: AuthRequest, res, next) => {
  const actor = { businessId: req.businessId!, userId: req.userId! };
  let connection;
  try {
    const input = priceInput.parse(req.body);
    const changes = [...input.changes].sort((a, b) => a.id - b.id);
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const account = await assertAssistantBeta(actor.userId, actor.businessId, connection, true);
    if (account.role !== 'admin') throw new ApiError(403, 'El administrador de la empresa puede modificar los precios.');
    await assertWritable(actor.businessId, actor.userId, connection, true);
    const [receipts] = await connection.query<RowDataPacket[]>(
      'SELECT task,details FROM assistant_business_audit WHERE business_id=? AND user_id=? AND operation_id=? FOR UPDATE',
      [actor.businessId, actor.userId, input.operationId.toLowerCase()]);
    if (receipts[0]) {
      const { task, details } = receipts[0];
      const previous = typeof details === 'string' ? JSON.parse(details) : details;
      if (task !== 'change_prices' || !Array.isArray(previous.changes) || previous.changes.length !== changes.length ||
        changes.some((change, index) => {
          const stored = previous.changes[index];
          return stored.id !== change.id || stored.previous !== change.previous || stored.price !== change.price;
        })) throw conflict('Esta confirmación corresponde a otros cambios.');
      await connection.commit();
      res.json({ products: previous.products });
      return;
    }
    const [rows] = await connection.query<RowDataPacket[]>(
      'SELECT ' + productFields + ' FROM products WHERE business_id=? AND id IN (' + placeholders(changes.length) + ') ORDER BY id FOR UPDATE',
      [actor.businessId, ...changes.map(change => change.id)]);
    if (rows.length !== changes.length) throw notFound('Algún producto ya no está disponible en la empresa.');
    if (rows.some((row, index) => Number(row.price) !== changes[index].previous)) throw conflict('Un precio cambió desde la revisión. Vuelve a consultar los precios antes de confirmar.');
    for (const change of changes) await connection.execute('UPDATE products SET price=? WHERE business_id=? AND id=?', [change.price, actor.businessId, change.id]);
    const products = rows.map((row, index) => ({ ...productOutput(row), price: changes[index].price }));
    await auditAssistantWrite(connection, actor, input.operationId.toLowerCase(), 'change_prices', { changes, products });
    await connection.commit();
    res.json({ products });
  } catch (error) { await connection?.rollback().catch(() => {}); next(error); }
  finally { connection?.release(); }
});

assistantBusinessRouter.get('/sales', async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ search, page, pending: z.enum(['1', '0']).optional(), id: z.coerce.number().pipe(id).optional(),
      period: z.enum(['hoy', 'semana', 'mes']).optional() }).strict().parse(req.query);
    const clientName = "COALESCE(JSON_UNQUOTE(JSON_EXTRACT(s.client_details, '$.name')), c.name)";
    const balance = "CASE WHEN s.estado_pago='por_cobrar' THEN GREATEST(s.total-COALESCE((SELECT SUM(p.monto) FROM sale_payments p WHERE p.sale_id=s.id),0),0) ELSE 0 END";
    const where = ["s.business_id=? AND s.estado='activa'"];
    const params: unknown[] = [req.businessId];
    if (input.id !== undefined) { where.push('s.id=?'); params.push(input.id); }
    if (input.search) { where.push(clientName + " COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '!'"); params.push(literal(input.search)); }
    if (input.period) {
      const { start } = dashboardRange(input.period);
      where.push('s.created_at>=FROM_UNIXTIME(?) AND s.created_at<=UTC_TIMESTAMP()');
      params.push(start / 1000);
    }
    if (input.pending === '1') where.push('(' + balance + ')>0');
    const select = `SELECT s.id, ${clientName} AS clientName, s.total, ${balance} AS balance,
        s.entregada_at AS deliveredAt, s.metodo_pago AS method, s.created_at AS createdAt
      FROM sales s LEFT JOIN clients c ON c.id=s.client_id AND c.business_id=s.business_id WHERE ${where.join(' AND ')}`;
    const [[totals], [rows]] = await Promise.all([
      pool.query<RowDataPacket[]>('SELECT COUNT(*) AS count, COALESCE(SUM(total),0) AS sold, COALESCE(SUM(balance),0) AS receivable FROM (' + select + ') scoped_sales', params),
      pool.query<RowDataPacket[]>(select + ' ORDER BY createdAt DESC,id DESC LIMIT ? OFFSET ?', [...params, pageSize, (input.page - 1) * pageSize]),
    ]);
    res.json({ sales: rows.map(row => ({ ...row, id: Number(row.id), total: Number(row.total), balance: Number(row.balance) })),
      count: Number(totals[0].count), sold: Number(totals[0].sold), receivable: Number(totals[0].receivable), pageSize });
  } catch (error) { next(error); }
});

assistantBusinessRouter.get('/quotes', async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ search, page, id: z.coerce.number().pipe(id).optional() }).strict().parse(req.query);
    const clientName = 'COALESCE(q.client_name_override,c.name)';
    const where = 'q.business_id=?' + (input.id === undefined ? '' : ' AND q.id=?') +
      (input.search ? ' AND ' + clientName + " COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '!'" : '');
    const params = [req.businessId, ...(input.id === undefined ? [] : [input.id]), ...(input.search ? [literal(input.search)] : [])];
    const from = ' FROM quotes q LEFT JOIN clients c ON c.id=q.client_id AND c.business_id=q.business_id WHERE ' + where;
    const [[counts], [rows]] = await Promise.all([
      pool.query<RowDataPacket[]>('SELECT COUNT(*) AS count' + from, params),
      pool.query<RowDataPacket[]>('SELECT q.id,' + clientName + ' AS clientName,q.status,q.total,q.created_at AS createdAt' + from +
        ' ORDER BY q.created_at DESC,q.id DESC LIMIT ? OFFSET ?', [...params, pageSize, (input.page - 1) * pageSize]),
    ]);
    res.json({ quotes: rows.map(row => ({ ...row, id: Number(row.id), total: Number(row.total) })), count: Number(counts[0].count), pageSize });
  } catch (error) { next(error); }
});

assistantBusinessRouter.get('/clients', async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ search, id: z.coerce.number().pipe(id).optional(), page }).strict().parse(req.query);
    const where = 'business_id=?' + (input.id === undefined ? '' : ' AND id=?') + (input.search ? " AND name COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '!'" : '');
    const params = [req.businessId, ...(input.id === undefined ? [] : [input.id]), ...(input.search ? [literal(input.search)] : [])];
    const [[counts], [rows]] = await Promise.all([
      pool.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM clients WHERE ' + where, params),
      pool.query<RowDataPacket[]>('SELECT id,name,phone,email,address FROM clients WHERE ' + where +
        ' ORDER BY (name COLLATE utf8mb4_unicode_ci=?) DESC,name,id LIMIT ? OFFSET ?', [...params, input.search, pageSize, (input.page - 1) * pageSize]),
    ]);
    res.json({ clients: rows.map(row => ({ ...row, id: Number(row.id) })), meta: { total: Number(counts[0].total) } });
  } catch (error) { next(error); }
});
