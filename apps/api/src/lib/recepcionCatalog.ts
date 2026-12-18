import { createHash } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/pool';
import { ApiError, badRequest, conflict, notFound } from '../middlewares/errorHandler';
import type { RecepcionUser } from './recepcionAccounts';
import { listRecepcionCostings, saveRecepcionCosting } from './recepcionProductionCost';
import type {
  CatalogCategory, CatalogLot, CatalogOperation, CatalogProduct, CatalogSupplier,
} from './recepcionCatalogSchema';

interface ProductRow extends RowDataPacket, Omit<CatalogProduct, 'finishes' | 'sizes' | 'tones' | 'salePrice' | 'measurements'> {
  finishes: CatalogProduct['finishes'] | string;
  sizes: CatalogProduct['sizes'] | string;
  tones: CatalogProduct['tones'] | string;
  measurements: NonNullable<CatalogProduct['measurements']> | string | null;
  salePrice?: string;
  createdOn?: string | null;
  photoVersion: string;
  photoCount: number;
  artDone: number;
}

interface LotRow extends RowDataPacket, Omit<CatalogLot, 'quantity' | 'unitCost'> {
  quantity: string;
  unitCost: string;
}

interface PhotoRow extends RowDataPacket {
  photo: Buffer;
  version: string;
}

function decodeJson<T>(value: T | string): T {
  return typeof value === 'string' ? JSON.parse(value) as T : value;
}

function decodeProduct(row: ProductRow) {
  return {
    id: row.id,
    name: row.name,
    subtitle: row.subtitle,
    description: row.description,
    categoryId: row.categoryId,
    unit: row.unit ?? 'Unidad',
    measurements: row.measurements ? decodeJson(row.measurements) : [],
    finishes: decodeJson(row.finishes),
    sizes: decodeJson(row.sizes),
    tones: decodeJson(row.tones),
    artDone: Boolean(row.artDone),
    photoVersion: row.photoVersion,
    ...(Number(row.photoCount) !== 1 ? { photoCount: Number(row.photoCount) } : {}),
    ...(row.salePrice === undefined ? {} : { salePrice: Number(row.salePrice) }),
    ...(row.createdOn ? { createdOn: row.createdOn } : {}),
  };
}

function decodeLot(row: LotRow): CatalogLot {
  return {
    id: row.id,
    productId: row.productId,
    supplierId: row.supplierId,
    receivedOn: row.receivedOn,
    quantity: Number(row.quantity),
    unitCost: Number(row.unitCost),
    unit: row.unit ?? 'Unidad',
  };
}

const lotFields = `id, product_id AS productId, supplier_id AS supplierId,
  DATE_FORMAT(received_on, '%Y-%m-%d') AS receivedOn, quantity, unit_cost AS unitCost, unit`;

async function inTransaction<T>(work: (connection: PoolConnection) => Promise<T>, readOnly = false): Promise<T> {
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
  } finally {
    connection.release();
  }
}

export type ReceptionCatalogAuthorization = (connection: PoolConnection) => Promise<RecepcionUser>;

export function getRecepcionCatalog(user: RecepcionUser, authorize?: ReceptionCatalogAuthorization) {
  return inTransaction(async connection => {
    const { businessId, role } = authorize ? await authorize(connection) : user;
    const [categories] = await connection.execute<(RowDataPacket & CatalogCategory)[]>(
      'SELECT id, name FROM recepcion_categories WHERE business_id = ? ORDER BY name, id', [businessId],
    );
    const [units] = await connection.execute<RowDataPacket[]>('SELECT name FROM recepcion_units WHERE business_id = ? ORDER BY name', [businessId]);
    const adminFields = role === 'admin' ? ", sale_price AS salePrice, DATE_FORMAT(created_on, '%Y-%m-%d') AS createdOn" : '';
    const [products] = await connection.execute<ProductRow[]>(`
      SELECT id, name, subtitle, description, category_id AS categoryId, unit, measurements, finishes, sizes, tones,
        art_done AS artDone, photo_version AS photoVersion, (CASE WHEN OCTET_LENGTH(photo)>0 THEN 1 ELSE 0 END) + COALESCE(JSON_LENGTH(additional_photos), 0) AS photoCount${adminFields}
      FROM recepcion_products WHERE business_id = ? ORDER BY name, id
    `, [businessId]);
    if (role !== 'admin') {
      return { role, categories, products: products.map(decodeProduct), suppliers: [], lots: [], units: units.map(row => row.name as string), costings: [] };
    }
    const [suppliers] = await connection.execute<(RowDataPacket & CatalogSupplier)[]>(
      'SELECT id, name, phone, nit, address, contact FROM recepcion_suppliers WHERE business_id = ? ORDER BY name, id',
      [businessId],
    );
    const [lots] = await connection.execute<LotRow[]>(
      'SELECT ' + lotFields + ' FROM recepcion_lots WHERE business_id = ? ORDER BY received_on DESC, id', [businessId],
    );
    return { role, categories, products: products.map(decodeProduct), suppliers, lots: lots.map(decodeLot), units: units.map(row => row.name as string), costings: await listRecepcionCostings(connection, businessId) };
  }, true);
}

export function receptionPhotoIndex(raw: unknown) {
  if (raw === undefined) return 0;
  if (typeof raw !== 'string' || !/^[0-5]$/.test(raw)) throw badRequest('La posición de la foto no es válida.');
  return Number(raw);
}

export async function getRecepcionProductPhoto(businessId: number, id: string, authorize?: ReceptionCatalogAuthorization, index = 0) {
  return inTransaction(async connection => {
    if (authorize) await authorize(connection);
    const [rows] = await connection.execute<(PhotoRow & { extra?: string | null })[]>(
      index === 0
        ? 'SELECT photo, photo_version AS version FROM recepcion_products WHERE business_id = ? AND id = ?'
        : 'SELECT JSON_UNQUOTE(JSON_EXTRACT(additional_photos, ?)) AS extra, photo_version AS version FROM recepcion_products WHERE business_id = ? AND id = ?',
      index === 0 ? [businessId, id] : ['$[' + (index - 1) + ']', businessId, id]);
    const row = rows[0];
    const base64 = index === 0 ? row?.photo?.toString('base64') : row?.extra;
    if (!base64) throw notFound('La foto del producto no está disponible.');
    return { base64, version: row.version };
  }, true);
}

function isDuplicate(error: unknown) {
  return (error as { code?: string })?.code === 'ER_DUP_ENTRY';
}

async function claimOperation(
  connection: PoolConnection, { id: userId, businessId }: RecepcionUser, operation: CatalogOperation,
) {
  const requestHash = createHash('sha256').update(JSON.stringify(operation)).digest('hex');
  try {
    await connection.execute(
      'INSERT INTO recepcion_catalog_operations (business_id, user_id, id, request_hash) VALUES (?, ?, ?, ?)',
      [businessId, userId, operation.id, requestHash],
    );
    return true;
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    const [rows] = await connection.execute<RowDataPacket[]>(`
      SELECT request_hash FROM recepcion_catalog_operations
      WHERE business_id = ? AND user_id = ? AND id = ?
    `, [businessId, userId, operation.id]);
    if (rows[0]?.request_hash !== requestHash) {
      throw conflict('Este envío ya se utilizó con otros datos. Revisa el registro pendiente.');
    }
    return false;
  }
}

async function ensureCategory(connection: PoolConnection, businessId: number, id: string, category?: CatalogCategory) {
  if (category) {
    await connection.execute(`
      INSERT INTO recepcion_categories (business_id, id, name) VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE id = id
    `, [businessId, category.id, category.name]);
  }
  const [rows] = await connection.execute<(RowDataPacket & CatalogCategory)[]>(
    'SELECT id, name FROM recepcion_categories WHERE business_id = ? AND id = ?', [businessId, id],
  );
  if (!rows[0]) throw notFound('La categoría no está disponible en tu empresa.');
  if (category && rows[0].name !== category.name) throw conflict('La categoría de este envío ya tiene otro nombre.');
}

async function ensureSupplier(connection: PoolConnection, businessId: number, id: string, supplier?: CatalogSupplier) {
  if (supplier) {
    await connection.execute(`
      INSERT INTO recepcion_suppliers (business_id, id, name, phone, nit, address, contact)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE id = id
    `, [businessId, supplier.id, supplier.name, supplier.phone, supplier.nit, supplier.address, supplier.contact]);
  }
  const [rows] = await connection.execute<(RowDataPacket & CatalogSupplier)[]>(
    'SELECT id, name, phone, nit, address, contact FROM recepcion_suppliers WHERE business_id = ? AND id = ?',
    [businessId, id],
  );
  const existing = rows[0];
  if (!existing) throw notFound('El proveedor no está disponible en tu empresa.');
  if (supplier && (Object.keys(supplier) as Array<keyof CatalogSupplier>).some(key => supplier[key] !== existing[key])) {
    throw conflict('El proveedor de este envío ya tiene otros datos.');
  }
}

const unitKey = (name: string) => name.trim().normalize('NFC').toLocaleLowerCase('es');
async function saveUnits(connection: PoolConnection, businessId: number, names: readonly string[]) {
  const units = new Map(names.map(name => [unitKey(name), name.trim().normalize('NFC')]));
  if (!units.size) return;
  await connection.execute(`INSERT INTO recepcion_units (business_id, unit_key, name)
    VALUES ${[...units].map(() => '(?,?,?)').join(',')} ON DUPLICATE KEY UPDATE name = name`,
  [...units].flatMap(([key, name]) => [businessId, key, name]));
}

async function addLot(connection: PoolConnection, businessId: number, lot: CatalogLot, supplier?: CatalogSupplier) {
  const product = await lockProduct(connection, businessId, lot.productId);
  if (!product) throw notFound('El producto no está disponible en tu empresa.');
  const unit = product.unit as string;
  if (lot.unit && unitKey(lot.unit) !== unitKey(unit)) throw badRequest(`El lote debe registrarse en ${unit}, la unidad de este producto.`);
  await ensureSupplier(connection, businessId, lot.supplierId, supplier);
  try {
    await connection.execute(`
      INSERT INTO recepcion_lots (business_id, id, product_id, supplier_id, received_on, quantity, unit_cost, unit)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [businessId, lot.id, lot.productId, lot.supplierId, lot.receivedOn, lot.quantity, lot.unitCost, unit]);
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    const [rows] = await connection.execute<LotRow[]>(
      'SELECT ' + lotFields + ' FROM recepcion_lots WHERE business_id = ? AND id = ? FOR UPDATE', [businessId, lot.id],
    );
    const existing = rows[0] && decodeLot(rows[0]);
    if (!existing || (Object.keys(lot) as Array<keyof CatalogLot>).some(key => lot[key] !== existing[key])) {
      throw conflict('Este lote ya está registrado con otros datos.');
    }
  }
}

async function lockProduct(connection: PoolConnection, businessId: number, id: string) {
  const [rows] = await connection.execute<RowDataPacket[]>(
    'SELECT id, unit, measurements FROM recepcion_products WHERE business_id = ? AND id = ? FOR UPDATE', [businessId, id],
  );
  return rows[0] ?? null;
}

async function saveProduct(
  connection: PoolConnection, businessId: number, operation: Extract<CatalogOperation, { kind: 'save-product' }>,
) {
  const { product, category, supplier, firstLot, photo, additionalPhotos, createdOn } = operation;
  const exists = await lockProduct(connection, businessId, product.id);
  if (exists && firstLot) throw conflict('El producto ya tiene un lote inicial.');
  if (!exists && (!firstLot || !photo)) throw badRequest('Para registrar el producto agrega una foto y su primer lote.');

  const unit = product.unit ?? (exists?.unit as string | undefined) ?? 'Unidad';
  if (exists && unitKey(unit) !== unitKey(exists.unit as string)) {
    throw badRequest('Este producto ya tiene lotes recibidos. Registra otro producto para utilizar una unidad distinta.');
  }
  const measurements = product.measurements ?? (exists?.measurements ? decodeJson(exists.measurements) as NonNullable<CatalogProduct['measurements']> : []);
  await saveUnits(connection, businessId, [unit, ...measurements.map(measurement => measurement.unit)]);

  await ensureCategory(connection, businessId, product.categoryId, category);
  const data = [product.categoryId, product.name, product.subtitle, product.description, JSON.stringify(product.finishes),
    JSON.stringify(product.sizes), JSON.stringify(product.tones), product.salePrice, unit, JSON.stringify(measurements)];
  const imageData = photo ? Buffer.from(photo, 'base64') : null;
  const gallery = additionalPhotos ? JSON.stringify(additionalPhotos) : null;
  if (exists) {
    await connection.execute(`
      UPDATE recepcion_products SET category_id = ?, name = ?, subtitle = ?, description = ?,
        finishes = ?, sizes = ?, tones = ?, sale_price = ?, unit = ?, measurements = ?,
        photo = COALESCE(?, photo), photo_version = COALESCE(?, photo_version), additional_photos = COALESCE(?, additional_photos)
      WHERE business_id = ? AND id = ?
    `, [...data, imageData, photo ? operation.id : null, gallery, businessId, product.id]);
  } else {
    await connection.execute(`
      INSERT INTO recepcion_products (business_id, id, category_id, name, subtitle, description,
        finishes, sizes, tones, sale_price, unit, measurements, photo, photo_version, additional_photos, created_on)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [businessId, product.id, ...data, imageData, operation.id, gallery, createdOn ?? firstLot!.receivedOn]);
    await addLot(connection, businessId, firstLot!, supplier);
  }
}

export async function syncRecepcionCatalog(user: RecepcionUser, operation: CatalogOperation, authorize?: ReceptionCatalogAuthorization,
  auditLot?: (connection: PoolConnection) => Promise<void>) {
  await inTransaction(async connection => {
    const actor = authorize ? await authorize(connection) : user;
    if (actor.role !== 'admin' && (operation.kind !== 'set-art' || !operation.done)) {
      throw new ApiError(403, 'Solo un administrador de Recepción puede realizar esta acción.');
    }
    if (!await claimOperation(connection, actor, operation)) return;
    if (operation.kind === 'edit-supplier') {
      const [[current]] = await connection.query<RowDataPacket[]>('SELECT id,name,phone,nit,address,contact FROM recepcion_suppliers WHERE business_id=? AND id=? FOR UPDATE', [actor.businessId, operation.supplier.id]);
      if (!current) throw notFound('El proveedor no está disponible en tu empresa.');
      if (Object.entries(operation.expected).some(([key, value]) => current[key] !== value)) throw conflict('Los datos del proveedor cambiaron. Actualiza la ficha y vuelve a revisar tu cambio.');
      const next = operation.supplier;
      await connection.execute('UPDATE recepcion_suppliers SET name=?,phone=?,nit=?,address=?,contact=? WHERE business_id=? AND id=?',
        [next.name,next.phone,next.nit,next.address,next.contact,actor.businessId,next.id]);
      if (auditLot) await auditLot(connection);
      return;
    }
    if (operation.kind === 'change-lot-supplier') {
      const [[lot]] = await connection.query<RowDataPacket[]>('SELECT id,supplier_id FROM recepcion_lots WHERE business_id=? AND id=? FOR UPDATE', [actor.businessId,operation.lotId]);
      if (!lot) throw notFound('El lote no está disponible en tu empresa.');
      if (lot.supplier_id !== operation.previousSupplierId) throw conflict('El proveedor del lote cambió. Actualiza la ficha antes de confirmar.');
      await ensureSupplier(connection,actor.businessId,operation.supplierId,operation.supplier);
      await connection.execute('UPDATE recepcion_lots SET supplier_id=? WHERE business_id=? AND id=?', [operation.supplierId,actor.businessId,operation.lotId]);
      if (auditLot) await auditLot(connection);
      return;
    }
    if (operation.kind === 'save-unit') {
      await saveUnits(connection, actor.businessId, [operation.name]);
      return;
    }
    if (operation.kind === 'save-costing') {
      await saveRecepcionCosting(connection, actor.businessId, operation.costing);
      await saveUnits(connection, actor.businessId, [operation.costing.unit, ...operation.costing.materials.map(item => item.unit)]);
      return;
    }
    if (operation.kind === 'save-product') {
      await saveProduct(connection, actor.businessId, operation);
      return;
    }
    const productId = operation.kind === 'set-art' ? operation.productId : operation.lot.productId;
    if (!await lockProduct(connection, actor.businessId, productId)) {
      throw notFound('El producto no está disponible en tu empresa.');
    }
    if (operation.kind === 'set-art') {
      await connection.execute('UPDATE recepcion_products SET art_done = ? WHERE business_id = ? AND id = ?',
        [operation.done ? 1 : 0, actor.businessId, productId]);
      return;
    }
    await addLot(connection, actor.businessId, operation.lot, operation.supplier);
    if (auditLot) await auditLot(connection);
  });
  return { ok: true };
}
