import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { CatalogPricingRule, SupplierCatalogItemInput, SupplierCatalogOperation, SupplierCatalogSnapshot } from '../src/contracts/supplierCatalog';

test('las revisiones de listas conservan precios, preferencias, inactivos y aislamiento empresarial', {
  skip: process.env.LUMIS_INTEGRATION_TEST !== '1', timeout: 180000,
}, async t => {
  await import('dotenv/config'); const host = process.env.DB_HOST || '127.0.0.1';
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(host), 'Sólo se permite MySQL local.');
  const database = 'lumis_catalog_pricing_test_' + process.pid + '_' + Date.now();
  process.env.DB_NAME = database; process.env.JWT_SECRET = 'catalog-pricing-test-' + database;
  const { config } = await import('../src/config'), mysql = await import('mysql2/promise');
  const db = await mysql.createConnection({ host, port: config.db.port, user: config.db.user, password: config.db.password, multipleStatements: true });
  let server: import('node:http').Server | undefined, closePool: (() => Promise<void>) | undefined;
  t.after(async () => {
    if (server) { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve())); }
    await closePool?.(); assert.match(database, /^lumis_catalog_pricing_test_\d+_\d+$/);
    await db.query('DROP DATABASE IF EXISTS ' + database); await db.end();
  });
  const { runMigrations } = await import('../src/db/migrate'); await runMigrations(); await db.changeUser({ database });
  const { pool } = await import('../src/db/pool'); closePool = () => pool.end();
  const { hashPassword } = await import('../src/lib/password'), { signToken } = await import('../src/lib/jwt'), { createApp } = await import('../src/app');
  server = createApp().listen(0, '127.0.0.1'); await new Promise<void>(resolve => server!.once('listening', resolve));
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  const call = async (route: string, token: string, body?: unknown, status = 200) => {
    const response = await fetch(base + '/api/catalog/' + route, { method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json(); assert.equal(response.status, status, JSON.stringify(result));
    assert.equal(response.headers.get('Cache-Control'), 'no-store'); return result;
  };
  const business = async (name: string) => {
    const [row] = await db.execute<ResultSetHeader>('INSERT INTO business (nombre) VALUES (?)', [name]);
    await db.execute("INSERT INTO business_licenses (business_id,plan,expires_at) VALUES (?,'plus','2099-01-01')", [row.insertId]); return row.insertId;
  };
  const businessA = await business('Precios A'), businessB = await business('Precios B'), passwordHash = await hashPassword('test-only-catalog-prices');
  const account = async (businessId: number, username: string, role: 'admin' | 'seller' = 'admin') => {
    const [row] = await db.execute<ResultSetHeader>('INSERT INTO users (business_id,name,username,email,password_hash,role) VALUES (?,?,?,?,?,?)',
      [businessId, username, username, null, passwordHash, role]); return { id: row.insertId, token: signToken(row.insertId) };
  };
  const admin = await account(businessA, 'prices_admin'), other = await account(businessB, 'prices_other'), seller = await account(businessA, 'prices_seller', 'seller');
  const write = (operation: SupplierCatalogOperation, status = 200, token = admin.token) => call('sync', token, operation, status);
  const snapshot = async (token = admin.token): Promise<SupplierCatalogSnapshot> => (await call('snapshot', token)).snapshot;
  const supplier = { id: randomUUID(), name: 'Proveedor', contact: '', phone: '', email: '', notes: '' };
  await write({ id: randomUUID(), kind: 'save-supplier', expectedVersion: 0, supplier });
  await write({ id: randomUUID(), kind: 'save-supplier', expectedVersion: 0, supplier }, 200, other.token);
  const catalog = { id: randomUUID(), supplierId: supplier.id, name: 'Lista A', currency: 'Bs.', source: 'manual' as const, sourceName: '' };
  const secondCatalog = { ...catalog, id: randomUUID(), name: 'Lista secundaria' }, foreignCatalog = { ...catalog, id: randomUUID(), name: 'Lista privada B' };
  for (const value of [catalog, secondCatalog]) await write({ id: randomUUID(), kind: 'save-catalog', expectedVersion: 0, catalog: value });
  await write({ id: randomUUID(), kind: 'save-catalog', expectedVersion: 0, catalog: foreignCatalog }, 200, other.token);
  const item = (patch: Partial<SupplierCatalogItemInput> = {}): SupplierCatalogItemInput => ({ id: randomUUID(), catalogId: catalog.id,
    sku: '', name: 'Artículo', description: '', unit: 'Unidad', brand: '', origin: '', supplierPrice: null, salePrice: null, ...patch });
  const markup: CatalogPricingRule = { mode: 'markup', percent: 25, rounding: 'cent' }, margin: CatalogPricingRule = { mode: 'margin', percent: 20, rounding: 'unit' };
  const a = item({ sku: 'A1', name: 'Artículo A', supplierPrice: 10, salePrice: 12.5, pricingRule: markup, active: true });
  const b = item({ sku: 'A2', name: 'Artículo B', supplierPrice: 20, salePrice: 25, pricingRule: margin });
  const c = item({ sku: 'A3', name: 'Artículo C', supplierPrice: 0, salePrice: 0, pricingRule: { ...markup, percent: 33.33333 }, active: false });
  const d = item({ sku: 'KEEP', name: 'Ausente en archivo posterior' });
  const foreignItem = item({ catalogId: foreignCatalog.id, sku: 'B1', name: 'Privado B', supplierPrice: 999, pricingRule: markup });
  const secondItem = item({ catalogId: secondCatalog.id, sku: 'S1' });
  await write({ id: randomUUID(), kind: 'save-items', expectedVersion: 1, catalogId: foreignCatalog.id, items: [foreignItem] }, 200, other.token);
  await write({ id: randomUUID(), kind: 'save-items', expectedVersion: 1, catalogId: secondCatalog.id, items: [secondItem] });
  const ownCatalog = async () => (await snapshot()).catalogs.find(value => value.id === catalog.id)!;
  const ownItem = async (id: string) => (await snapshot()).items.find(value => value.id === id)! as SupplierCatalogItemInput;
  const legacy = (value: SupplierCatalogItemInput, patch: Partial<SupplierCatalogItemInput> = {}): SupplierCatalogItemInput => {
    const { pricingRule: _rule, active: _active, ...old } = value; return { ...old, ...patch };
  };
  const save = async (items: SupplierCatalogItemInput[], source?: { type: 'csv' | 'xlsx' | 'pdf' | 'images'; name: string }) => {
    const current = await ownCatalog(); return write({ id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: current.version, items, ...(source ? { source } : {}) });
  };
  const update = async (items: SupplierCatalogItemInput[], inactiveItemIds: string[], source = { type: 'xlsx' as const, name: 'Nueva lista.xlsx' }) => {
    const current = await ownCatalog(); return write({ id: randomUUID(), kind: 'update-list', catalogId: catalog.id, expectedVersion: current.version, items, inactiveItemIds, source });
  };
  const audits = async () => (await db.query<RowDataPacket[]>('SELECT * FROM supplier_catalog_revisions WHERE business_id=? AND catalog_id=? ORDER BY revision', [businessA, catalog.id]))[0];

  await t.test('los clientes antiguos reciben defaults y pueden guardar sin los campos nuevos', async () => {
    const before = await ownCatalog(); assert.equal(before.listRevision, 0); assert.equal(before.lastImportedAt, null);
    await save([a, b, c, d]);
    assert.equal((await ownCatalog()).version, before.version + 1); assert.equal((await ownCatalog()).listRevision, 0);
    assert.deepEqual((await ownItem(a.id)).pricingRule, markup); assert.equal((await ownItem(c.id)).active, false);
    assert.equal((await ownItem(d.id)).active, true); assert.equal((await ownItem(d.id)).pricingRule, null);
    assert.equal((await ownItem(c.id)).supplierPrice, 0); assert.equal((await ownItem(c.id)).salePrice, 0);
    assert.equal((await audits()).length, 0);
  });

  await t.test('una importación legacy revisa metadata una sola vez y conserva la regla preferida al cambiar el costo', async () => {
    const before = await ownCatalog();
    const operation: SupplierCatalogOperation = { id: randomUUID(), kind: 'save-items', catalogId: catalog.id, expectedVersion: before.version,
      items: [legacy(await ownItem(a.id), { supplierPrice: 11 })], source: { type: 'csv', name: 'lista-v1.csv' } };
    await write(operation); const after = await ownCatalog(); await write(operation);
    assert.deepEqual(await ownCatalog(), after); assert.equal(after.version, before.version + 1); assert.equal(after.listRevision, 1);
    assert.ok(Number.isFinite(Date.parse(after.lastImportedAt!))); assert.equal(after.sourceName, 'lista-v1.csv');
    assert.equal((await ownItem(a.id)).salePrice, 12.5); assert.deepEqual((await ownItem(a.id)).pricingRule, markup);
    const audit = await audits(); assert.equal(audit.length, 1);
    assert.equal(JSON.parse(audit[0].before_json).items[0].supplierPrice, 10);
    assert.equal(JSON.parse(audit[0].after_json).items[0].supplierPrice, 11);
    const reused = await write({ ...operation, source: { type: 'csv', name: 'otra-lista.csv' } }, 409);
    assert.equal(reused.code, 'CATALOG_OPERATION_REUSED'); assert.deepEqual(await ownCatalog(), after);
  });

  await t.test('un precio manual sin regla explícita limpia preferencia; omitir active conserva inactivos y no altera fecha de importación', async () => {
    const before = await ownCatalog();
    await save([legacy(await ownItem(a.id), { salePrice: 13 }), legacy(await ownItem(c.id), { supplierPrice: 1 })]);
    assert.equal((await ownItem(a.id)).pricingRule, null);
    assert.deepEqual((await ownItem(c.id)).pricingRule, { ...markup, percent: 33.33333 }); assert.equal((await ownItem(c.id)).active, false);
    const after = await ownCatalog(); assert.equal(after.listRevision, before.listRevision); assert.equal(after.lastImportedAt, before.lastImportedAt);
    assert.equal((await audits()).length, 1);
    await save([{ ...await ownItem(a.id), pricingRule: { ...margin, percent: 30.123456789 }, active: false },
      { ...await ownItem(c.id), pricingRule: null, active: true }]);
    assert.equal((await ownItem(a.id)).pricingRule?.percent, 30.123456789); assert.equal((await ownItem(a.id)).salePrice, 13);
    assert.equal((await ownItem(a.id)).active, false); assert.equal((await ownItem(c.id)).pricingRule, null); assert.equal((await ownItem(c.id)).active, true);
  });

  const e = item({ sku: 'NEW', name: 'Nuevo E', supplierPrice: 5, salePrice: 8, pricingRule: { ...markup, percent: 60 } });
  await t.test('actualizar lista hace upsert e inactiva solo los IDs elegidos con una versión y revisión', async () => {
    const before = await ownCatalog();
    await update([legacy(await ownItem(a.id), { name: 'A actualizado', supplierPrice: 14, active: true }), e], [b.id]);
    const after = await ownCatalog(); assert.equal(after.version, before.version + 1); assert.equal(after.listRevision, 2); assert.equal(after.source, 'xlsx');
    assert.equal((await ownItem(b.id)).active, false); assert.equal((await ownItem(d.id)).active, true); assert.equal((await ownItem(a.id)).active, true);
    assert.equal((await ownItem(a.id)).salePrice, 13); assert.equal((await ownItem(a.id)).pricingRule?.percent, 30.123456789);
    assert.equal((await ownItem(e.id)).active, true);
    const audit = await audits(); assert.equal(audit.length, 2); assert.equal(audit[1].operation_kind, 'update-list');
    const changes = JSON.parse(audit[1].after_json); assert.equal(changes.items.length, 3);
    assert.equal(changes.items.find((value: { id: string }) => value.id === b.id).active, false);
    assert.equal(changes.catalog.listRevision, 2);
  });

  await t.test('conflictos, códigos repetidos, datos privados inválidos y referencias de otra lista revierten toda la revisión', async () => {
    const current = await ownCatalog(), before = await snapshot(), beforeAudit = await audits();
    const [beforeReceipts] = await db.query<RowDataPacket[]>('SELECT COUNT(*) n FROM supplier_catalog_operations WHERE business_id=?', [businessA]);
    const valid: Extract<SupplierCatalogOperation, { kind: 'update-list' }> = { id: randomUUID(), kind: 'update-list', catalogId: catalog.id,
      expectedVersion: current.version, items: [legacy(await ownItem(a.id), { name: 'Nunca confirmar' })], inactiveItemIds: [b.id], source: { type: 'pdf', name: 'cambio.pdf' } };
    assert.equal((await write({ ...valid, expectedVersion: current.version - 1 }, 409)).code, 'CATALOG_CONFLICT');
    assert.equal((await write({ ...valid, items: [item({ sku: 'A2' })] }, 409)).code, 'CATALOG_DUPLICATE_SKU');
    await write({ ...valid, items: [item({ sku: 'dup' }), item({ sku: ' DUP ' })] }, 409);
    await write({ ...valid, items: [item({ name: '' })] }, 400);
    await write({ ...valid, items: [item({ pricingRule: { ...margin, percent: 100 } })] }, 400);
    await call('sync', admin.token, { ...valid, items: [item({ active: null as unknown as boolean })] }, 400);
    await call('sync', admin.token, { ...valid, items: [item({ pricingRule: { ...markup, privateCost: 999 } as unknown as CatalogPricingRule })] }, 400);
    await write({ ...valid, items: [], inactiveItemIds: [foreignItem.id] }, 404);
    assert.equal((await write({ ...valid, items: [], inactiveItemIds: [secondItem.id] }, 409)).code, 'CATALOG_ITEM_MOVED');
    await write({ ...valid, items: [], inactiveItemIds: [b.id, b.id] }, 400);
    await write({ ...valid, inactiveItemIds: [a.id] }, 400);
    await write({ ...valid, items: [item({ catalogId: foreignCatalog.id })] }, 400);
    await write({ ...valid, catalogId: foreignCatalog.id, items: [], inactiveItemIds: [] }, 404);
    assert.equal((await write({ ...valid, items: [], inactiveItemIds: Array.from({ length: 2001 }, () => randomUUID()) }, 413)).code,
      'REQUEST_STRUCTURE_TOO_LARGE');
    await call('sync', admin.token, { ...valid, source: { type: 'pdf', name: 'ajeno.pdf', path: '/otra-empresa/privado.pdf' } }, 400);
    assert.deepEqual(await snapshot(), before); assert.deepEqual(await audits(), beforeAudit);
    const [afterReceipts] = await db.query<RowDataPacket[]>('SELECT COUNT(*) n FROM supplier_catalog_operations WHERE business_id=?', [businessA]);
    assert.equal(afterReceipts[0].n, beforeReceipts[0].n);
    assert.equal((await snapshot(other.token)).items[0].supplierPrice, foreignItem.supplierPrice);
  });

  await t.test('se pueden inactivar sin borrar y reactivar sin perder regla ni historial', async () => {
    await update([], [e.id]); assert.equal((await ownItem(e.id)).active, false);
    await save([legacy(await ownItem(e.id))]); assert.equal((await ownItem(e.id)).active, false); assert.equal((await ownItem(e.id)).pricingRule?.percent, 60);
    await save([legacy(await ownItem(e.id), { active: true })]); assert.equal((await ownItem(e.id)).active, true);
    const current = await ownCatalog(); await update([], []);
    assert.equal((await ownCatalog()).listRevision, current.listRevision! + 1); assert.equal((await ownCatalog()).version, current.version + 1);
  });

  await t.test('el vendedor nunca recibe costo ni regla inferible; permisos y licencia se revalidan antes de mutar', async () => {
    for (const token of [seller.token]) {
      const publicData = await snapshot(token);
      assert.ok(publicData.items.every(value => !Object.hasOwn(value, 'supplierPrice') && !Object.hasOwn(value, 'pricingRule')));
      assert.ok(publicData.items.some(value => value.active === false));
    }
    const current = await ownCatalog(), operation: SupplierCatalogOperation = { id: randomUUID(), kind: 'update-list', catalogId: catalog.id,
      expectedVersion: current.version, items: [], inactiveItemIds: [], source: { type: 'images', name: 'sin-permiso' } };
    assert.equal((await write(operation, 403, seller.token)).code, 'CATALOG_ACCESS_DENIED');
    await db.execute("UPDATE users SET role='seller' WHERE id=?", [admin.id]);
    assert.ok((await snapshot()).items.every(value => !Object.hasOwn(value, 'pricingRule') && !Object.hasOwn(value, 'supplierPrice')));
    await write(operation, 403); await db.execute("UPDATE users SET role='admin' WHERE id=?", [admin.id]);
    await db.execute("UPDATE business_licenses SET expires_at='2000-01-01' WHERE business_id=?", [businessA]);
    assert.ok((await snapshot()).items.some(value => value.pricingRule));
    assert.equal((await write(operation, 403)).code, 'LICENSE_EXPIRED'); assert.deepEqual(await ownCatalog(), current);
    await db.execute("UPDATE business_licenses SET expires_at='2099-01-01' WHERE business_id=?", [businessA]);
  });

  await t.test('un fallo al insertar partes de auditoría revierte artículos, metadata y recibo, permitiendo reintentar el mismo ID', async () => {
    const isolated = { ...catalog, id: randomUUID(), name: 'Rollback de auditoría' };
    await write({ id: randomUUID(), kind: 'save-catalog', expectedVersion: 0, catalog: isolated });
    const operation: SupplierCatalogOperation = { id: randomUUID(), kind: 'update-list', expectedVersion: 1, catalogId: isolated.id,
      items: Array.from({ length: 100 }, (_, index) => item({ catalogId: isolated.id, name: 'Fila ' + index, description: 'a'.repeat(1000) })),
      inactiveItemIds: [], source: { type: 'csv', name: 'reintento.csv' } };
    await db.query(`CREATE TRIGGER reject_catalog_audit_part BEFORE INSERT ON supplier_catalog_revision_parts FOR EACH ROW
      BEGIN IF NEW.snapshot_side='after' AND NEW.part_index=1 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='simulated audit storage failure'; END IF; END`);
    const logger = console.error;
    try { console.error = () => {}; await write(operation, 500); }
    finally { console.error = logger; await db.query('DROP TRIGGER reject_catalog_audit_part'); }
    const [rows] = await db.query<RowDataPacket[]>(`SELECT version,list_revision,last_imported_at,
      (SELECT COUNT(*) FROM supplier_catalog_items WHERE business_id=? AND catalog_id=?) AS items,
      (SELECT COUNT(*) FROM supplier_catalog_revisions WHERE business_id=? AND catalog_id=?) AS revisions,
      (SELECT COUNT(*) FROM supplier_catalog_operations WHERE business_id=? AND user_id=? AND id=?) AS receipts
      FROM supplier_catalogs WHERE business_id=? AND id=?`,
    [businessA, isolated.id, businessA, isolated.id, businessA, admin.id, operation.id, businessA, isolated.id]);
    assert.equal(rows[0].version, 1); assert.equal(rows[0].list_revision, 0); assert.equal(rows[0].last_imported_at, null);
    assert.equal(rows[0].items, 0); assert.equal(rows[0].revisions, 0); assert.equal(rows[0].receipts, 0);
    await write(operation); await write(operation);
    const current = (await snapshot()).catalogs.find(value => value.id === isolated.id)!;
    assert.equal(current.version, 2); assert.equal(current.listRevision, 1);
  });

  await t.test('2000 altas y 2000 inactivos se aplican juntos y el reintento concurrente no duplica la revisión', async () => {
    const bulk = { ...catalog, id: randomUUID(), name: 'Lista extensa' };
    await write({ id: randomUUID(), kind: 'save-catalog', expectedVersion: 0, catalog: bulk });
    const description = '💡á'.repeat(333) + 'é'; // Exactly 1000 UTF-16 units, with astral pairs at audit fragment boundaries.
    const oldRows = Array.from({ length: 2000 }, (_, index) => item({ catalogId: bulk.id, name: 'Anterior ' + index, sku: 'OLD-' + index,
      description, supplierPrice: 0, salePrice: 0, pricingRule: markup }));
    await write({ id: randomUUID(), kind: 'save-items', expectedVersion: 1, catalogId: bulk.id, items: oldRows });
    const newRows = Array.from({ length: 2000 }, (_, index) => item({ catalogId: bulk.id, name: 'Actual ' + index, sku: 'NEW-' + index,
      description, supplierPrice: null, salePrice: 0, pricingRule: { ...margin, percent: 10.123456789 } }));
    const operation: SupplierCatalogOperation = { id: randomUUID(), kind: 'update-list', expectedVersion: 2, catalogId: bulk.id,
      items: newRows, inactiveItemIds: oldRows.map(value => value.id), source: { type: 'images', name: 'lista-extensa' } };
    await Promise.all([write(operation), write(operation)]);
    const data = await snapshot(), rows = data.items.filter(value => value.catalogId === bulk.id), value = data.catalogs.find(value => value.id === bulk.id)!;
    assert.equal(rows.length, 4000); assert.equal(rows.filter(value => value.active).length, 2000); assert.equal(value.version, 3); assert.equal(value.listRevision, 1);
    const [audit] = await db.query<RowDataPacket[]>('SELECT COUNT(*) n FROM supplier_catalog_revisions WHERE business_id=? AND catalog_id=?', [businessA, bulk.id]); assert.equal(audit[0].n, 1);
    assert.ok(rows.every(value => value.description === description));
    const [history] = await db.query<RowDataPacket[]>('SELECT * FROM supplier_catalog_revisions WHERE business_id=? AND catalog_id=?', [businessA, bulk.id]);
    const reconstruct = async (side: 'before' | 'after') => {
      const [parts] = await db.query<RowDataPacket[]>('SELECT part_index,payload FROM supplier_catalog_revision_parts WHERE business_id=? AND catalog_id=? AND revision=? AND snapshot_side=? ORDER BY part_index',
        [businessA, bulk.id, history[0].revision, side]);
      assert.equal(parts.length, Number(history[0][side + '_parts'])); assert.ok(parts.length > 1);
      parts.forEach((part, index) => {
        assert.equal(part.part_index, index);
        const first = part.payload.charCodeAt(0), last = part.payload.charCodeAt(part.payload.length - 1);
        assert.ok(first < 0xDC00 || first > 0xDFFF, 'Un fragmento no empieza con la mitad de un carácter astral.');
        assert.ok(last < 0xD800 || last > 0xDBFF, 'Un fragmento no termina con la mitad de un carácter astral.');
      });
      const json = parts.map(part => part.payload).join(''); assert.doesNotMatch(json, /\uFFFD/); return JSON.parse(json);
    };
    const beforeItems = (await reconstruct('before')).items, afterItems = (await reconstruct('after')).items;
    assert.equal(beforeItems.length, 2000); assert.equal(afterItems.length, 4000);
    assert.ok(beforeItems.every((value: { description: string }) => value.description === description));
    assert.ok(afterItems.every((value: { description: string }) => value.description === description));
    assert.equal((await snapshot(other.token)).items.length, 1);
  });

  await t.test('repetir 041 conserva preferencias y revisiones; filas SQL antiguas reciben defaults seguros', async () => {
    const before = await ownCatalog(), beforeRules = (await ownItem(a.id)).pricingRule;
    const sql = await fs.readFile(path.resolve('migrations/041_supplier_catalog_pricing.sql'), 'utf8'); await db.query(sql); await db.query(sql);
    assert.deepEqual(await ownCatalog(), before); assert.deepEqual((await ownItem(a.id)).pricingRule, beforeRules);
    const id = randomUUID();
    await db.execute(`INSERT INTO supplier_catalog_items (business_id,id,catalog_id,sku,name,description,unit,brand,origin,supplier_price,sale_price)
      VALUES (?,?,?,'','Viejo SQL','','Unidad','','',NULL,0)`, [businessA, id, catalog.id]);
    const row = await ownItem(id); assert.equal(row.active, true); assert.equal(row.pricingRule, null); assert.equal(row.salePrice, 0); assert.equal(row.supplierPrice, null);
  });
});
