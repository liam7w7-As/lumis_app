import { createHash } from 'node:crypto';
import type { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db/pool';
import { ApiError, conflict, notFound } from '../middlewares/errorHandler';
import { assertAssistantBeta } from './assistantBeta';
import { assertWritable } from './licenses';
import { receptionSheetSchema } from './recepcionVision';
import { assistantProductFieldsSchema } from './assistantState';
import { auditAssistantWrite } from './assistantAudit';
import { decodeImage } from './imageUpload';
import { randomUUID } from 'node:crypto';

export const assistantProductInput = assistantProductFieldsSchema.extend({
  scanId: z.string().uuid().optional(), operationId: z.string().uuid().optional(),
  photoBase64: z.string().max(666668).optional(),
  createSeparate: z.boolean().default(false), preview: z.boolean().default(false),
}).strict().refine(value => !!(value.scanId || value.operationId), 'Vuelve a abrir la revisión del producto.');

const columns = 'id,name,price,description,stock,unit,codigo_interno AS codigoInterno,marca,procedencia';
const productOutput = (row: RowDataPacket) => ({ ...row, id: Number(row.id), price: Number(row.price), stock: Number(row.stock) });
export async function createAssistantProduct(actor: { businessId: number; userId: number }, raw: unknown) {
  const data = assistantProductInput.parse(raw), operationId = (data.operationId ?? data.scanId!).toLowerCase();
  const photo = data.photoBase64 ? decodeImage(data.photoBase64) : undefined;
  if (photo && photo.buffer.length > 500000) throw new ApiError(413, 'La foto del producto debe pesar menos de 500 KB.');
  const { preview: _preview, ...writeData } = data;
  const hash = createHash('sha256').update(JSON.stringify(writeData)).digest('hex');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const account = await assertAssistantBeta(actor.userId, actor.businessId, connection, true);
    if (account.role !== 'admin') throw new ApiError(403, 'Solo el administrador puede registrar artículos.');
    await assertWritable(actor.businessId, actor.userId, connection, true);
    const [[completed]] = await connection.query<RowDataPacket[]>('SELECT task,details FROM assistant_business_audit WHERE business_id=? AND user_id=? AND operation_id=? FOR UPDATE', [actor.businessId,actor.userId,operationId]);
    if (completed) {
      const details = typeof completed.details === 'string' ? JSON.parse(completed.details) : completed.details;
      if (completed.task !== 'create_product' || (data.operationId && !data.preview && details.requestHash !== hash)) throw conflict('Este envío ya se confirmó con otros datos. Abre una nueva tarea para hacer otro cambio.');
      const [[product]] = await connection.query<RowDataPacket[]>('SELECT '+columns+' FROM products WHERE business_id=? AND id=?', [actor.businessId,details.productId]);
      if (!product) throw notFound('El artículo registrado ya no está disponible.');
      await connection.commit(); return { state: 'saved' as const, product: productOutput(product) };
    }
    let sheet: z.infer<typeof receptionSheetSchema> | null = null;
    if (data.scanId) {
      const [[receipt]] = await connection.query<RowDataPacket[]>("SELECT result_json,product_id FROM assistant_sheet_scans WHERE business_id=? AND user_id=? AND scan_id=? AND state='complete' FOR UPDATE", [actor.businessId,actor.userId,data.scanId]);
      if (!receipt) throw notFound('La ficha todavía no terminó de leerse. Puedes reintentar sin volver a escribir los datos.');
      if (receipt.product_id != null) {
        const [[product]] = await connection.query<RowDataPacket[]>('SELECT '+columns+' FROM products WHERE business_id=? AND id=?', [actor.businessId,receipt.product_id]);
        if (!product) throw notFound('El artículo de esta ficha ya no está disponible.');
        await connection.commit(); return { state: 'saved' as const, product: productOutput(product) };
      }
      sheet = receptionSheetSchema.parse(typeof receipt.result_json === 'string' ? JSON.parse(receipt.result_json) : receipt.result_json);
    }
    const name = data.name?.trim() || sheet?.name || null, price = data.price ?? sheet?.salePrice ?? null;
    const code = data.code?.trim() || null, brand = data.brand?.trim() || null, origin = data.origin?.trim() || null;
    const unit = data.unit?.trim() || sheet?.unit || 'Unidad';
    const purchasePrice = data.purchasePrice ?? sheet?.unitCost ?? null;
    const supplierName = data.supplierName ?? sheet?.supplier?.name ?? null;
    const base = (data.description ?? [sheet?.subtitle,sheet?.description,
      ...(sheet?.measurements ?? []).map(row => `${row.name}: ${row.value} ${row.unit}`),
      ...(sheet?.sizes ?? []).map(row => [row.powerW == null ? '' : row.powerW+' W',row.diameterCm == null ? '' : row.diameterCm+' cm',row.measureMm == null ? '' : row.measureMm+' mm'].filter(Boolean).join(' · ')),
      ...(sheet?.finishes ?? []).map(row => row.name), ...(sheet?.tones ?? [])].filter(Boolean).join('\n'))
      .replace(/^Proveedor \(referencia\):.*$/gm,'').replace(/^Costo de compra \(referencia\):.*$/gm,'').trim();
    const notes = [supplierName ? 'Proveedor (referencia): '+supplierName : '',purchasePrice != null ? 'Costo de compra (referencia): '+purchasePrice : ''].filter(Boolean).join('\n');
    const description = [base.slice(0,Math.max(0,498-notes.length)),notes].filter(Boolean).join('\n').trim() || null;
    const [rows] = await connection.query<RowDataPacket[]>('SELECT id,name,price FROM products WHERE business_id=? AND (TRIM(name)=? OR (? IS NOT NULL AND codigo_interno=?)) ORDER BY id LIMIT 6', [actor.businessId,name,code,code]);
    const candidates = rows.map(row => ({ id:Number(row.id),name:String(row.name),price:Number(row.price) }));
    const fields = { name,price,description,unit,code,brand,origin,purchasePrice,supplierName };
    if (data.preview || !name || price === null || (candidates.length && !data.createSeparate)) {
      await connection.commit(); return { state:'review' as const,name,price,candidates,fields };
    }
    const [created] = await connection.execute<ResultSetHeader>('INSERT INTO products (business_id,user_id,name,description,price,stock,unit,codigo_interno,marca,procedencia) VALUES (?,?,?,?,?,0,?,?,?,?)', [actor.businessId,actor.userId,name,description,price,unit,code,brand,origin]);
    if (photo) await connection.execute("INSERT INTO product_media(business_id,source,product_id,photo,version) VALUES (?,'articles',?,?,?)", [actor.businessId,String(created.insertId),photo.buffer,randomUUID()]);
    if (data.scanId) await connection.execute('UPDATE assistant_sheet_scans SET product_id=? WHERE business_id=? AND user_id=? AND scan_id=?', [created.insertId,actor.businessId,actor.userId,data.scanId]);
    await auditAssistantWrite(connection,actor,operationId,'create_product',{productId:created.insertId,requestHash:hash});
    await connection.commit();
    return { state:'saved' as const,created:true,product:{id:created.insertId,name,description,price,stock:0,unit,codigoInterno:code,marca:brand,procedencia:origin} };
  } catch (problem) { await connection.rollback().catch(() => {}); throw problem; }
  finally { connection.release(); }
}
