import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createCatalogSync, emptyCatalog, type CatalogStore } from '../../apps/recepcion/src/lib/catalogSync';
import { catalogPhotoKey } from '../../apps/recepcion/src/lib/catalogTypes';
import { isReceptionSheet, type ReceptionSheet } from '../../apps/recepcion/src/lib/catalogSheet';
import type { CatalogOperation, CatalogSnapshot } from '../../apps/recepcion/src/lib/catalogTypes';
import type { ModuleTransport } from '../../apps/mobile/src/receptionModule/client';

class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}
const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const problem = (status: number, code: string) => new ApiError(status, code, code);
const scope = JSON.stringify(['lumis-reception', 'https://api.example', 9, 17, 55, 'admin']);
const product = { id: 'product-1', name: 'Café', subtitle: '', description: 'Descripción técnica', categoryId: 'category-1',
  unit: 'kg', finishes: [], sizes: [], tones: [], measurements: [{ name: 'Temperatura', value: -5, unit: '°C' }],
  artDone: false, photoVersion: 'photo-1', salePrice: 95, createdOn: '2026-12-07' };
const supplier = { id: 'supplier-1', name: 'Proveedor', phone: '', nit: '', address: '', contact: '' };
const original: CatalogSnapshot = {
  categories: [{ id: 'category-1', name: 'Alimentos' }], suppliers: [supplier], products: [product],
  lots: [{ id: 'lot-1', productId: product.id, supplierId: supplier.id, receivedOn: '2026-12-01', quantity: 10, unitCost: 30, unit: 'kg' }],
  units: ['kg'], costings: [],
};
const operation: CatalogOperation = { id: 'queued-lot-1', kind: 'add-lot',
  lot: { id: 'lot-2', productId: product.id, supplierId: supplier.id, receivedOn: '2026-12-07', quantity: 5, unitCost: 40, unit: 'kg' } };
const extracted: ReceptionSheet = { name: 'Ficha', subtitle: null, description: null, category: null,
  finishes: [], sizes: [], tones: [], unitCost: null, salePrice: 0, quantity: null, supplier: null };

// The real client is compiled with only its native-heavy API import replaced.
// Runtime contracts, routes, projection and cancellation are the production code.
function loadClient() {
  const source = readFileSync(new URL('../../apps/mobile/src/receptionModule/catalogClient.ts', import.meta.url), 'utf8');
  const exports: any = {};
  const modules: Record<string, unknown> = {
    '../lib/api': { ApiError }, '../../../recepcion/src/lib/catalogSheet': { isReceptionSheet },
  };
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, Error, require(name: string) { assert.ok(name in modules, name); return modules[name]; } });
  return exports as typeof import('../../apps/mobile/src/receptionModule/catalogClient');
}
const { createReceptionCatalogClient, moduleAccessRevoked } = loadClient();

// Exercise the production Reception store using real persisted SQLite bytes and
// transactions through Expo's async surface. A new module/connection simulates restart.
async function sqliteFixture(t: { after(callback: () => void): void }) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'lumis-reception-module-'));
  const filename = path.join(directory, 'reception.sqlite');
  const connections: DatabaseSync[] = [];
  const close = () => connections.forEach(db => { try { db.close(); } catch {} });
  t.after(() => {
    close();
    assert.equal(path.dirname(directory), os.tmpdir());
    assert.match(path.basename(directory), /^lumis-reception-module-/);
    rmSync(directory, { force: true, recursive: true });
  });
  async function open(): Promise<CatalogStore> {
    const db = new DatabaseSync(filename); connections.push(db);
    const native = {
      async execAsync(sql: string) { db.exec(sql); },
      async runAsync(sql: string, ...parameters: any[]) { return db.prepare(sql).run(...parameters); },
      async getFirstAsync(sql: string, ...parameters: any[]) { return db.prepare(sql).get(...parameters); },
      async getAllAsync(sql: string, ...parameters: any[]) { return db.prepare(sql).all(...parameters); },
      async withTransactionAsync(work: () => Promise<void>) {
        db.exec('BEGIN IMMEDIATE');
        try { await work(); db.exec('COMMIT'); }
        catch (error) { db.exec('ROLLBACK'); throw error; }
      },
    };
    const source = readFileSync(new URL('../../apps/recepcion/src/lib/catalogStore.ts', import.meta.url), 'utf8');
    const exports: any = {};
    const modules: Record<string, unknown> = { 'expo-sqlite': { openDatabaseAsync: async () => native }, './catalogSync': { emptyCatalog }, './catalogTypes': { catalogPhotoKey } };
    runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
      { exports, Error, require(name: string) { assert.ok(name in modules, name); return modules[name]; } });
    return exports.openCatalogStore();
  }
  return { open, close };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test('el cliente usa rutas integradas, conserva token/operación y transmite la cancelación del escaneo', async () => {
  const requests: { path: string; options: Parameters<ModuleTransport>[1] }[] = [];
  const transport: ModuleTransport = async <T>(route: string, options: Parameters<ModuleTransport>[1]) => {
    requests.push({ path: route, options });
    const data = route.endsWith('/scan') ? { sheet: extracted } : route.endsWith('/photo') ? { base64: 'private-photo', version: 'photo-1' }
      : options.method === 'POST' ? { ok: true } : { ...original, role: 'admin' };
    return { data: data as T };
  };
  const client = createReceptionCatalogClient(transport, 'lumis-token', 'admin');
  await client.fetchCatalog(); await client.apply(operation); await client.fetchPhoto('product/one?x=1');
  const controller = new AbortController();
  assert.deepEqual(clean(await client.readSheet('image', 'scan-1', controller.signal)), extracted);
  assert.deepEqual(requests.map(request => request.path), [
    '/api/modules/recepcion/catalog', '/api/modules/recepcion/catalog/sync',
    '/api/modules/recepcion/catalog/products/product%2Fone%3Fx%3D1/photo', '/api/modules/recepcion/scan',
  ]);
  assert.ok(requests.every(request => request.options.token === 'lumis-token'));
  assert.equal(requests[1].options.body, operation, 'Reintenta el mismo ID de operación, sin otra cola comercial.');
  assert.equal(requests[3].options.signal, controller.signal);
  assert.equal(requests[3].options.timeoutMs, 75000);
  assert.deepEqual(clean(requests[3].options.body), { base64: 'image', scanId: 'scan-1' });
});

test('consulta y diseño eliminan datos financieros; un cambio de rol revoca el catálogo anterior', async () => {
  for (const role of ['viewer', 'designer'] as const) {
    const client = createReceptionCatalogClient(async <T>() => ({ data: { ...original, role } as T }), 'token', role);
    const technical = await client.fetchCatalog();
    assert.deepEqual(clean(technical.suppliers), []); assert.deepEqual(clean(technical.lots), []); assert.deepEqual(clean(technical.costings), []);
    assert.equal('salePrice' in technical.products[0], false);
    assert.equal('createdOn' in technical.products[0], false);
    assert.deepEqual(clean(technical.products[0].measurements), product.measurements);
    assert.equal(technical.products[0].name, product.name);
  }
  const stale = createReceptionCatalogClient(async <T>() => ({ data: { ...original, role: 'viewer' } as T }), 'token', 'admin');
  await assert.rejects(stale.fetchCatalog(), (failure: any) => failure.code === 'RECEPTION_ROLE_CHANGED' && moduleAccessRevoked(failure));
});

test('el cliente rechaza confirmaciones, fotos y fichas incompletas sin asumir que se guardaron', async () => {
  const client = createReceptionCatalogClient(async <T>() => ({ data: { ok: false, base64: null, sheet: { name: 'incompleta' } } as T }), 'token', 'admin');
  for (const request of [() => client.fetchCatalog(), () => client.apply(operation), () => client.fetchPhoto('product-1'),
    () => client.readSheet('image', 'scan-1', new AbortController().signal)]) {
    await assert.rejects(request(), (failure: any) => failure.status === 502 && failure.code === 'INVALID_RESPONSE' && !moduleAccessRevoked(failure));
  }
});

test('las restricciones de licencia no equivalen a una identidad revocada', () => {
  for (const code of ['LICENSE_EXPIRED', 'LICENSE_SUSPENDED', 'PLAN_LIMIT_REACHED', 'USER_LIMIT_REACHED', 'PLAN_FEATURE_REQUIRED'])
    assert.equal(moduleAccessRevoked(problem(403, code)), false);
  for (const code of ['RECEPTION_ACCESS_DENIED', 'RECEPTION_ACTION_DENIED', 'RECEPTION_ROLE_CHANGED'])
    assert.equal(moduleAccessRevoked(problem(403, code)), true);
  assert.equal(moduleAccessRevoked(problem(401, 'AUTH_REQUIRED')), true);
  assert.equal(moduleAccessRevoked(problem(0, 'NETWORK_ERROR')), false);
  assert.equal(moduleAccessRevoked(null), false);
});

test('licencia vencida conserva SQLite, permite catálogo/fotos y reanuda la cola una sola vez al renovar', async t => {
  const fixture = await sqliteFixture(t);
  let store = await fixture.open();
  await store.commit(scope, original, 1, []);
  let expired = true, sends = 0, reads = 0, photos = 0, restrictions = 0;
  const receipts = new Set<string>();
  let remote = clean(original);
  const options = () => ({
    scope, store, shouldRevokeAccess: moduleAccessRevoked,
    accessChanged: () => { restrictions++; },
    async apply(outgoing: CatalogOperation) {
      sends++;
      if (expired) throw problem(403, 'LICENSE_EXPIRED');
      if (!receipts.has(outgoing.id)) { receipts.add(outgoing.id); remote.lots.push(operation.lot); }
    },
    async fetchCatalog() { reads++; return remote; },
    async fetchPhoto() { photos++; return { base64: 'downloaded-photo', version: product.photoVersion }; },
  });
  let engine = createCatalogSync(options());
  await engine.enqueue(operation);
  engine.setOnline(true); await engine.refresh();
  assert.equal(engine.snapshot().ready, true); assert.equal(engine.snapshot().pendingCount, 1);
  assert.equal(engine.snapshot().catalog.products[0].salePrice, 95);
  assert.equal(restrictions, 1); assert.equal(sends, 1);
  assert.equal((await store.load(scope)).operations[0].id, operation.id);
  await engine.refresh();
  assert.ok(reads > 0); assert.equal(sends, 1, 'El modo consulta no vuelve a enviar escrituras.');
  assert.equal(await engine.loadPhoto(product.id, product.photoVersion), 'downloaded-photo');
  assert.equal(photos, 1);
  engine.stop(); fixture.close();

  store = await fixture.open();
  engine = createCatalogSync(options()); engine.setWritable(false);
  await engine.initialize(); engine.setOnline(true); await engine.refresh();
  assert.equal(engine.snapshot().pendingCount, 1);
  assert.equal(sends, 1);
  assert.equal(await engine.loadPhoto(product.id, product.photoVersion), 'downloaded-photo');
  assert.equal(photos, 1, 'La foto persiste tras reabrir SQLite.');
  expired = false; engine.setWritable(true); await engine.refresh();
  assert.equal(engine.snapshot().pendingCount, 0);
  assert.equal((await store.load(scope)).operations.length, 0);
  assert.equal(receipts.size, 1); assert.equal(remote.lots.filter(lot => lot.id === operation.lot.id).length, 1);
  await engine.refresh(); assert.equal(sends, 2);
  engine.stop();
});

test('una restricción tras confirmar parte del lote conserva solo las operaciones todavía pendientes', async t => {
  const fixture = await sqliteFixture(t), store = await fixture.open();
  await store.commit(scope, original, 1, []);
  const first: CatalogOperation = { id: 'unit-1', kind: 'save-unit', name: 'Paquete' };
  const second: CatalogOperation = { id: 'unit-2', kind: 'save-unit', name: 'Bolsa' };
  let sends = 0;
  const engine = createCatalogSync({ scope, store, shouldRevokeAccess: moduleAccessRevoked,
    async apply(outgoing) { sends++; if (outgoing.id === second.id) throw problem(403, 'USER_LIMIT_REACHED'); },
    fetchCatalog: async () => ({ ...original, units: ['kg', 'Paquete'] }), fetchPhoto: async () => ({ base64: '', version: '' }) });
  await engine.enqueue(first); await engine.enqueue(second); engine.setOnline(true); await engine.refresh();
  assert.equal(sends, 2); assert.equal(engine.snapshot().ready, true); assert.equal(engine.snapshot().pendingCount, 1);
  assert.deepEqual(clean((await store.load(scope)).operations), [second]);
  await engine.refresh(); assert.equal(sends, 2);
  engine.stop();
});

test('la portada y la galería quedan disponibles offline antes y después de sincronizar', async t => {
  const fixture = await sqliteFixture(t);
  let store = await fixture.open();
  await store.commit(scope, original, 1, []);
  const outgoing: CatalogOperation = {
    id: 'gallery-version', kind: 'save-product',
    product: { ...product, salePrice: 95 }, photo: 'cover-jpeg', additionalPhotos: ['extra-jpeg'],
  };
  const remote = { ...original, products: [{ ...product, photoVersion: outgoing.id, photoCount: 2 }] };
  const adapter = () => ({
    scope, store, apply: async () => {}, fetchCatalog: async () => remote,
    fetchPhoto: async () => { assert.fail('Las fotos deben recuperarse desde SQLite.'); },
  });
  let engine = createCatalogSync(adapter());
  await engine.enqueue(outgoing);
  assert.equal(engine.snapshot().catalog.products[0].photoCount, 2);
  assert.equal(await engine.loadPhoto(product.id, outgoing.id), 'cover-jpeg');
  assert.equal(await engine.loadPhoto(product.id, outgoing.id, 1), 'extra-jpeg');
  engine.setOnline(true);
  await engine.refresh();
  assert.equal(engine.snapshot().pendingCount, 0);
  engine.stop();
  fixture.close();
  store = await fixture.open();
  engine = createCatalogSync(adapter());
  assert.equal(await engine.loadPhoto(product.id, outgoing.id), 'cover-jpeg');
  assert.equal(await engine.loadPhoto(product.id, outgoing.id, 1), 'extra-jpeg');
  assert.equal(await engine.loadPhoto(product.id, outgoing.id, 2), null);
  engine.stop();
});

test('revocar identidad o permiso oculta precios y detiene peticiones conservando el disco de esa cuenta', async t => {
  const fixture = await sqliteFixture(t), store = await fixture.open();
  for (const failure of [problem(401, 'AUTH_REQUIRED'), problem(403, 'RECEPTION_ACCESS_DENIED'), problem(403, 'RECEPTION_ACTION_DENIED'), problem(403, 'RECEPTION_ROLE_CHANGED')]) {
    const identity = scope + failure.code;
    await store.commit(identity, original, 1, []);
    let attempts = 0, revoked = 0;
    const engine = createCatalogSync({ scope: identity, store, shouldRevokeAccess: moduleAccessRevoked,
      async apply() { attempts++; throw failure; }, fetchCatalog: async () => original,
      fetchPhoto: async () => { throw new Error('No debe leer imágenes tras revocar.'); }, accessChanged: () => { revoked++; } });
    await engine.enqueue(operation); engine.setOnline(true); await engine.refresh();
    assert.equal(engine.snapshot().ready, false); assert.equal(revoked, 1);
    assert.deepEqual(clean(engine.snapshot().catalog), emptyCatalog());
    const persisted = await store.load(identity);
    assert.equal(persisted.remote.products[0].salePrice, 95); assert.equal(persisted.operations[0].id, operation.id);
    assert.equal(await engine.loadPhoto(product.id, product.photoVersion), null);
    engine.setWritable(true); engine.setOnline(false); engine.setOnline(true); await engine.refresh();
    assert.equal(attempts, 1, 'La sesión rechazada no reintenta hasta abrir una identidad validada.');
  }
});

test('Recepción independiente mantiene su comportamiento previo ante cualquier 403', async t => {
  const fixture = await sqliteFixture(t), store = await fixture.open();
  await store.commit(scope, original, 1, []);
  let revocations = 0;
  const engine = createCatalogSync({ scope, store, async apply() { throw problem(403, 'LICENSE_EXPIRED'); },
    fetchCatalog: async () => original, fetchPhoto: async () => ({ base64: '', version: '' }), accessChanged: () => { revocations++; } });
  await engine.enqueue(operation); engine.setOnline(true); await engine.refresh();
  assert.equal(engine.snapshot().ready, false); assert.equal(revocations, 1);
  assert.deepEqual(clean(engine.snapshot().catalog), emptyCatalog());
  assert.equal((await store.load(scope)).operations[0].id, operation.id);
});

test('cerrar o revocar mientras se descarga descarta respuestas y no escribe la foto ni el catálogo de otra sesión', async t => {
  const fixture = await sqliteFixture(t), store = await fixture.open();
  await store.commit(scope, original, 1, []);
  const response = deferred<CatalogSnapshot>(), reading = deferred<void>();
  const engine = createCatalogSync({ scope, store, apply: async () => {},
    fetchCatalog: async () => { reading.resolve(); return response.promise; }, fetchPhoto: async () => ({ base64: '', version: '' }) });
  await engine.initialize(); engine.setOnline(true); const pending = engine.refresh(); await reading.promise;
  engine.stop(); response.resolve(emptyCatalog()); await pending;
  assert.equal((await store.load(scope)).remote.products[0].id, product.id);

  const photoResponse = deferred<{ base64: string; version: string }>(), photoReading = deferred<void>();
  const revoked = createCatalogSync({ scope, store, shouldRevokeAccess: moduleAccessRevoked,
    apply: async () => { throw problem(403, 'RECEPTION_ACCESS_DENIED'); }, fetchCatalog: async () => original,
    fetchPhoto: async () => { photoReading.resolve(); return photoResponse.promise; } });
  await revoked.initialize(); revoked.setOnline(true); await revoked.refresh();
  const photo = revoked.loadPhoto(product.id, product.photoVersion); await photoReading.promise;
  await revoked.enqueue(operation); await revoked.refresh();
  photoResponse.resolve({ base64: 'late-private-photo', version: product.photoVersion });
  assert.equal(await photo, null);
  assert.equal(await store.getPhoto(scope, product.id, product.photoVersion), null);
});
