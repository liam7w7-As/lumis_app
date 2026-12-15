import { createHash } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/pool';
import type { SupplierCatalogOperation, SupplierCatalogSnapshot } from '../contracts/supplierCatalog';
import { validatePricingRule } from '../contracts/catalogPricing';
import { ApiError, unauthorized } from '../middlewares/errorHandler';
import { assertWritable } from './licenses';
import { catalogSkuKey } from './supplierCatalogSchema';

interface Account extends RowDataPacket { business_id: number; enabled: number; role: 'admin' | 'seller' }
const missing = () => new ApiError(404, 'El proveedor o catálogo no está disponible en esta empresa.', 'CATALOG_NOT_FOUND');
const conflict = () => new ApiError(409, 'Este catálogo cambió en otro dispositivo. Revisa los cambios pendientes antes de volver a guardar.', 'CATALOG_CONFLICT');
const duplicateSku = () => new ApiError(409, 'Hay códigos de artículo repetidos en este catálogo. Revisa los códigos antes de guardar.', 'CATALOG_DUPLICATE_SKU');
const money = (value: unknown) => value === null ? null : Number(value);
function pricingRule(value: unknown) {
  if (value === null || value === undefined) return null;
  return validatePricingRule(typeof value === 'string' ? JSON.parse(value) : value);
}
function catalogOutput(row: RowDataPacket) {
  return { id: row.id, supplierId: row.supplier_id, name: row.name, currency: row.currency,
    source: row.source, sourceName: row.source_name, version: Number(row.version), updatedAt: new Date(row.updated_at).toISOString(),
    listRevision: Number(row.list_revision ?? 0), lastImportedAt: row.last_imported_at === null || row.last_imported_at === undefined ? null : new Date(row.last_imported_at).toISOString() };
}
function itemOutput(row: RowDataPacket, administrator: boolean) {
  return { id: row.id, catalogId: row.catalog_id, sku: row.sku, name: row.name, description: row.description,
    unit: row.unit, brand: row.brand, origin: row.origin, active: Boolean(row.active ?? 1), salePrice: money(row.sale_price),
    ...(row.photo_version ? { photoVersion: String(row.photo_version) } : {}),
    ...(administrator ? { supplierPrice: money(row.supplier_price), pricingRule: pricingRule(row.pricing_rule) } : {}) };
}
function revisionParts(json: string) {
  const parts: string[] = [];
  for (let start = 0; start < json.length;) {
    let end = Math.min(start + 64000, json.length);
    const last = json.charCodeAt(end - 1);
    if (end < json.length && last >= 0xD800 && last <= 0xDBFF) end--; // Keep astral characters intact in each UTF-8 SQL value.
    parts.push(json.slice(start, end)); start = end;
  }
  return parts;
}

async function inTransaction<T>(work: (connection: PoolConnection) => Promise<T>, readOnly = false) {
  const connection = await pool.getConnection();
  try {
    if (readOnly) await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally { connection.release(); }
}

async function account(connection: PoolConnection, userId: number, businessId: number, lock = false) {
  const [rows] = await connection.query<Account[]>(
    'SELECT business_id,enabled,role FROM users WHERE id=?' + (lock ? ' FOR UPDATE' : ''), [userId],
  );
  if (!rows[0]?.enabled || Number(rows[0].business_id) !== businessId) throw unauthorized('Tu usuario ya no está disponible en esta empresa.');
  return rows[0];
}

function expected(row: RowDataPacket | undefined, version: number) {
  if (!row) { if (version !== 0) throw missing(); return; }
  if (Number(row.version) !== version) throw conflict();
}

export function readSupplierCatalogSnapshot(businessId: number, userId: number): Promise<{ snapshot: SupplierCatalogSnapshot; businessId: number; role: 'admin' | 'seller' }> {
  return inTransaction(async connection => {
    const actor = await account(connection, userId, businessId);
    const [suppliers] = await connection.query<RowDataPacket[]>(`
      SELECT id,name,contact,phone,email,notes,version FROM supplier_catalog_suppliers WHERE business_id=? ORDER BY name,id
    `, [businessId]);
    const [catalogs] = await connection.query<RowDataPacket[]>(`
      SELECT id,supplier_id,name,currency,source,source_name,version,updated_at,list_revision,last_imported_at FROM supplier_catalogs WHERE business_id=? ORDER BY updated_at DESC,id
    `, [businessId]);
    const [items] = await connection.query<RowDataPacket[]>(`
      SELECT i.id,i.catalog_id,i.sku,i.name,i.description,i.unit,i.brand,i.origin,i.sale_price,i.active,m.version AS photo_version${actor.role === 'admin' ? ',i.supplier_price,i.pricing_rule' : ''}
      FROM supplier_catalog_items i LEFT JOIN product_media m ON m.business_id=i.business_id AND m.source='supplier_catalog' AND m.product_id=i.id
      WHERE i.business_id=? ORDER BY i.catalog_id,i.name,i.id
    `, [businessId]);
    return { businessId, role: actor.role, snapshot: {
      suppliers: suppliers.map(row => ({ id: row.id, name: row.name, contact: row.contact, phone: row.phone, email: row.email, notes: row.notes, version: Number(row.version) })),
      catalogs: catalogs.map(catalogOutput),
      items: items.map(row => itemOutput(row, actor.role === 'admin')),
    } };
  }, true);
}

async function saveSupplier(connection: PoolConnection, businessId: number, operation: Extract<SupplierCatalogOperation, { kind: 'save-supplier' }>) {
  const input = operation.supplier;
  const [rows] = await connection.query<RowDataPacket[]>('SELECT version FROM supplier_catalog_suppliers WHERE business_id=? AND id=? FOR UPDATE', [businessId, input.id]);
  expected(rows[0], operation.expectedVersion);
  if (!rows.length) {
    await connection.execute(`INSERT INTO supplier_catalog_suppliers (business_id,id,name,contact,phone,email,notes,version) VALUES (?,?,?,?,?,?,?,1)`,
      [businessId, input.id, input.name, input.contact, input.phone, input.email, input.notes]);
  } else {
    await connection.execute(`UPDATE supplier_catalog_suppliers SET name=?,contact=?,phone=?,email=?,notes=?,version=version+1 WHERE business_id=? AND id=?`,
      [input.name, input.contact, input.phone, input.email, input.notes, businessId, input.id]);
  }
}

async function saveCatalog(connection: PoolConnection, businessId: number, operation: Extract<SupplierCatalogOperation, { kind: 'save-catalog' }>) {
  const input = operation.catalog;
  const [suppliers] = await connection.query<RowDataPacket[]>('SELECT id FROM supplier_catalog_suppliers WHERE business_id=? AND id=?', [businessId, input.supplierId]);
  if (!suppliers.length) throw missing();
  const [rows] = await connection.query<RowDataPacket[]>('SELECT version FROM supplier_catalogs WHERE business_id=? AND id=? FOR UPDATE', [businessId, input.id]);
  expected(rows[0], operation.expectedVersion);
  if (!rows.length) {
    await connection.execute(`INSERT INTO supplier_catalogs (business_id,id,supplier_id,name,currency,source,source_name,version) VALUES (?,?,?,?,?,?,?,1)`,
      [businessId, input.id, input.supplierId, input.name, input.currency, input.source, input.sourceName]);
  } else {
    await connection.execute(`UPDATE supplier_catalogs SET supplier_id=?,name=?,currency=?,source=?,source_name=?,version=version+1 WHERE business_id=? AND id=?`,
      [input.supplierId, input.name, input.currency, input.source, input.sourceName, businessId, input.id]);
  }
}

async function catalogForChange(connection: PoolConnection, businessId: number, catalogId: string, version: number) {
  const [catalogs] = await connection.query<RowDataPacket[]>('SELECT id,supplier_id,name,currency,source,source_name,version,updated_at,list_revision,last_imported_at FROM supplier_catalogs WHERE business_id=? AND id=? FOR UPDATE', [businessId, catalogId]);
  if (!catalogs[0]) throw missing();
  expected(catalogs[0], version);
  return catalogs[0];
}

async function saveItems(connection: PoolConnection, businessId: number, userId: number, operation: Extract<SupplierCatalogOperation, { kind: 'save-items' | 'update-list' }>) {
  const catalog = await catalogForChange(connection, businessId, operation.catalogId, operation.expectedVersion);
  const ids = operation.items.map(item => item.id);
  const inactiveIds = operation.kind === 'update-list' ? operation.inactiveItemIds : [];
  const affectedIds = [...ids, ...inactiveIds];
  const affectedPlaceholders = affectedIds.map(() => '?').join(',');
  const previous = affectedIds.length ? (await connection.query<RowDataPacket[]>(
    `SELECT id,catalog_id,sku,name,description,unit,brand,origin,supplier_price,sale_price,pricing_rule,active
      FROM supplier_catalog_items WHERE business_id=? AND id IN (${affectedPlaceholders})`, [businessId, ...affectedIds],
  ))[0] : [];
  if (previous.some(row => row.catalog_id !== operation.catalogId)) throw new ApiError(409, 'Un artículo ya pertenece a otro catálogo. Crea una copia para esta lista.', 'CATALOG_ITEM_MOVED');
  const previousById = new Map(previous.map(row => [String(row.id), row]));
  if (inactiveIds.some(id => !previousById.has(id))) throw missing();
  const requestedKeys = operation.items.map(item => catalogSkuKey(item.sku)).filter((key): key is string => key !== null);
  if (new Set(requestedKeys).size !== requestedKeys.length) throw duplicateSku();
  if (requestedKeys.length) {
    const [existingSkus] = await connection.query<RowDataPacket[]>(
      `SELECT id FROM supplier_catalog_items WHERE business_id=? AND catalog_id=? AND sku_key IN (${requestedKeys.map(() => '?').join(',')})`,
      [businessId, operation.catalogId, ...requestedKeys],
    );
    const requestedIds = new Set(ids);
    if (existingSkus.some(row => !requestedIds.has(row.id))) throw duplicateSku();
  }
  const before = operation.source ? { catalog: catalogOutput(catalog), items: previous.map(row => itemOutput(row, true)) } : null;
  if (ids.length) {
    const idPlaceholders = ids.map(() => '?').join(',');
    // Clear only upserted uniqueness keys inside this transaction. Inactive rows
    // keep their SKU, allowing reactivation without silently replacing an identity.
    await connection.query(`UPDATE supplier_catalog_items SET sku_key=NULL WHERE business_id=? AND id IN (${idPlaceholders})`, [businessId, ...ids]);
    // Bounded bulk statements also work on MySQL hosts with 1 MB packets.
    // Every batch remains inside this one transaction and revision.
    for (let offset = 0; offset < operation.items.length; offset += 100) {
      const batch = operation.items.slice(offset, offset + 100), values: (string | number | null)[] = [];
      for (const item of batch) {
        const old = previousById.get(item.id);
        const rule = item.pricingRule !== undefined ? item.pricingRule
          : old && item.salePrice === money(old.sale_price) ? pricingRule(old.pricing_rule) : null;
        const active = item.active ?? (old ? Boolean(old.active) : true);
        values.push(businessId, item.id, operation.catalogId, item.sku, catalogSkuKey(item.sku),
          item.name, item.description, item.unit, item.brand, item.origin, item.supplierPrice, item.salePrice,
          rule === null ? null : JSON.stringify(rule), active ? 1 : 0);
      }
      await connection.query(`INSERT INTO supplier_catalog_items
        (business_id,id,catalog_id,sku,sku_key,name,description,unit,brand,origin,supplier_price,sale_price,pricing_rule,active)
        VALUES ${batch.map(() => '(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').join(',')}
        ON DUPLICATE KEY UPDATE sku=VALUES(sku),sku_key=VALUES(sku_key),name=VALUES(name),description=VALUES(description),
          unit=VALUES(unit),brand=VALUES(brand),origin=VALUES(origin),supplier_price=VALUES(supplier_price),sale_price=VALUES(sale_price),
          pricing_rule=VALUES(pricing_rule),active=VALUES(active)`, values);
    }
  }
  if (inactiveIds.length) await connection.query(`UPDATE supplier_catalog_items SET active=0 WHERE business_id=? AND catalog_id=? AND id IN (${inactiveIds.map(() => '?').join(',')})`,
    [businessId, operation.catalogId, ...inactiveIds]);
  await connection.execute('UPDATE supplier_catalogs SET version=version+1' + (operation.source ? ',source=?,source_name=?,list_revision=list_revision+1,last_imported_at=UTC_TIMESTAMP(3)' : '') + ' WHERE business_id=? AND id=?',
    [...(operation.source ? [operation.source.type, operation.source.name] : []), businessId, operation.catalogId]);
  if (operation.source) {
    const afterCatalog = await catalogForChange(connection, businessId, operation.catalogId, operation.expectedVersion + 1);
    const afterItems = affectedIds.length ? (await connection.query<RowDataPacket[]>(`SELECT id,catalog_id,sku,name,description,unit,brand,origin,
      supplier_price,sale_price,pricing_rule,active FROM supplier_catalog_items WHERE business_id=? AND catalog_id=? AND id IN (${affectedPlaceholders})`,
    [businessId, operation.catalogId, ...affectedIds]))[0] : [];
    const snapshots = { before_json: JSON.stringify(before), after_json: JSON.stringify({ catalog: catalogOutput(afterCatalog), items: afterItems.map(row => itemOutput(row, true)) }) };
    const beforeParts = revisionParts(snapshots.before_json), afterParts = revisionParts(snapshots.after_json);
    await connection.execute(`INSERT INTO supplier_catalog_revisions
      (business_id,catalog_id,revision,user_id,operation_id,operation_kind,source,source_name,before_json,after_json,before_parts,after_parts)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [businessId, operation.catalogId, Number(afterCatalog.list_revision), userId, operation.id, operation.kind,
      operation.source.type, operation.source.name, beforeParts.length === 1 ? snapshots.before_json : 'null', afterParts.length === 1 ? snapshots.after_json : 'null',
      beforeParts.length === 1 ? 0 : beforeParts.length, afterParts.length === 1 ? 0 : afterParts.length]);
    const parts = [
      ...(beforeParts.length > 1 ? beforeParts.map((payload, index) => ({ side: 'before', payload, index })) : []),
      ...(afterParts.length > 1 ? afterParts.map((payload, index) => ({ side: 'after', payload, index })) : []),
    ];
    for (let offset = 0; offset < parts.length; offset += 4) {
      const batch = parts.slice(offset, offset + 4), values: (string | number)[] = [];
      for (const part of batch) values.push(businessId, operation.catalogId, Number(afterCatalog.list_revision), part.side, part.index, part.payload);
      await connection.query(`INSERT INTO supplier_catalog_revision_parts
        (business_id,catalog_id,revision,snapshot_side,part_index,payload) VALUES ${batch.map(() => '(?,?,?,?,?,?)').join(',')}`, values);
    }
  }
}

async function deleteItem(connection: PoolConnection, businessId: number, operation: Extract<SupplierCatalogOperation, { kind: 'delete-item' }>) {
  await catalogForChange(connection, businessId, operation.catalogId, operation.expectedVersion);
  const [items] = await connection.query<RowDataPacket[]>('SELECT id FROM supplier_catalog_items WHERE business_id=? AND catalog_id=? AND id=?', [businessId, operation.catalogId, operation.itemId]);
  if (!items.length) throw missing();
  await connection.execute('DELETE FROM supplier_catalog_items WHERE business_id=? AND catalog_id=? AND id=?', [businessId, operation.catalogId, operation.itemId]);
  await connection.execute('UPDATE supplier_catalogs SET version=version+1 WHERE business_id=? AND id=?', [businessId, operation.catalogId]);
}

export function syncSupplierCatalog(businessId: number, userId: number, operation: SupplierCatalogOperation) {
  const requestHash = createHash('sha256').update(JSON.stringify(operation)).digest('hex');
  return inTransaction(async connection => {
    const actor = await account(connection, userId, businessId, true);
    if (actor.role !== 'admin') throw new ApiError(403, 'Solo el administrador puede gestionar catálogos de proveedores.', 'CATALOG_ACCESS_DENIED');
    await assertWritable(businessId, userId, connection, true);
    const [receipts] = await connection.query<RowDataPacket[]>(
      'SELECT request_hash FROM supplier_catalog_operations WHERE business_id=? AND user_id=? AND id=? FOR UPDATE', [businessId, userId, operation.id],
    );
    if (receipts[0]) {
      if (receipts[0].request_hash !== requestHash) throw new ApiError(409, 'Esta operación ya confirmó otros datos. Revisa los cambios pendientes.', 'CATALOG_OPERATION_REUSED');
      return { ok: true as const };
    }
    if (operation.kind === 'save-supplier') await saveSupplier(connection, businessId, operation);
    else if (operation.kind === 'save-catalog') await saveCatalog(connection, businessId, operation);
    else if (operation.kind === 'save-items' || operation.kind === 'update-list') await saveItems(connection, businessId, userId, operation);
    else await deleteItem(connection, businessId, operation);
    await connection.execute('INSERT INTO supplier_catalog_operations (business_id,user_id,id,request_hash) VALUES (?,?,?,?)',
      [businessId, userId, operation.id, requestHash]);
    return { ok: true as const };
  });
}
