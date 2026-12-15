import { createHash } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { AssistantInventoryChange, AssistantInventoryPage, AssistantInventoryProduct, AssistantInventorySource } from '../contracts/assistantInventory';
import { assistantInventorySources } from '../contracts/assistantInventory';
import { pool } from '../db/pool';
import { ApiError, badRequest, conflict, notFound } from '../middlewares/errorHandler';
import { assertAssistantBeta } from './assistantBeta';
import { assertWritable } from './licenses';
import { authorizeReceptionCatalog, resolveReceptionMembership, type ReceptionMembership } from './receptionModule';
import { inventoryChangesSchema, inventorySearchSchema } from './assistantInventorySchema';
import { auditAssistantWrite } from './assistantAudit';
import { catalogSkuKey } from './supplierCatalogSchema';
import { decodeImage } from './imageUpload';

type Actor = { businessId: number; userId: number };
const literal = (value: string) => '%' + value.replace(/[!%_]/g, '!$&') + '%';
const json = <T>(value: T | string): T => typeof value === 'string' ? JSON.parse(value) as T : value;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const canonicalId = (source: AssistantInventorySource, id: string) => {
  if (source === 'articles') {
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) throw badRequest('El identificador del artículo no es válido.');
    return id;
  }
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) throw badRequest('El identificador del producto no es válido.');
  return id.toLowerCase();
};

export function inventoryStatement(source: AssistantInventorySource) {
  if (source === 'articles') return {
    from: "products i LEFT JOIN product_media m ON m.business_id=i.business_id AND m.source='articles' AND m.product_id=i.id",
    fields: "i.id,i.name,i.description,i.unit,i.price AS salePrice,i.codigo_interno AS code,i.marca AS brand,i.procedencia AS origin,NULL AS containerId,NULL AS containerName,m.version AS photoVersion,CASE WHEN OCTET_LENGTH(m.photo)>0 THEN 1 ELSE 0 END AS photoCount,0 AS parentVersion",
    search: "CONCAT_WS(' ',i.name,i.description,i.codigo_interno,i.marca,i.procedencia,i.unit)",
  };
  if (source === 'reception') return {
    from: 'recepcion_products i JOIN recepcion_categories c ON c.business_id=i.business_id AND c.id=i.category_id',
    fields: "i.id,i.name,i.description,i.unit,i.sale_price AS salePrice,i.sku AS code,i.brand,i.origin,c.id AS containerId,c.name AS containerName,i.photo_version AS photoVersion,(CASE WHEN OCTET_LENGTH(i.photo)>0 THEN 1 ELSE 0 END)+COALESCE(JSON_LENGTH(i.additional_photos),0) AS photoCount,0 AS parentVersion",
    search: "CONCAT_WS(' ',i.name,i.sku,i.subtitle,i.description,i.unit,i.brand,i.origin,c.name)",
  };
  return {
    from: "supplier_catalog_items i JOIN supplier_catalogs c ON c.business_id=i.business_id AND c.id=i.catalog_id JOIN supplier_catalog_suppliers s ON s.business_id=c.business_id AND s.id=c.supplier_id LEFT JOIN product_media m ON m.business_id=i.business_id AND m.source='supplier_catalog' AND m.product_id=i.id",
    fields: "i.id,i.name,i.description,i.unit,i.sale_price AS salePrice,i.supplier_price AS supplierPrice,i.sku AS code,i.brand,i.origin,c.id AS containerId,CONCAT(c.name,' · ',s.name) AS containerName,m.version AS photoVersion,CASE WHEN OCTET_LENGTH(m.photo)>0 THEN 1 ELSE 0 END AS photoCount,c.version AS parentVersion,c.currency,i.pricing_rule AS pricingRule",
    search: "CONCAT_WS(' ',i.name,i.sku,i.description,i.unit,i.brand,i.origin,c.name,s.name)",
  };
}

export function inventoryProduct(source: AssistantInventorySource, row: RowDataPacket, prices: boolean, currency: string): AssistantInventoryProduct {
  const data = {
    source, id: String(row.id), name: String(row.name), description: row.description ?? '', unit: row.unit ?? 'Unidad',
    code: row.code ?? '', brand: row.brand ?? '', origin: row.origin ?? '',
    salePrice: prices && row.salePrice !== null ? Number(row.salePrice) : null,
    ...(source === 'supplier_catalog' && prices ? { supplierPrice: row.supplierPrice === null ? null : Number(row.supplierPrice) } : {}),
    containerId: row.containerId ?? null, containerName: row.containerName ?? null, currency: row.currency ?? currency,
    photoVersion: row.photoVersion ?? null, photoCount: Number(row.photoCount),
  };
  return { ...data, version: hash([data, Number(row.parentVersion), prices ? row.pricingRule ?? null : null]) };
}

async function receptionAccess(actor: Actor, explicit: boolean) {
  try { return await resolveReceptionMembership(actor.userId, actor.businessId); }
  catch (error) {
    if (!explicit && error instanceof ApiError && error.code === 'RECEPTION_ACCESS_DENIED') return undefined;
    throw error;
  }
}

export async function searchAssistantInventory(actor: Actor, raw: unknown, pageSize = 10): Promise<AssistantInventoryPage> {
  const input = inventorySearchSchema.parse(raw);
  await assertAssistantBeta(actor.userId, actor.businessId);
  const membership = input.source === 'reception' || input.source === 'all' ? await receptionAccess(actor, input.source === 'reception') : undefined;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const account = await assertAssistantBeta(actor.userId, actor.businessId, connection, true);
    let reception: ReceptionMembership | undefined;
    if (membership) reception = await authorizeReceptionCatalog(connection, actor.userId, actor.businessId, membership.member.id);
    const [[business]] = await connection.query<RowDataPacket[]>('SELECT moneda FROM business WHERE id=?', [actor.businessId]);
    const groups: AssistantInventoryPage['groups'] = [], products: AssistantInventoryProduct[] = [];
    for (const source of input.source === 'all' ? assistantInventorySources : [input.source]) {
      if (source === 'reception' && !reception) { groups.push({ source, total: 0, available: false }); continue; }
      const spec = inventoryStatement(source), params: unknown[] = [actor.businessId];
      let where = 'i.business_id=?' + (source === 'supplier_catalog' ? ' AND i.active=1' : '');
      for (const term of input.query.split(/\s+/).filter(Boolean).slice(0, 8)) {
        where += ` AND ${spec.search} COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '!'`; params.push(literal(term));
      }
      if (input.ids.length) {
        const ids = input.ids.filter(id => source === 'articles' ? /^[1-9]\d*$/.test(id) : /^[a-f0-9-]{36}$/i.test(id));
        if (!ids.length) { groups.push({ source, total: 0, available: true }); continue; }
        where += ' AND i.id IN (' + ids.map(() => '?').join(',') + ')'; params.push(...ids);
      }
      if (input.catalog && source === 'supplier_catalog') {
        where += " AND (c.id=? OR CONCAT_WS(' ',c.name,s.name) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '!')";
        params.push(input.catalog, literal(input.catalog));
      }
      const [[totals]] = await connection.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM ' + spec.from + ' WHERE ' + where, params);
      const [rows] = await connection.query<RowDataPacket[]>('SELECT ' + spec.fields + ' FROM ' + spec.from + ' WHERE ' + where +
        ' ORDER BY i.name,i.id LIMIT ? OFFSET ?', [...params, pageSize, (input.page - 1) * pageSize]);
      groups.push({ source, total: Number(totals.total), available: true });
      products.push(...rows.map(row => inventoryProduct(source, row, source === 'reception' ? reception?.role === 'admin' : source !== 'supplier_catalog' || account.role === 'admin', business?.moneda ?? 'Bs.')));
    }
    await connection.commit();
    return { products, groups, page: input.page, pageSize, more: groups.some(group => input.page * pageSize < group.total) };
  } catch (error) { await connection.rollback().catch(() => {}); throw error; }
  finally { connection.release(); }
}

function checkPatch(change: AssistantInventoryChange) {
  const { patch, source } = change;
  if (source !== 'supplier_catalog' && patch.supplierPrice !== undefined) throw badRequest('El precio de proveedor pertenece a Mi catálogo. En Recepción los costos se registran por lote.');
  if (source === 'reception' && patch.name !== undefined && patch.name.length > 120) throw badRequest('El nombre en Recepción admite hasta 120 caracteres.');
  if (source === 'articles' && patch.code !== undefined && patch.code.length > 50) throw badRequest('El código de Artículos admite hasta 50 caracteres.');
  if (source !== 'reception' && patch.description !== undefined && patch.description.length > 1000) throw badRequest('La descripción admite hasta 1000 caracteres.');
  if (source !== 'reception' && (patch.coverIndex !== undefined || patch.useAttachedCover || change.photoBase64)) throw badRequest('El cambio de portada pertenece a Recepción.');
  if (!!change.photoBase64 !== !!patch.useAttachedCover) throw badRequest('Adjunta la foto que quieres usar de portada.');
  if (change.photoBase64) {
    const decoded = decodeImage(change.photoBase64);
    if (decoded.ext !== 'jpeg' || decoded.buffer.length > 500000 || decoded.buffer.toString('base64') !== change.photoBase64) throw badRequest('Vuelve a adjuntar la foto desde el chat. Debe ser JPEG y pesar hasta 500 KB.');
  }
}

async function lockProduct(connection: PoolConnection, actor: Actor, source: AssistantInventorySource, id: string) {
  const spec = inventoryStatement(source);
  if (source === 'supplier_catalog') {
    const [[item]] = await connection.query<RowDataPacket[]>('SELECT catalog_id FROM supplier_catalog_items WHERE business_id=? AND id=?', [actor.businessId, id]);
    if (!item) throw notFound('El producto ya no está disponible en esta empresa.');
    await connection.query('SELECT id FROM supplier_catalogs WHERE business_id=? AND id=? FOR UPDATE', [actor.businessId, item.catalog_id]);
  }
  const [[row]] = await connection.query<RowDataPacket[]>('SELECT ' + spec.fields +
    (source === 'reception' ? ',i.photo,i.additional_photos' : '') + ' FROM ' + spec.from + ' WHERE i.business_id=? AND i.id=?' +
    (source === 'supplier_catalog' ? ' AND i.active=1' : '') + ' FOR UPDATE', [actor.businessId, id]);
  if (!row) throw notFound('El producto ya no está disponible en esta empresa.');
  return row;
}

export async function changeAssistantInventory(actor: Actor, raw: unknown) {
  const input = inventoryChangesSchema.parse(raw);
  const changes = input.changes.map(change => ({ ...change, id: canonicalId(change.source, change.id) }))
    .sort((a, b) => (a.source + ':' + a.id).localeCompare(b.source + ':' + b.id));
  if (new Set(changes.map(change => change.source + ':' + change.id)).size !== changes.length) throw badRequest('El producto aparece más de una vez.');
  changes.forEach(checkPatch);
  await assertAssistantBeta(actor.userId, actor.businessId);
  const membership = changes.some(change => change.source === 'reception') ? await receptionAccess(actor, true) : undefined;
  const fingerprint = hash(changes.map(({ photoBase64, ...change }) => ({ ...change, photoHash: photoBase64 ? hash(photoBase64) : null })));
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const account = await assertAssistantBeta(actor.userId, actor.businessId, connection, true);
    if (account.role !== 'admin') throw new ApiError(403, 'Solo el administrador puede editar estos productos.');
    await assertWritable(actor.businessId, actor.userId, connection, true);
    if (membership) {
      const current = await authorizeReceptionCatalog(connection, actor.userId, actor.businessId, membership.member.id);
      if (current.role !== 'admin') throw new ApiError(403, 'Tu acceso no permite editar Recepción.');
    }
    const [[receipt]] = await connection.query<RowDataPacket[]>(
      'SELECT task,details FROM assistant_business_audit WHERE business_id=? AND user_id=? AND operation_id=? FOR UPDATE',
      [actor.businessId, actor.userId, input.operationId]);
    if (receipt) {
      const details = json<{ fingerprint: string; updated: { source: AssistantInventorySource; id: string }[] }>(receipt.details);
      if (receipt.task !== 'edit_inventory' || details.fingerprint !== fingerprint) throw conflict('Esta confirmación ya se usó para otros cambios.');
      await connection.commit(); return { updated: details.updated };
    }
    const [[business]] = await connection.query<RowDataPacket[]>('SELECT moneda FROM business WHERE id=?', [actor.businessId]);
    const locked = [];
    for (const change of changes) {
      const row = await lockProduct(connection, actor, change.source, change.id);
      if (inventoryProduct(change.source, row, true, business?.moneda ?? 'Bs.').version !== change.version)
        throw conflict('El producto o su catálogo cambió desde la revisión. Vuelve a consultar antes de confirmar.');
      if (change.patch.coverIndex !== undefined && change.patch.coverIndex >= Number(row.photoCount)) throw badRequest('Esa foto no existe en la galería del producto.');
      locked.push({ change, row });
    }
    const catalogs = new Set<string>();
    for (const { change, row } of locked) {
      const { source, patch, id } = change;
      const values: unknown[] = [], sets: string[] = [];
      const columns: Record<string, string> = { name: 'name', description: 'description', unit: 'unit',
        salePrice: source === 'articles' ? 'price' : 'sale_price', supplierPrice: 'supplier_price',
        code: source === 'articles' ? 'codigo_interno' : 'sku', brand: source === 'articles' ? 'marca' : 'brand', origin: source === 'articles' ? 'procedencia' : 'origin' };
      for (const [key, value] of Object.entries(patch)) if (columns[key] && value !== undefined) { sets.push(columns[key] + '=?'); values.push(value); }
      if (source === 'supplier_catalog') {
        if (patch.code !== undefined) { sets.push('sku_key=?'); values.push(catalogSkuKey(patch.code)); }
        if (patch.salePrice !== undefined) sets.push('pricing_rule=NULL');
        catalogs.add(row.containerId);
      }
      if (source === 'reception' && (patch.coverIndex !== undefined || patch.useAttachedCover)) {
        const extras = (row.additional_photos ? json<string[]>(row.additional_photos) : []).filter(photo => typeof photo === 'string' && !!photo);
        let cover: Buffer = row.photo;
        if (patch.useAttachedCover) {
          cover = Buffer.from(change.photoBase64!, 'base64');
          if (extras.length < 5 && Buffer.isBuffer(row.photo) && row.photo.length) extras.unshift(row.photo.toString('base64'));
        }
        else if (patch.coverIndex! > 0) { const index = patch.coverIndex! - 1; cover = Buffer.from(extras[index], 'base64'); extras[index] = row.photo.toString('base64'); }
        sets.push('photo=?', 'additional_photos=?', 'photo_version=?'); values.push(cover, JSON.stringify(extras), input.operationId);
      }
      const table = source === 'articles' ? 'products' : source === 'reception' ? 'recepcion_products' : 'supplier_catalog_items';
      await connection.query('UPDATE ' + table + ' SET ' + sets.join(',') + ' WHERE business_id=? AND id=?', [...values, actor.businessId, id]);
    }
    for (const id of [...catalogs].sort()) await connection.execute('UPDATE supplier_catalogs SET version=version+1 WHERE business_id=? AND id=?', [actor.businessId, id]);
    const updated = changes.map(({ source, id }) => ({ source, id }));
    await auditAssistantWrite(connection, actor, input.operationId, 'edit_inventory', { fingerprint, updated,
      changes: changes.map(({ photoBase64, ...change }) => ({ ...change, ...(photoBase64 ? { attachedPhoto: true } : {}) })) });
    await connection.commit(); return { updated };
  } catch (error) {
    await connection.rollback().catch(() => {});
    if ((error as { code?: string }).code === 'ER_DUP_ENTRY') throw conflict('Ese código ya existe en la misma lista. Revisa el producto antes de guardar.');
    throw error;
  } finally { connection.release(); }
}
