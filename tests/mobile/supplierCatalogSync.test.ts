import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { emptySupplierCatalog, projectSupplierCatalog, supplierCatalogScope, discardSupplierCatalogOperations, supplierCatalogScanDraftKey } from '../../apps/mobile/src/supplierCatalog/model';
import { createSupplierCatalogSync } from '../../apps/mobile/src/supplierCatalog/sync';
import type { SupplierCatalogOperation, SupplierCatalogSnapshot } from '../../apps/mobile/src/supplierCatalog/model';
import type { SupplierCatalogDatabase } from '../../apps/mobile/src/supplierCatalog/store';
import type { ModuleTransport } from '../../apps/mobile/src/receptionModule/client';

class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}
const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const failure = (status: number, code: string) => new ApiError(status, code, code);
const scope = supplierCatalogScope('https://catalog.test/', 1, 7, 'admin');
const supplier: SupplierCatalogOperation = { id: 'supplier-op', kind: 'save-supplier', expectedVersion: 0,
  supplier: { id: 'supplier-1', name: 'Molino', phone: '', email: '', contact: '', notes: '' } };
const catalog: SupplierCatalogOperation = { id: 'catalog-op', kind: 'save-catalog', expectedVersion: 0,
  catalog: { id: 'catalog-1', supplierId: 'supplier-1', name: 'Diciembre', currency: 'Bs.', source: 'manual', sourceName: '' } };
const imported: SupplierCatalogOperation = { id: 'items-op', kind: 'save-items', expectedVersion: 1, catalogId: 'catalog-1',
  source: { type: 'csv', name: 'proveedor.csv' }, items: [
    { id: 'item-1', catalogId: 'catalog-1', sku: '0012', name: 'Harina', description: '', unit: 'kg', brand: '', origin: '', supplierPrice: 0, salePrice: null },
  ] };
const initial = projectSupplierCatalog(emptySupplierCatalog(), [supplier, catalog, imported]);

function loadNativeModule<T>(filename: string, modules: Record<string, unknown>): T {
  const source = readFileSync(new URL(filename, import.meta.url), 'utf8');
  const exports: any = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, Error, require(name: string) { assert.ok(name in modules, name); return modules[name]; } });
  return exports as T;
}
const { createSupplierCatalogClient } = loadNativeModule<typeof import('../../apps/mobile/src/supplierCatalog/client')>(
  '../../apps/mobile/src/supplierCatalog/client.ts', { '../lib/api': { ApiError } });

// Exercise actual SQLite transactions and the production outbox across new connections.
async function fixture(t: { after(callback: () => void): void }) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'lumis-supplier-sync-'));
  const filename = path.join(directory, 'catalog.sqlite');
  const connections: DatabaseSync[] = [];
  const close = () => connections.forEach(db => { try { db.close(); } catch {} });
  t.after(() => {
    close();
    assert.equal(path.dirname(directory), os.tmpdir());
    assert.match(path.basename(directory), /^lumis-supplier-sync-/);
    rmSync(directory, { force: true, recursive: true });
  });
  async function open(): Promise<SupplierCatalogDatabase> {
    const db = new DatabaseSync(filename); connections.push(db);
    const native = {
      async execAsync(sql: string) { db.exec(sql); },
      async runAsync(sql: string, ...values: any[]) { return db.prepare(sql).run(...values); },
      async getFirstAsync(sql: string, ...values: any[]) { return db.prepare(sql).get(...values); },
      async getAllAsync(sql: string, ...values: any[]) { return db.prepare(sql).all(...values); },
      async withTransactionAsync(work: () => Promise<void>) {
        db.exec('BEGIN IMMEDIATE');
        try { await work(); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; }
      },
    };
    return loadNativeModule<typeof import('../../apps/mobile/src/supplierCatalog/store')>(
      '../../apps/mobile/src/supplierCatalog/store.ts', { 'expo-sqlite': { openDatabaseAsync: async () => native }, './model': { emptySupplierCatalog, supplierCatalogScanDraftKey } }
    ).openSupplierCatalogStore();
  }
  return { open, close };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test('catálogo local separa servidor, empresa, cuenta y rol; no duplica las barras de la URL', () => {
  assert.equal(scope, supplierCatalogScope('https://catalog.test', 1, 7, 'admin'));
  const keys = [scope, supplierCatalogScope('https://other.test', 1, 7, 'admin'), supplierCatalogScope('https://catalog.test', 2, 7, 'admin'),
    supplierCatalogScope('https://catalog.test', 1, 8, 'admin'), supplierCatalogScope('https://catalog.test', 1, 7, 'seller')];
  assert.equal(new Set(keys).size, keys.length);
});

test('confirmar una revisión guarda el outbox y elimina su borrador en una sola transacción SQLite', async t => {
  const disk = await fixture(t), store = await disk.open();
  const draftKey = supplierCatalogScanDraftKey(scope, imported.catalogId);
  await store.writeDraft(draftKey, 'review-in-progress');
  await assert.rejects(store.enqueue(scope, imported, supplierCatalogScanDraftKey(scope + '-foreign', imported.catalogId)), /sesión/);
  assert.equal(await store.readDraft(draftKey), 'review-in-progress');
  await store.enqueue(scope, imported, draftKey);
  assert.equal(await store.readDraft(draftKey), null);
  assert.equal((await store.load(scope)).operations.length, 1);
  // A local insertion failure rolls back removal rather than losing the review.
  await store.writeDraft(draftKey, 'retry-review');
  await assert.rejects(store.enqueue(scope, imported, draftKey));
  assert.equal(await store.readDraft(draftKey), 'retry-review');
  disk.close(); const reopened = await disk.open();
  assert.equal(await reopened.readDraft(draftKey), 'retry-review');
  assert.equal((await reopened.load(scope)).operations.length, 1);
});

test('guardar la primera importación confirma proveedor, lista, filas y borrador como un solo cambio local', async t => {
  const disk = await fixture(t); let store = await disk.open();
  const draftKey = supplierCatalogScanDraftKey(scope, imported.catalogId);
  await store.writeDraft(draftKey, 'review-before-supplier');
  const states: number[] = [];
  let remote = emptySupplierCatalog(); const sent: string[] = [];
  let engine = createSupplierCatalogSync({ scope, store, changed(value) { states.push(value.pendingCount); },
    fetchSnapshot: async () => remote, async apply(operation) { sent.push(operation.id); remote = projectSupplierCatalog(remote, [operation]); } });
  engine.setWritable(true); await engine.enqueueBatch([supplier, catalog, imported], draftKey);
  assert.deepEqual(clean(engine.snapshot().snapshot), initial);
  assert.deepEqual(states, [0, 3]); assert.equal(await store.readDraft(draftKey), null);
  engine.stop(); disk.close(); store = await disk.open();
  engine = createSupplierCatalogSync({ scope, store, changed() {}, fetchSnapshot: async () => remote,
    async apply(operation) { sent.push(operation.id); remote = projectSupplierCatalog(remote, [operation]); } });
  engine.setWritable(true); await engine.initialize();
  assert.deepEqual(clean(engine.snapshot().snapshot), initial);
  engine.setOnline(true); await engine.refresh();
  assert.deepEqual(sent, ['supplier-op', 'catalog-op', 'items-op']); assert.equal(engine.snapshot().pendingCount, 0);
  assert.deepEqual(clean(remote), initial); engine.stop();
});

test('SQLite revierte todo el lote si falla una inserción intermedia y conserva la revisión escaneada', async t => {
  const store = await (await fixture(t)).open();
  const draftKey = supplierCatalogScanDraftKey(scope, imported.catalogId);
  await store.writeDraft(draftKey, 'recoverable-review');
  await store.enqueue(scope, catalog);
  await assert.rejects(store.enqueueBatch(scope, [supplier, catalog, imported], draftKey));
  assert.deepEqual(clean((await store.load(scope)).operations), [catalog]);
  assert.equal(await store.readDraft(draftKey), 'recoverable-review');
  await assert.rejects(store.enqueueBatch(scope, [supplier, imported], supplierCatalogScanDraftKey(scope + '-foreign', imported.catalogId)), /sesión/);
  assert.deepEqual(clean((await store.load(scope)).operations), [catalog]);
});

test('un dato inválido, versiones desordenadas o IDs repetidos no dejan un proveedor vacío ni eliminan el borrador', async t => {
  const store = await (await fixture(t)).open();
  const draftKey = supplierCatalogScanDraftKey(scope, imported.catalogId);
  await store.writeDraft(draftKey, 'keep-review');
  const engine = createSupplierCatalogSync({ scope, store, changed() {}, fetchSnapshot: async () => emptySupplierCatalog(), apply: async () => {} });
  engine.setWritable(true);
  const invalidBatches: SupplierCatalogOperation[][] = [
    [supplier, { ...catalog, expectedVersion: 1 }, imported],
    [supplier, imported, catalog],
    [supplier, { ...catalog, id: supplier.id }, imported],
    [supplier, catalog, { ...imported, items: [{ ...imported.items[0], supplierPrice: -1 }] }],
    [supplier, catalog, { ...imported, items: [{ ...imported.items[0], catalogId: 'other-catalog' }] }],
    [supplier, catalog, { ...imported, items: [imported.items[0], { ...imported.items[0], id: 'duplicate-sku' }] }],
  ];
  for (const batch of invalidBatches) {
    await assert.rejects(engine.enqueueBatch(batch, draftKey));
    assert.equal(engine.snapshot().pendingCount, 0);
    assert.deepEqual(clean(engine.snapshot().snapshot), emptySupplierCatalog());
    assert.deepEqual((await store.load(scope)).operations, []);
    assert.equal(await store.readDraft(draftKey), 'keep-review');
  }
  await engine.enqueueBatch([supplier, catalog, imported], draftKey);
  await assert.rejects(engine.enqueueBatch([supplier]), /ya está guardado/);
  assert.equal(engine.snapshot().pendingCount, 3); engine.stop();
});

test('un fallo de almacenamiento del lote conserva el estado visible y permite reintentar la misma revisión', async t => {
  const store = await (await fixture(t)).open();
  const draftKey = supplierCatalogScanDraftKey(scope, imported.catalogId);
  await store.writeDraft(draftKey, 'retry-review');
  const enqueueBatch = store.enqueueBatch; let failing = true;
  store.enqueueBatch = async (...args) => { if (failing) throw new Error('Disk unavailable'); await enqueueBatch(...args); };
  const engine = createSupplierCatalogSync({ scope, store, changed() {}, fetchSnapshot: async () => emptySupplierCatalog(), apply: async () => {} });
  engine.setWritable(true);
  await assert.rejects(engine.enqueueBatch([supplier, catalog, imported], draftKey), /Disk unavailable/);
  assert.deepEqual(clean(engine.snapshot().snapshot), emptySupplierCatalog());
  assert.equal(await store.readDraft(draftKey), 'retry-review');
  failing = false; await engine.enqueueBatch([supplier, catalog, imported], draftKey);
  assert.deepEqual(clean(engine.snapshot().snapshot), initial); assert.equal(await store.readDraft(draftKey), null);
  engine.stop();
});

test('el lote captura sus datos al invocarse y revalida permisos al salir de la cola serial', async t => {
  for (const revoked of [false, true]) {
    const store = await (await fixture(t)).open();
    const entered = deferred<void>(), resume = deferred<void>(), enqueue = store.enqueue;
    store.enqueue = async (...args) => { entered.resolve(); await resume.promise; await enqueue(...args); };
    const engine = createSupplierCatalogSync({ scope, store, changed() {}, fetchSnapshot: async () => emptySupplierCatalog(), apply: async () => {} });
    engine.setWritable(true);
    const unrelated: SupplierCatalogOperation = { ...supplier, id: 'unrelated', supplier: { ...supplier.supplier, id: 'other-supplier' } };
    const first = engine.enqueue(unrelated); await entered.promise;
    const batch = clean([supplier, catalog, imported]), next = engine.enqueueBatch(batch);
    (batch[0] as typeof supplier).supplier.name = 'Changed while queued';
    if (revoked) engine.setWritable(false);
    resume.resolve(); await first;
    if (revoked) {
      await assert.rejects(next, /acceso/); assert.equal(engine.snapshot().pendingCount, 1);
      assert.equal(engine.snapshot().snapshot.catalogs.length, 0);
    } else {
      await next; assert.equal(engine.snapshot().pendingCount, 4);
      assert.equal(engine.snapshot().snapshot.suppliers.find(row => row.id === supplier.supplier.id)?.name, 'Molino');
    }
    engine.stop();
  }
});

test('actualizar lista confirma filas y ausentes junto al borrador escaneado, y SQLite revierte el conjunto ante un fallo', async t => {
  const disk = await fixture(t); let store = await disk.open();
  const baseline: SupplierCatalogSnapshot = { ...clean(initial),
    catalogs: initial.catalogs.map(value => ({ ...value, listRevision: 4, lastImportedAt: '2026-12-01T12:00:00.000Z' })),
    items: [...initial.items, { ...initial.items[0], id: 'absent-item', sku: '0099', supplierPrice: 22, salePrice: 30, active: true }],
  };
  const update: Extract<SupplierCatalogOperation, { kind: 'update-list' }> = {
    id: 'update-list-atomic', kind: 'update-list', catalogId: imported.catalogId, expectedVersion: baseline.catalogs[0].version,
    items: [{ ...imported.items[0], name: 'Harina actualizada', supplierPrice: 0, salePrice: 20, active: true,
      pricingRule: { mode: 'markup', percent: 50, rounding: 'cent' } }],
    inactiveItemIds: ['absent-item'], source: { type: 'pdf', name: 'precios-diciembre.pdf' },
  };
  const draftKey = supplierCatalogScanDraftKey(scope, update.catalogId);
  await store.commit(scope, baseline, 1, []); await store.writeDraft(draftKey, 'review-for-updated-list');
  let engine = createSupplierCatalogSync({ scope, store, changed() {}, apply: async () => {}, fetchSnapshot: async () => baseline });
  engine.setWritable(true); await engine.initialize(); await engine.enqueue(update, draftKey);
  assert.equal(await store.readDraft(draftKey), null); assert.equal(engine.snapshot().pendingCount, 1);
  assert.equal(engine.snapshot().snapshot.catalogs[0].listRevision, 5);
  assert.equal(engine.snapshot().snapshot.items.find(value => value.id === 'absent-item')?.active, false);
  assert.equal(engine.snapshot().snapshot.items.find(value => value.id === imported.items[0].id)?.supplierPrice, 0);
  engine.stop(); disk.close(); store = await disk.open();
  assert.deepEqual(clean((await store.load(scope)).operations), [update]); assert.equal(await store.readDraft(draftKey), null);
  engine = createSupplierCatalogSync({ scope, store, changed() {}, apply: async () => {}, fetchSnapshot: async () => baseline });
  engine.setWritable(true); await engine.initialize();
  assert.equal(engine.snapshot().snapshot.catalogs[0].listRevision, 5);
  assert.deepEqual(clean(engine.snapshot().snapshot.items.find(value => value.id === imported.items[0].id)?.pricingRule), update.items[0].pricingRule);
  assert.equal(engine.snapshot().snapshot.items.find(value => value.id === 'absent-item')?.active, false);
  await store.writeDraft(draftKey, 'review-still-required');
  // Duplicate primary key deliberately fails the insert within the draft-deletion transaction.
  await assert.rejects(store.enqueue(scope, update, draftKey));
  assert.equal(await store.readDraft(draftKey), 'review-still-required'); assert.equal((await store.load(scope)).operations.length, 1);
  engine.stop(); disk.close(); const reopened = await disk.open();
  assert.equal(await reopened.readDraft(draftKey), 'review-still-required');
  assert.deepEqual(clean((await reopened.load(scope)).operations), [update]);
});

test('importación offline persiste tras reinicio, conserva ceros y envía proveedor, lista y filas en orden', async t => {
  const disk = await fixture(t); let store = await disk.open();
  let remote = emptySupplierCatalog(); const sent: string[] = []; const receipts = new Set<string>();
  const options = () => ({ scope, store, fetchSnapshot: async () => clean(remote), async apply(operation: SupplierCatalogOperation) {
    sent.push(operation.id);
    if (!receipts.has(operation.id)) { remote = projectSupplierCatalog(remote, [operation]); receipts.add(operation.id); }
  }, changed() {} });
  let engine = createSupplierCatalogSync(options()); engine.setWritable(true);
  for (const operation of [supplier, catalog, imported]) await engine.enqueue(operation);
  assert.equal(sent.length, 0); assert.equal(engine.snapshot().pendingCount, 3);
  assert.equal(engine.snapshot().snapshot.catalogs[0].sourceName, 'proveedor.csv');
  engine.stop(); disk.close(); store = await disk.open();
  engine = createSupplierCatalogSync(options()); engine.setWritable(true); await engine.initialize();
  assert.deepEqual(clean(engine.snapshot().snapshot), initial);
  engine.setOnline(true); await engine.refresh();
  assert.deepEqual(sent, ['supplier-op', 'catalog-op', 'items-op']);
  assert.equal(engine.snapshot().pendingCount, 0);
  assert.equal((await store.load(scope)).operations.length, 0);
  assert.equal(remote.items[0].sku, '0012'); assert.equal(remote.items[0].supplierPrice, 0); assert.equal(remote.items[0].salePrice, null);
  assert.deepEqual(clean((await store.load(scope)).remote), initial);
  assert.deepEqual(clean((await store.load(scope + '-other-account')).remote), emptySupplierCatalog());
  engine.stop();
});

test('un resultado HTTP desconocido se reintenta con el mismo ID sin duplicar filas', async t => {
  const store = await (await fixture(t)).open(); let remote = emptySupplierCatalog(), sends = 0; const receipts = new Set<string>();
  const engine = createSupplierCatalogSync({ scope, store, changed() {}, fetchSnapshot: async () => remote,
    async apply(operation) {
      sends++;
      if (!receipts.has(operation.id)) { remote = projectSupplierCatalog(remote, [operation]); receipts.add(operation.id); }
      if (sends === 1) throw failure(0, 'NETWORK_ERROR');
    } });
  engine.setWritable(true); await engine.enqueue(supplier); engine.setOnline(true); await engine.refresh();
  assert.equal(engine.snapshot().pendingCount, 1); assert.match(engine.snapshot().error!, /NETWORK_ERROR/);
  assert.equal((await store.load(scope)).operations[0].id, supplier.id);
  await assert.rejects(engine.discardOperation(supplier.id), /confirmación/);
  await engine.refresh();
  assert.equal(sends, 2); assert.equal(receipts.size, 1); assert.equal(remote.suppliers.length, 1);
  assert.equal(engine.snapshot().pendingCount, 0); assert.equal(engine.snapshot().error, null); engine.stop();
});

test('fallar la lectura tras guardar conserva el outbox hasta obtener una instantánea nueva', async t => {
  const store = await (await fixture(t)).open(); let reads = 0; const ids: string[] = [];
  const engine = createSupplierCatalogSync({ scope, store, changed() {},
    async apply(operation) { ids.push(operation.id); },
    async fetchSnapshot() { if (++reads === 1) throw failure(0, 'NETWORK_ERROR'); return initial; } });
  engine.setWritable(true); await engine.enqueue(imported); engine.setOnline(true); await engine.refresh();
  assert.equal((await store.load(scope)).operations.length, 1);
  await engine.refresh(); assert.deepEqual(ids, [imported.id, imported.id]);
  assert.equal(engine.snapshot().pendingCount, 0); engine.stop();
});

test('licencia de consulta conserva la cola y descarga; renovar reanuda las escrituras', async t => {
  const store = await (await fixture(t)).open(); await store.commit(scope, initial, 1, []);
  let expired = true, sends = 0, reads = 0, restricted = 0;
  const edit: SupplierCatalogOperation = { ...supplier, id: 'supplier-edit', expectedVersion: 1, supplier: { ...supplier.supplier, name: 'Molino nuevo' } };
  const engine = createSupplierCatalogSync({ scope, store, changed() {}, accessChanged() { restricted++; },
    async apply() { sends++; if (expired) throw failure(403, 'LICENSE_EXPIRED'); },
    async fetchSnapshot() { reads++; return projectSupplierCatalog(initial, expired ? [] : [edit]); } });
  engine.setWritable(true); await engine.enqueue(edit); engine.setOnline(true); await engine.refresh();
  assert.equal(restricted, 1); assert.equal(sends, 1); assert.equal(engine.snapshot().pendingCount, 1);
  await engine.refresh(); assert.equal(sends, 1); assert.ok(reads > 1);
  await assert.rejects(engine.enqueue({ ...edit, id: 'blocked-license' }), /acceso/);
  expired = false; engine.setWritable(true); await engine.refresh();
  assert.equal(engine.snapshot().pendingCount, 0); assert.equal(sends, 2); engine.stop();
});

test('confirmación parcial conserva solo el conflicto y descarta sus cambios dependientes con aprobación explícita', async t => {
  const store = await (await fixture(t)).open();
  const unrelated: SupplierCatalogOperation = { ...supplier, id: 'independent', supplier: { ...supplier.supplier, id: 'supplier-2', name: 'Otro' } };
  let remote = emptySupplierCatalog();
  const engine = createSupplierCatalogSync({ scope, store, changed() {}, fetchSnapshot: async () => remote,
    async apply(operation) { if (operation.id === catalog.id) throw failure(409, 'CATALOG_CONFLICT'); remote = projectSupplierCatalog(remote, [operation]); } });
  engine.setWritable(true);
  for (const operation of [supplier, catalog, imported, unrelated]) await engine.enqueue(operation);
  engine.setOnline(true); await engine.refresh();
  assert.deepEqual((await store.load(scope)).operations.map(row => row.id), [catalog.id, imported.id, unrelated.id]);
  assert.equal(engine.snapshot().blockedOperationId, catalog.id);
  await assert.rejects(engine.enqueue({ ...unrelated, id: 'edit-during-conflict' }), /acceso/);
  engine.setOnline(false); await engine.discardOperation(catalog.id);
  assert.deepEqual((await store.load(scope)).operations.map(row => row.id), [unrelated.id]);
  assert.equal(engine.snapshot().snapshot.catalogs.length, 0);
  assert.equal(engine.snapshot().snapshot.suppliers.length, 2);
  engine.setOnline(true); await engine.refresh(); assert.equal(engine.snapshot().pendingCount, 0); engine.stop();
});

test('el conflicto permanece revisable aunque falle la descarga posterior', async t => {
  const store = await (await fixture(t)).open();
  const engine = createSupplierCatalogSync({ scope, store, changed() {},
    async apply() { throw failure(409, 'CATALOG_CONFLICT'); }, async fetchSnapshot() { throw failure(0, 'NETWORK_ERROR'); } });
  engine.setWritable(true); await engine.enqueue(supplier); await engine.enqueue(catalog); await engine.enqueue(imported);
  engine.setOnline(true); await engine.refresh();
  assert.equal(engine.snapshot().blockedOperationId, supplier.id);
  engine.setOnline(false); await engine.discardOperation(supplier.id);
  assert.equal((await store.load(scope)).operations.length, 0); engine.stop();
});

test('descartar una modificación existente conserva catálogos independientes y datos confirmados', () => {
  const edit: SupplierCatalogOperation = { ...supplier, id: 'edit', expectedVersion: 1 };
  const later: SupplierCatalogOperation = { ...supplier, id: 'edit-later', expectedVersion: 2 };
  assert.deepEqual(discardSupplierCatalogOperations([edit, catalog, imported, later], edit.id), [edit.id, later.id]);
  assert.deepEqual(discardSupplierCatalogOperations([supplier, catalog, imported], supplier.id), [supplier.id, catalog.id, imported.id]);
});

test('revocar cuenta o rol oculta memoria y conserva el disco de la identidad original', async t => {
  const store = await (await fixture(t)).open();
  for (const rejected of [failure(401, 'AUTH_REQUIRED'), failure(403, 'CATALOG_ACCESS_DENIED'), failure(403, 'CATALOG_ACCESS_CHANGED')]) {
    const key = scope + rejected.code; await store.commit(key, initial, 1, []);
    const states: ReturnType<ReturnType<typeof createSupplierCatalogSync>['snapshot']>[] = [];
    let sends = 0, restrictions = 0;
    const engine = createSupplierCatalogSync({ scope: key, store, changed(value) { states.push(value); }, accessChanged() { restrictions++; },
      async apply() { sends++; throw rejected; }, fetchSnapshot: async () => initial });
    engine.setWritable(true); await engine.enqueue(imported); engine.setOnline(true); await engine.refresh();
    assert.equal(restrictions, 1); assert.equal(states.at(-1)?.ready, false);
    assert.deepEqual(clean(engine.snapshot().snapshot), emptySupplierCatalog());
    assert.equal((await store.load(key)).remote.items[0].supplierPrice, 0);
    assert.equal((await store.load(key)).operations.length, 1);
    engine.setOnline(false); engine.setOnline(true); await engine.refresh(); assert.equal(sends, 1);
  }
});

test('cambiar de cuenta durante una petición ignora respuestas tardías sin confirmar su cola', async t => {
  const store = await (await fixture(t)).open(); const pending = deferred<SupplierCatalogSnapshot>(); const started = deferred<void>(); let events = 0;
  const engine = createSupplierCatalogSync({ scope, store, changed() { events++; }, apply: async () => {},
    async fetchSnapshot() { started.resolve(); return pending.promise; } });
  engine.setWritable(true); await engine.enqueue(supplier); engine.setOnline(true);
  const work = engine.refresh(); await started.promise; engine.stop(); const previous = events;
  pending.resolve(initial); await work;
  assert.equal(events, previous); assert.equal((await store.load(scope)).operations.length, 1);
  assert.deepEqual(clean((await store.load(scope)).remote), emptySupplierCatalog());
});

test('el cliente transmite operaciones exactas, exige identidad vigente y nunca conserva costos en consulta', async () => {
  const calls: { route: string; options: Parameters<ModuleTransport>[1] }[] = [];
  const leakySnapshot: SupplierCatalogSnapshot = { ...clean(initial), items: initial.items.map(value => ({ ...value, supplierPrice: 15,
    pricingRule: { mode: 'markup', percent: 55, rounding: 'cent' }, active: false })) };
  const transport: ModuleTransport = async <T>(route: string, options: Parameters<ModuleTransport>[1]) => {
    calls.push({ route, options }); return { data: (route.endsWith('/sync') ? { ok: true } : { snapshot: leakySnapshot, businessId: 1, role: 'seller' }) as T };
  };
  const client = createSupplierCatalogClient(transport, 'token', 1, 'seller');
  const result = await client.fetchSnapshot(); assert.equal('supplierPrice' in result.items[0], false);
  assert.equal('pricingRule' in result.items[0], false); assert.equal(result.items[0].active, false);
  assert.equal(leakySnapshot.items[0].supplierPrice, 15); assert.ok(leakySnapshot.items[0].pricingRule);
  assert.equal(result.items[0].salePrice, null); await client.apply(imported);
  assert.deepEqual(calls.map(row => row.route), ['/api/catalog/snapshot', '/api/catalog/sync']);
  assert.equal(calls[1].options.body, imported); assert.equal(calls[1].options.timeoutMs, 45000);
  assert.ok(calls.every(row => row.options.token === 'token'));
  await assert.rejects(createSupplierCatalogClient(transport, 'token', 2, 'seller').fetchSnapshot(), (error: ApiError) => error.code === 'CATALOG_ACCESS_CHANGED');
  await assert.rejects(createSupplierCatalogClient(transport, 'token', 1, 'admin').fetchSnapshot(), (error: ApiError) => error.code === 'CATALOG_ACCESS_CHANGED');
  await assert.rejects(createSupplierCatalogClient(async <T>() => ({ data: { ok: false } as T }), 'token', 1, 'admin').apply(imported),
    (error: ApiError) => error.status === 502);
});
