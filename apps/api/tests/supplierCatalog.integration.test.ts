import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { CatalogSupplierInput, SupplierCatalogInput, SupplierCatalogItemInput, SupplierCatalogOperation, SupplierCatalogSnapshot } from '../src/contracts/supplierCatalog';

test('los catálogos de proveedores conservan empresas, versiones e importaciones atómicas', {
  skip: process.env.LUMIS_INTEGRATION_TEST !== '1', timeout: 180000,
}, async t => {
  await import('dotenv/config');
  const host = process.env.DB_HOST || 'localhost';
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(host), 'Las pruebas sólo usan MySQL local.');
  const database = 'lumis_supplier_catalog_test_' + process.pid + '_' + Date.now();
  process.env.DB_NAME = database;
  process.env.JWT_SECRET = 'supplier-test-only-' + database;
  const { config } = await import('../src/config');
  const mysql = await import('mysql2/promise');
  const db = await mysql.createConnection({ host, port: config.db.port, user: config.db.user, password: config.db.password, multipleStatements: true });
  let server: import('node:http').Server | undefined;
  let closePool: (() => Promise<void>) | undefined;
  t.after(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    }
    await closePool?.();
    assert.match(database, /^lumis_supplier_catalog_test_\d+_\d+$/);
    await db.query('DROP DATABASE IF EXISTS ' + database);
    await db.end();
  });
  const { runMigrations } = await import('../src/db/migrate');
  await runMigrations();
  await db.changeUser({ database });
  const { pool } = await import('../src/db/pool');
  closePool = () => pool.end();
  const { createApp } = await import('../src/app');
  const { hashPassword } = await import('../src/lib/password');
  const { signToken } = await import('../src/lib/jwt');
  server = createApp().listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server!.once('listening', resolve));
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  const call = async (route: string, status = 200, options: { token?: string; body?: unknown } = {}) => {
    const response = await fetch(base + '/api/catalog/' + route, {
      method: options.body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}) },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    return data;
  };
  const business = async (name: string) => {
    const [created] = await db.execute<ResultSetHeader>('INSERT INTO business (nombre) VALUES (?)', [name]);
    await db.execute("INSERT INTO business_licenses (business_id,plan,expires_at) VALUES (?,'plus','2099-01-01')", [created.insertId]);
    return created.insertId;
  };
  const businessA = await business('Proveedor A'), businessB = await business('Proveedor B');
  const passwordHash = await hashPassword('supplier-test-only-password');
  const account = async (businessId: number, username: string, role: 'admin' | 'seller' = 'admin') => {
    const [created] = await db.execute<ResultSetHeader>('INSERT INTO users (business_id,name,username,email,password_hash,role) VALUES (?,?,?,?,?,?)',
      [businessId, username, username, null, passwordHash, role]);
    return { id: created.insertId, token: signToken(created.insertId) };
  };
  const adminA = await account(businessA, 'catalog_admin_a'), adminB = await account(businessB, 'catalog_admin_b');
  const secondAdmin = await account(businessA, 'catalog_admin_a2'), sellerA = await account(businessA, 'catalog_seller', 'seller');
  const supplier: CatalogSupplierInput = { id: randomUUID(), name: 'Proveedor propio', contact: 'Contacto', phone: '', email: '', notes: 'Notas\noriginales' };
  const foreignSupplier = { ...supplier, id: randomUUID(), name: 'Proveedor privado B' };
  const catalog: SupplierCatalogInput = { id: randomUUID(), supplierId: supplier.id, name: 'Lista inicial', currency: 'Bs.', source: 'manual', sourceName: '' };
  const foreignCatalog = { ...catalog, id: randomUUID(), supplierId: foreignSupplier.id, name: 'Lista privada B' };
  const item = (patch: Partial<SupplierCatalogItemInput> = {}): SupplierCatalogItemInput => ({
    id: randomUUID(), catalogId: catalog.id, sku: '', name: 'Artículo', description: '', unit: 'Unidad', brand: '', origin: '', supplierPrice: null, salePrice: null, ...patch,
  });
  const write = (operation: SupplierCatalogOperation, status = 200, token = adminA.token) => call('sync', status, { token, body: operation });
  const snapshot = async (token = adminA.token) => {
    const data = await call('snapshot', 200, { token });
    return data.snapshot as SupplierCatalogSnapshot;
  };
  const firstSupplierOperation: SupplierCatalogOperation = { id: randomUUID(), kind: 'save-supplier', expectedVersion: 0, supplier };
  let firstItem: SupplierCatalogItemInput;
  let emptyItem: SupplierCatalogItemInput;

  await t.test('requiere sesión y reintenta una operación concurrente sin registrar dos proveedores', async () => {
    await call('snapshot', 401);
    await Promise.all([write(firstSupplierOperation), write(firstSupplierOperation)]);
    const initial = await snapshot();
    assert.equal(initial.suppliers.length, 1);
    assert.equal(initial.suppliers[0].version, 1);
    assert.equal(initial.suppliers[0].notes, supplier.notes);
    assert.equal((await call('snapshot', 200, { token: adminA.token })).businessId, businessA);
    assert.equal((await call('snapshot', 200, { token: adminA.token })).role, 'admin');
    const collision = await write({ ...firstSupplierOperation, supplier: { ...supplier, name: 'Datos distintos' } }, 409);
    assert.equal(collision.code, 'CATALOG_OPERATION_REUSED');
    const otherActor = await write(firstSupplierOperation, 409, secondAdmin.token);
    assert.equal(otherActor.code, 'CATALOG_CONFLICT');
    assert.equal((await snapshot()).suppliers[0].name, supplier.name);
  });

  await t.test('asigna proveedor y catálogo sólo dentro de la empresa autenticada', async () => {
    await write({ id: randomUUID(), kind: 'save-supplier', expectedVersion: 0, supplier: { ...supplier, name: 'Otro dueño del mismo UUID' } }, 200, adminB.token);
    await write({ id: randomUUID(), kind: 'save-supplier', expectedVersion: 0, supplier: foreignSupplier }, 200, adminB.token);
    await write({ id: randomUUID(), kind: 'save-catalog', expectedVersion: 0, catalog: foreignCatalog }, 200, adminB.token);
    await write({ id: randomUUID(), kind: 'save-catalog', expectedVersion: 0, catalog: { ...catalog, supplierId: foreignSupplier.id } }, 404);
    await write({ id: randomUUID(), kind: 'save-catalog', expectedVersion: 0, catalog });
    await write({ id: randomUUID(), kind: 'save-catalog', expectedVersion: 1, catalog: { ...foreignCatalog, name: 'Invadido' } }, 404);
    assert.deepEqual((await snapshot()).suppliers.map(value => value.name), [supplier.name]);
    assert.equal((await snapshot(adminB.token)).catalogs[0].name, foreignCatalog.name);
    const extraField = await call('sync', 400, { token: adminA.token, body: { ...firstSupplierOperation, businessId: businessB } });
    assert.equal(extraField.code, 'VALIDATION_ERROR');
  });

  await t.test('preserva precios vacíos, cero explícito, códigos de texto y metadatos de importación', async () => {
    firstItem = item({ sku: '00012', name: 'Producto importado', supplierPrice: 0, salePrice: 12.45 });
    emptyItem = item({ name: 'Sin precio', description: 'Texto <sin ejecutar>\nsegunda línea' });
    const imported: SupplierCatalogOperation = { id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 1,
      items: [firstItem, emptyItem], source: { type: 'xlsx', name: 'lista-proveedor.xlsx' } };
    await write(imported);
    await write(imported); // Recover a lost acknowledgement even though the catalog is now version 2.
    const current = await snapshot();
    assert.equal(current.catalogs[0].version, 2);
    assert.equal(current.catalogs[0].source, 'xlsx');
    assert.equal(current.catalogs[0].sourceName, 'lista-proveedor.xlsx');
    assert.ok(Number.isFinite(Date.parse(current.catalogs[0].updatedAt)));
    const saved = current.items.find(value => value.id === firstItem.id)!;
    assert.equal(saved.sku, '00012'); assert.equal(saved.supplierPrice, 0); assert.equal(saved.salePrice, 12.45);
    const blank = current.items.find(value => value.id === emptyItem.id)!;
    assert.equal(blank.supplierPrice, null); assert.equal(blank.salePrice, null); assert.equal(blank.description, emptyItem.description);
    const [counts] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM supplier_catalog_operations WHERE business_id=?', [businessA]);
    assert.equal(counts[0].total, 3);
    assert.equal((await snapshot(adminB.token)).items.length, 0);
  });

  await t.test('rechaza archivos inválidos y códigos repetidos sin confirmar parte de la importación', async () => {
    const before = await snapshot();
    const mutation = { id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 2,
      items: [item({ name: 'Debería revertirse', sku: 'NUEVO' }), item({ sku: '00012' })], source: { type: 'csv', name: 'fallido.csv' } } as SupplierCatalogOperation;
    assert.equal((await write(mutation, 409)).code, 'CATALOG_DUPLICATE_SKU');
    assert.deepEqual(await snapshot(), before);
    await write({ id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 2,
      items: [item({ sku: 'ABC' }), item({ sku: 'abc' })] }, 409);
    await write({ id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 2,
      items: [item(), item({ name: '' })] }, 400);
    await write({ id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 2,
      items: [item({ supplierPrice: -1 })] }, 400);
    await write({ id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 2,
      items: [item({ salePrice: 1.234 })] }, 400);
    await write({ id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 2,
      items: [item({ sku: '\u0958'.repeat(80) })] }, 400); // NFC expands each character; validate its stored length.
    const oversized = await write({ id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 2,
      items: Array.from({ length: 2001 }, () => item()) }, 413);
    assert.equal(oversized.code, 'REQUEST_STRUCTURE_TOO_LARGE');
    const duplicate = item();
    await write({ id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 2, items: [duplicate, duplicate] }, 400);
    await write({ id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 2, items: [item({ catalogId: foreignCatalog.id })] }, 400);
    assert.deepEqual(await snapshot(), before);
  });

  await t.test('detecta una versión remota nueva y no cambia artículos de otro catálogo', async () => {
    const edited = { ...firstItem, name: 'Editado por otro dispositivo' };
    await write({ id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 2, items: [edited] });
    const failed = await write({ id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 2,
      items: [{ ...firstItem, name: 'Edición vieja' }] }, 409);
    assert.equal(failed.code, 'CATALOG_CONFLICT');
    assert.equal((await snapshot()).items.find(value => value.id === firstItem.id)?.name, edited.name);
    const secondCatalog = { ...catalog, id: randomUUID(), name: 'Otro catálogo' };
    await write({ id: randomUUID(), kind: 'save-catalog', expectedVersion: 0, catalog: secondCatalog });
    const moved = await write({ id: randomUUID(), kind: 'save-items', catalogId: secondCatalog.id, expectedVersion: 1,
      items: [{ ...firstItem, catalogId: secondCatalog.id }] }, 409);
    assert.equal(moved.code, 'CATALOG_ITEM_MOVED');
    await write({ id: randomUUID(), kind: 'save-items', catalogId: foreignCatalog.id, expectedVersion: 1,
      items: [item({ catalogId: foreignCatalog.id })] }, 404);
    assert.equal((await snapshot()).catalogs.find(value => value.id === secondCatalog.id)?.version, 1);
  });

  await t.test('permite cambiar códigos dentro de un lote de forma atómica y borrar con recibo idempotente', async () => {
    await write({ id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: 3,
      items: [{ ...firstItem, sku: '' }, { ...emptyItem, sku: '00012' }] });
    const saved = await snapshot();
    assert.equal(saved.items.find(value => value.id === firstItem.id)?.sku, '');
    assert.equal(saved.items.find(value => value.id === emptyItem.id)?.sku, '00012');
    const deletion: SupplierCatalogOperation = { id: randomUUID(), kind: 'delete-item', expectedVersion: 4, catalogId: catalog.id, itemId: emptyItem.id };
    await write(deletion); await write(deletion);
    const current = await snapshot();
    assert.equal(current.catalogs.find(value => value.id === catalog.id)?.version, 5);
    assert.equal(current.items.some(value => value.id === emptyItem.id), false);
  });

  await t.test('oculta precios de compra a vendedores y revalida rol/habilitación con el mismo token', async () => {
    const seller = await call('snapshot', 200, { token: sellerA.token });
    assert.equal(seller.role, 'seller');
    assert.ok(seller.snapshot.items.every((value: object) => !Object.hasOwn(value, 'supplierPrice')));
    assert.equal(seller.snapshot.items[0].salePrice, firstItem.salePrice);
    assert.equal((await write({ ...firstSupplierOperation, id: randomUUID() }, 403, sellerA.token)).code, 'CATALOG_ACCESS_DENIED');
    await db.execute("UPDATE users SET role='seller' WHERE id=?", [adminA.id]);
    const demoted = await call('snapshot', 200, { token: adminA.token });
    assert.equal(demoted.role, 'seller');
    assert.ok(demoted.snapshot.items.every((value: object) => !Object.hasOwn(value, 'supplierPrice')));
    await write({ ...firstSupplierOperation, id: randomUUID() }, 403);
    await db.execute('UPDATE users SET enabled=0 WHERE id=?', [adminA.id]);
    await call('snapshot', 401, { token: adminA.token });
    await db.execute("UPDATE users SET enabled=1,role='admin' WHERE id=?", [adminA.id]);
  });

  await t.test('el vencimiento conserva lectura pero bloquea nuevos cambios sin guardar recibos', async () => {
    const [before] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM supplier_catalog_operations WHERE business_id=?', [businessA]);
    await db.execute("UPDATE business_licenses SET expires_at='2001-01-01' WHERE business_id=?", [businessA]);
    assert.equal((await snapshot()).suppliers.length, 1);
    const result = await write({ id: randomUUID(), kind: 'save-supplier', expectedVersion: 1, supplier: { ...supplier, name: 'Sin renovar' } }, 403);
    assert.equal(result.code, 'LICENSE_EXPIRED');
    const [after] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM supplier_catalog_operations WHERE business_id=?', [businessA]);
    assert.equal(after[0].total, before[0].total);
    assert.equal((await snapshot()).suppliers[0].name, supplier.name);
    await db.execute("UPDATE business_licenses SET expires_at='2099-01-01' WHERE business_id=?", [businessA]);
  });

  await t.test('la licencia valida el cupo del usuario principal y permite consulta fuera del cupo', async () => {
    const extraAdmin = await account(businessA, 'catalog_admin_sin_cupo');
    await db.execute("UPDATE business_licenses SET plan='free',expires_at=NULL WHERE business_id=?", [businessA]);
    assert.equal((await snapshot(extraAdmin.token)).suppliers.length, 1);
    const blocked = await write({ id: randomUUID(), kind: 'save-supplier', expectedVersion: 1,
      supplier: { ...supplier, name: 'Fuera del cupo' } }, 403, extraAdmin.token);
    assert.equal(blocked.code, 'USER_LIMIT_REACHED');
    assert.equal((await snapshot()).suppliers[0].name, supplier.name);
    await db.execute("UPDATE business_licenses SET plan='plus',expires_at='2099-01-01' WHERE business_id=?", [businessA]);
  });

  await t.test('importa 2000 filas de una vez y conserva SKUs Unicode sin truncar la clave de unicidad', async () => {
    const bulk = { ...catalog, id: randomUUID(), name: 'Importación extensa' };
    await write({ id: randomUUID(), kind: 'save-catalog', expectedVersion: 0, catalog: bulk });
    const items = Array.from({ length: 2000 }, (_, index) => item({ catalogId: bulk.id, name: 'Artículo ' + index,
      sku: index === 0 ? 'İ'.repeat(80) : '', supplierPrice: index === 1 ? 0 : null }));
    const operation: SupplierCatalogOperation = { id: randomUUID(), kind: 'save-items', catalogId: bulk.id,
      expectedVersion: 1, items, source: { type: 'csv', name: '2000-articulos.csv' } };
    await write(operation); await write(operation);
    const current = await snapshot();
    assert.equal(current.items.filter(value => value.catalogId === bulk.id).length, 2000);
    assert.equal(current.catalogs.find(value => value.id === bulk.id)?.version, 2);
    assert.equal(current.items.find(value => value.id === items[0].id)?.sku, items[0].sku);
    assert.equal((await snapshot(adminB.token)).items.length, 0);
  });

  await t.test('la migración puede repetirse y las claves foráneas no permiten enlazar otra empresa', async () => {
    const sql = await fs.readFile(path.resolve('migrations/039_supplier_catalogs.sql'), 'utf8');
    await db.query(sql); await db.query(sql);
    await assert.rejects(db.execute(`INSERT INTO supplier_catalogs (business_id,id,supplier_id,name,currency,source,source_name) VALUES (?,?,?,?,?,'manual','')`,
      [businessA, randomUUID(), foreignSupplier.id, 'Cruce', 'Bs.']), error => (error as { code?: string }).code === 'ER_NO_REFERENCED_ROW_2');
    await assert.rejects(db.execute(`INSERT INTO supplier_catalog_items (business_id,id,catalog_id,sku,name,description,unit,brand,origin) VALUES (?,?,?,?,?,?,?,?,?)`,
      [businessA, randomUUID(), foreignCatalog.id, '', 'Cruce', '', 'Unidad', '', '']), error => (error as { code?: string }).code === 'ER_NO_REFERENCED_ROW_2');
    const [sales] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM products WHERE business_id=?', [businessA]);
    assert.equal(sales[0].total, 0, 'Los catálogos importados todavía no publican ni modifican artículos comerciales.');
  });
});
