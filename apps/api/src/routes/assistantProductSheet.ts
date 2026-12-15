import { Router } from 'express';
import { createHash } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import type { ProductSheetRecord, ProductSheetSource } from '../contracts/assistantProductSheet';
import { pool } from '../db/pool';
import { assertAssistantBeta } from '../lib/assistantBeta';
import { authorizeReceptionCatalog, resolveReceptionMembership } from '../lib/receptionModule';
import { ApiError, notFound } from '../middlewares/errorHandler';
import type { AuthRequest } from '../middlewares/requireAuth';

const sourceSchema = z.enum(['products', 'reception']);
const searchSchema = z.object({ search: z.string().trim().max(150).default(''), source: sourceSchema.optional() }).strict();
const detailSchema = z.object({ source: sourceSchema, id: z.string().min(1).max(36) }).strict();
const literal = (value: string) => '%' + value.replace(/[!%_]/g, '!$&') + '%';
const json = <T>(value: T | string): T => typeof value === 'string' ? JSON.parse(value) as T : value;
const number = (value: number) => new Intl.NumberFormat('es-BO', { maximumFractionDigits: 3 }).format(value);

export const assistantProductSheetRouter = Router();
assistantProductSheetRouter.get('/sheet-products', async (req: AuthRequest, res, next) => {
  let connection;
  try {
    const input = searchSchema.parse(req.query);
    let membership;
    if (input.source !== 'products') {
      try { membership = await resolveReceptionMembership(req.userId!, req.businessId!); }
      catch (error) {
        if (input.source === 'reception' || !(error instanceof ApiError) || error.code !== 'RECEPTION_ACCESS_DENIED') throw error;
      }
    }
    connection = await pool.getConnection();
    await connection.beginTransaction();
    await assertAssistantBeta(req.userId!, req.businessId!, connection, true);
    const candidates: { source: ProductSheetSource; id: string; name: string }[] = [];
    if (input.source !== 'reception') {
      const [rows] = await connection.query<RowDataPacket[]>(
        "SELECT id,name FROM products WHERE business_id=? AND CONCAT_WS(' ',name,codigo_interno,description,marca,procedencia) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '!' ORDER BY name,id LIMIT 26",
        [req.businessId, literal(input.search)]);
      candidates.push(...rows.map(row => ({ source: 'products' as const, id: String(row.id), name: String(row.name) })));
    }
    if (membership) {
      await authorizeReceptionCatalog(connection, req.userId!, req.businessId!, membership.member.id);
      const [rows] = await connection.query<RowDataPacket[]>(
        "SELECT id,name FROM recepcion_products WHERE business_id=? AND CONCAT_WS(' ',name,subtitle,description) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '!' ORDER BY name,id LIMIT 26",
        [req.businessId, literal(input.search)]);
      candidates.push(...rows.map(row => ({ source: 'reception' as const, id: String(row.id), name: String(row.name) })));
    }
    await connection.commit();
    res.json({ candidates: candidates.slice(0, 50), truncated: candidates.length > 50 || candidates.filter(row => row.source === 'products').length > 25 || candidates.filter(row => row.source === 'reception').length > 25 });
  } catch (error) { await connection?.rollback().catch(() => {}); next(error); }
  finally { connection?.release(); }
});

assistantProductSheetRouter.get('/product-sheet', async (req: AuthRequest, res, next) => {
  let connection;
  try {
    const input = detailSchema.parse(req.query);
    const id = input.source === 'products' ? String(z.coerce.number().int().positive().safe().parse(input.id)) : z.string().uuid().parse(input.id).toLowerCase();
    const membership = input.source === 'reception' ? await resolveReceptionMembership(req.userId!, req.businessId!) : undefined;
    connection = await pool.getConnection();
    await connection.beginTransaction();
    await assertAssistantBeta(req.userId!, req.businessId!, connection, true);
    let product: ProductSheetRecord;
    if (input.source === 'products') {
      const [rows] = await connection.query<RowDataPacket[]>(
        "SELECT p.id,p.name,p.description,p.price,p.unit,p.codigo_interno,p.marca,p.procedencia,m.version AS photo_version FROM products p LEFT JOIN product_media m ON m.business_id=p.business_id AND m.source='articles' AND m.product_id=p.id WHERE p.business_id=? AND p.id=?", [req.businessId, id]);
      const row = rows[0];
      if (!row) throw notFound('No encontré ese artículo en tu empresa.');
      product = { source: 'products', id, name: row.name, subtitle: '', description: row.description ?? '', unit: row.unit,
        price: Number(row.price), attributes: [
          { label: 'Código', value: row.codigo_interno }, { label: 'Marca', value: row.marca }, { label: 'Procedencia', value: row.procedencia },
        ].filter(field => typeof field.value === 'string' && field.value.trim()), finishes: [], tones: [], photoCount: row.photo_version ? 1 : 0, photoVersion: row.photo_version ?? null };
    } else {
      const member = await authorizeReceptionCatalog(connection, req.userId!, req.businessId!, membership!.member.id);
      const [rows] = await connection.query<RowDataPacket[]>(
        `SELECT p.id,p.name,p.subtitle,p.description,p.unit,p.measurements,p.sizes,p.finishes,p.tones,p.sale_price,p.photo_version,
          (CASE WHEN OCTET_LENGTH(p.photo)>0 THEN 1 ELSE 0 END)+COALESCE(JSON_LENGTH(p.additional_photos),0) AS photo_count,c.name AS category
         FROM recepcion_products p LEFT JOIN recepcion_categories c ON c.id=p.category_id AND c.business_id=p.business_id WHERE p.business_id=? AND p.id=?`, [req.businessId, id]);
      const row = rows[0];
      if (!row) throw notFound('No encontré ese producto de Recepción en tu empresa.');
      const measurements = json<{ name: string; value: number; unit: string }[]>(row.measurements ?? []);
      const sizes = json<{ diameterCm: number | null; powerW: number | null; measureMm: number | null }[]>(row.sizes);
      const attributes = [{ label: 'Categoría', value: row.category ?? '' }, ...measurements.map(item => ({ label: item.name, value: number(item.value) + ' ' + item.unit })),
        ...sizes.flatMap((size, index) => ([['Diámetro', size.diameterCm, 'cm'], ['Potencia', size.powerW, 'W'], ['Medida', size.measureMm, 'mm']] as const)
          .filter(([, value]) => value != null).map(([label, value, unit]) => ({ label: label + (sizes.length > 1 ? ' - variante ' + (index + 1) : ''), value: number(value!) + ' ' + unit }))),
      ].filter(field => field.value.trim());
      product = { source: 'reception', id, name: row.name, subtitle: row.subtitle, description: row.description, unit: row.unit ?? 'Unidad',
        price: member.role === 'admin' ? Number(row.sale_price) : null, attributes,
        finishes: json(row.finishes), tones: json(row.tones), photoCount: Math.min(6, Number(row.photo_count)), photoVersion: row.photo_version };
    }
    await connection.commit();
    res.json({ product, version: createHash('sha256').update(JSON.stringify(product)).digest('hex') });
  } catch (error) { await connection?.rollback().catch(() => {}); next(error); }
  finally { connection?.release(); }
});
