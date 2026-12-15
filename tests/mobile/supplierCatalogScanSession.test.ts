import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createCatalogScanSession, type CatalogScanSessionState } from '../../apps/mobile/src/supplierCatalog/scan/session';
import { CATALOG_SCAN_MAX_PAGES, emptyCatalogScanDraft, type CatalogScanPage } from '../../apps/mobile/src/supplierCatalog/scan/types';
import type { SupplierCatalogScanResult, SupplierCatalogScannedItem } from '../../apps/api/src/contracts/supplierCatalogScan';
import type { ModuleTransport } from '../../apps/mobile/src/receptionModule/client';

type Scan = SupplierCatalogScanResult['scan'];
class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const key = 'company-1/admin-7/catalog-1';
const page = (id: string, number = 1): CatalogScanPage => ({ id, uri: `file:///catalog/${id}.jpg`, name: 'lista.pdf', sourceType: 'pdf', pageNumber: number,
  width: 800, height: 1100, status: 'queued', error: null, warnings: [], fingerprint: `input-${id}` });
const item = (name = 'Artículo'): SupplierCatalogScannedItem => ({ name, sku: '0001', description: '', unit: '', brand: '', origin: '', supplierPrice: 0, salePrice: null });
const scan = (id: string, count = 1): Scan => ({ id, items: Array.from({ length: count }, (_, index) => ({ ...item(`${id} - ${index + 1}`), sku: '' })), warnings: [] });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function memoryStore() {
  const values = new Map<string, string>(), writes: string[] = [];
  let fail = 0;
  return {
    values, writes, failNext(count = 1) { fail = count; },
    async readDraft(id: string) { return values.get(id) ?? null; },
    async writeDraft(id: string, value: string) { if (fail > 0) { fail--; throw new Error('Disco sin espacio.'); } values.set(id, value); writes.push(value); },
    async deleteDraft(id: string) { values.delete(id); },
    saved() { return JSON.parse(values.get(key) ?? 'null'); },
  };
}
function fixture(store = memoryStore()) {
  let nextId = 0;
  const changes: CatalogScanSessionState[] = [];
  const make = (options: Partial<Pick<Parameters<typeof createCatalogScanSession>[0], 'read' | 'afterRead' | 'accessChanged'>> = {}) => createCatalogScanSession({
    key, store, id: () => `item-id-${++nextId}`, changed: state => changes.push(copy(state)), read: async value => scan(value.id), ...options,
  });
  return { store, changes, make };
}
const exports: any = {};
runInNewContext(ts.transpileModule(readFileSync(new URL('../../apps/mobile/src/supplierCatalog/scan/client.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports, Error, require(name: string) { assert.equal(name, '../../lib/api'); return { ApiError }; } });
const createCatalogPageReader = exports.createCatalogPageReader as typeof import('../../apps/mobile/src/supplierCatalog/scan/client')['createCatalogPageReader'];

test('las páginas se persisten antes de leer, se leen en orden y se restauran artículos con IDs estables', async () => {
  const disk = fixture(), order: string[] = [];
  const engine = disk.make({ read: async value => {
    assert.equal(disk.store.saved().pages.find((saved: CatalogScanPage) => saved.id === value.id).status, 'reading');
    order.push(value.id); return scan(value.id);
  } });
  await engine.addPages([page('p1'), page('p2', 2)]); await engine.readPages();
  assert.deepEqual(order, ['p1', 'p2']);
  assert.deepEqual(engine.snapshot().draft.rows.map(row => row.pageId), ['p1', 'p2']);
  const original = copy(engine.snapshot().draft), first = original.rows[0];
  assert.equal(first.values.supplierPrice, '0'); assert.equal(first.values.salePrice, ''); assert.equal(first.values.brand, '');
  engine.stop(); const restored = disk.make(); await restored.initialize();
  assert.deepEqual(restored.snapshot().draft, original);
  assert.equal(restored.snapshot().draft.rows[0].id, first.id);
  assert.equal(restored.snapshot().ready, true);
});

test('editar y excluir se guardan en el mismo borrador y no se pierden al reiniciar', async () => {
  const disk = fixture(), engine = disk.make(); await engine.addPages([page('p1')]); await engine.readPages();
  const id = engine.snapshot().draft.rows[0].id;
  await engine.edit(id, { name: 'Nombre corregido', sku: '00055', supplierPrice: '', salePrice: '0', brand: 'Marca', origin: 'Bolivia' }); await engine.toggle(id);
  engine.stop(); const restored = disk.make(); await restored.initialize();
  const row = restored.snapshot().draft.rows[0];
  assert.equal(row.id, id); assert.equal(row.values.name, 'Nombre corregido'); assert.equal(row.values.sku, '00055');
  assert.equal(row.values.supplierPrice, ''); assert.equal(row.values.salePrice, '0'); assert.equal(row.values.origin, 'Bolivia'); assert.equal(row.included, false);
});

test('la preparación de un PDF se reanuda desde su siguiente hoja sin duplicar las ya preparadas', async () => {
  const disk = fixture(), engine = disk.make();
  await engine.prepare({ document: { id: 'pdf-1', uri: 'file:///proveedor.pdf', name: 'proveedor.pdf', fingerprint: 'same-pdf' }, total: null, nextPage: 1 });
  await engine.pdfTotal(3); await engine.prepared(page('p1', 1)); engine.stop();
  const restored = disk.make(); await restored.initialize();
  assert.equal(restored.snapshot().draft.preparation?.nextPage, 2); assert.equal(restored.snapshot().draft.preparation?.document.id, 'pdf-1');
  assert.equal(restored.snapshot().draft.pages[0].id, 'p1');
  await assert.rejects(restored.prepared(page('wrong', 3)), /preparación/);
  await restored.prepared(page('p2', 2)); await restored.prepared(page('p3', 3));
  assert.equal(restored.snapshot().draft.preparation, null);
  assert.deepEqual(restored.snapshot().draft.pages.map(value => value.id), ['p1', 'p2', 'p3']);
});

test('un PDF grande se prepara en bloques, omite vacíos sin IA y conserva su cursor al reiniciar', async () => {
  const disk = fixture(), calls: string[] = [];
  const engine = disk.make({ read: async value => { calls.push(value.id); return scan(value.id); } });
  await engine.prepare({ document: { id: 'large', uri: 'file:///large.pdf', name: 'Grande.pdf' }, total: null, nextPage: 1 });
  await engine.pdfTotal(12294);
  for (let number = 1; number <= 10; number++) await engine.prepared(page('useful-' + number, number));
  assert.equal(engine.snapshot().draft.preparation?.paused, true);
  assert.equal(calls.length, 0);
  await engine.readPages();
  assert.equal(calls.length, 10);
  await engine.resumePdf();
  assert.equal(engine.snapshot().draft.preparation?.nextPage, 11);
  await engine.skipped(11, 110);
  assert.equal(engine.snapshot().draft.skippedPages, 100);
  assert.equal(calls.length, 10, 'Las páginas sin contenido nunca se mandan al lector de IA.');
  await engine.pausePdf();
  engine.stop();
  const restored = disk.make(); await restored.initialize();
  assert.equal(restored.snapshot().draft.preparation?.nextPage, 111);
  assert.equal(restored.snapshot().draft.preparation?.paused, true);
  assert.equal(restored.snapshot().draft.rows.length, 10);
  await assert.rejects(restored.skipped(110, 115), /preparación/);
  await assert.rejects(restored.skipped(111, 211), /preparación/);
  await restored.resumePdf();
  await restored.prepared(page('last', 111));
  assert.equal(restored.snapshot().draft.preparation?.nextPage, 112);
  await restored.pausePdf();
  await restored.readPages();
  await restored.finishPdf();
  assert.equal(restored.snapshot().draft.preparation, null);
  assert.equal(restored.snapshot().draft.rows.length, 11);
});

test('un ACK perdido conserva el ID de la página al reabrir y recuperar el resultado confirmado', async () => {
  const disk = fixture(), receipts = new Map<string, Scan>(), calls: string[] = [];
  const read = async (value: CatalogScanPage) => {
    calls.push(value.id);
    if (!receipts.has(value.id)) { receipts.set(value.id, scan(value.id)); throw new ApiError(0, 'La respuesta no llegó.', 'NETWORK_ERROR'); }
    return receipts.get(value.id)!;
  };
  let engine = disk.make({ read }); await engine.addPages([page('p1'), page('p2', 2)]); await engine.readPages();
  assert.equal(engine.snapshot().draft.pages[0].status, 'error'); assert.equal(engine.snapshot().draft.pages[1].status, 'queued');
  assert.equal(engine.snapshot().draft.rows.length, 0); engine.stop();
  engine = disk.make({ read }); await engine.initialize(); await engine.readPages('p1');
  assert.deepEqual(calls, ['p1', 'p1']); assert.equal(receipts.size, 1);
  assert.equal(engine.snapshot().draft.pages[0].status, 'ready'); assert.equal(engine.snapshot().draft.rows.length, 1);
  const rowId = engine.snapshot().draft.rows[0].id;
  await engine.readPages('p1'); assert.equal(calls.length, 2); assert.equal(engine.snapshot().draft.rows[0].id, rowId);
});

test('cancelar aborta la petición y una respuesta tardía no publica filas ni éxito', async () => {
  const disk = fixture(), pending = deferred<Scan>(), started = deferred<AbortSignal>(); let completed = 0;
  const engine = disk.make({ read: async (_value, signal) => { started.resolve(signal); return pending.promise; }, afterRead: () => { completed++; } });
  await engine.addPages([page('p1')]); const request = engine.readPages(), signal = await started.promise;
  await engine.cancel(); const notifications = disk.changes.length;
  assert.equal(signal.aborted, true); assert.equal(engine.snapshot().reading, false);
  pending.resolve(scan('p1')); await request;
  assert.equal(disk.changes.length, notifications); assert.equal(completed, 0); assert.equal(engine.snapshot().draft.rows.length, 0);
  assert.equal(disk.store.saved().pages[0].status, 'error');
});

test('cambiar de sesión detiene publicaciones y restaura una lectura interrumpida con la misma página', async () => {
  const disk = fixture(), pending = deferred<Scan>(), started = deferred<AbortSignal>();
  const engine = disk.make({ read: async (_value, signal) => { started.resolve(signal); return pending.promise; } });
  await engine.addPages([page('p1')]); const request = engine.readPages(), signal = await started.promise;
  const before = disk.changes.length; engine.stop(); pending.resolve(scan('p1')); await request;
  assert.equal(signal.aborted, true); assert.equal(disk.changes.length, before);
  const restored = disk.make(); await restored.initialize();
  assert.equal(restored.snapshot().draft.pages[0].id, 'p1'); assert.equal(restored.snapshot().draft.pages[0].status, 'error');
  assert.match(restored.snapshot().draft.pages[0].error!, /interrumpió/); assert.equal(restored.snapshot().draft.rows.length, 0);
});

test('pausar entre hojas conserva la primera y reanuda solo las páginas pendientes', async () => {
  const disk = fixture(), calls: string[] = []; let pause: Promise<void> | undefined;
  let engine!: ReturnType<typeof createCatalogScanSession>;
  engine = disk.make({ read: async value => { calls.push(value.id); return scan(value.id); }, afterRead: () => { if (calls.length === 1) pause = engine.cancel(); } });
  await engine.addPages([page('p1'), page('p2', 2)]); await engine.readPages(); await pause;
  assert.deepEqual(calls, ['p1']); assert.deepEqual(engine.snapshot().draft.pages.map(value => value.status), ['ready', 'queued']);
  const firstId = engine.snapshot().draft.rows[0].id;
  await engine.readPages(); assert.deepEqual(calls, ['p1', 'p2']); assert.equal(engine.snapshot().draft.rows[0].id, firstId);
  await engine.readPages(); assert.deepEqual(calls, ['p1', 'p2']);
});

test('reintentar únicamente la página fallida conserva el orden original y las filas de las demás', async () => {
  const disk = fixture(), calls: string[] = []; let firstFails = true;
  const engine = disk.make({ read: async value => {
    calls.push(value.id); if (value.id === 'p1' && firstFails) throw new ApiError(422, 'Foto borrosa.'); return scan(value.id);
  } });
  await engine.addPages([page('p1'), page('p2', 2)]); await engine.readPages();
  assert.deepEqual(calls, ['p1', 'p2']); const secondId = engine.snapshot().draft.rows[0].id;
  firstFails = false; await engine.readPages('p1');
  assert.deepEqual(calls, ['p1', 'p2', 'p1']); assert.deepEqual(engine.snapshot().draft.rows.map(row => row.pageId), ['p1', 'p2']);
  assert.equal(engine.snapshot().draft.rows[1].id, secondId); assert.equal(engine.snapshot().draft.rows.length, 2);
});

test('el límite de páginas con contenido se respeta al restaurar y en adiciones concurrentes', async () => {
  const store = memoryStore(); store.values.set(key, JSON.stringify({ ...emptyCatalogScanDraft(), pages: Array.from({ length: CATALOG_SCAN_MAX_PAGES }, (_, index) => page(`p${index}`, index + 1)) }));
  const restored = fixture(store).make(); await assert.rejects(restored.addPages([page('extra')]), /500/);
  assert.equal(restored.snapshot().draft.pages.length, CATALOG_SCAN_MAX_PAGES); assert.equal(store.saved().pages.length, CATALOG_SCAN_MAX_PAGES);
  const disk = fixture(), engine = disk.make(); await engine.addPages(Array.from({ length: CATALOG_SCAN_MAX_PAGES - 1 }, (_, index) => page(`p${index}`, index + 1)));
  const results = await Promise.allSettled([engine.addPages([page('next')]), engine.addPages([page('over-limit')])]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1); assert.equal(engine.snapshot().draft.pages.length, CATALOG_SCAN_MAX_PAGES);
  assert.equal(disk.store.saved().pages.length, CATALOG_SCAN_MAX_PAGES);
});

test('el límite de dos mil artículos conserva toda la revisión anterior y marca la hoja excedente', async () => {
  const disk = fixture(), engine = disk.make({ read: async value => scan(value.id, 100) });
  await engine.addPages(Array.from({ length: 21 }, (_, index) => page(`p${index + 1}`, index + 1))); await engine.readPages();
  assert.equal(engine.snapshot().draft.rows.length, 2000); assert.equal(disk.store.saved().rows.length, 2000);
  assert.equal(engine.snapshot().draft.pages[19].status, 'ready'); assert.equal(engine.snapshot().draft.pages[20].status, 'error');
  assert.match(engine.snapshot().draft.pages[20].error!, /2000/);
  const restored = disk.make(); await restored.initialize(); assert.equal(restored.snapshot().draft.rows.length, 2000);
});

test('un fallo de disco no anuncia páginas o ediciones que no quedaron guardadas', async () => {
  const disk = fixture(), engine = disk.make(); await engine.initialize(); disk.store.failNext();
  await assert.rejects(engine.addPages([page('p1')]), /Disco/);
  assert.equal(engine.snapshot().draft.pages.length, 0); assert.match(engine.snapshot().error!, /guardar.*teléfono/);
  await engine.addPages([page('p1')]); await engine.readPages();
  const before = copy(engine.snapshot().draft), id = before.rows[0].id;
  disk.store.failNext(); await assert.rejects(engine.edit(id, { name: 'No confirmado' }), /Disco/);
  assert.deepEqual(engine.snapshot().draft, before); assert.equal(disk.store.saved().rows[0].values.name, before.rows[0].values.name);
  await engine.edit(id, { name: 'Confirmado' }); assert.equal(disk.store.saved().rows[0].values.name, 'Confirmado');
});

test('si no se puede guardar el estado de lectura no se llama al servicio ni se consume otro escaneo', async () => {
  const disk = fixture(); let reads = 0;
  const engine = disk.make({ read: async value => { reads++; return scan(value.id); } }); await engine.addPages([page('p1')]);
  disk.store.failNext(); await engine.readPages();
  assert.equal(reads, 0); assert.equal(engine.snapshot().draft.pages[0].status, 'queued'); assert.equal(engine.snapshot().reading, false);
  await engine.readPages(); assert.equal(reads, 1); assert.equal(engine.snapshot().draft.pages[0].status, 'ready');
});

test('un resultado que no pudo persistirse no se presenta y recupera la misma lectura al reparar el disco', async () => {
  const disk = fixture(), receipts = new Map<string, Scan>(), calls: string[] = []; let completed = 0, first = true;
  const engine = disk.make({ read: async value => {
    calls.push(value.id); if (!receipts.has(value.id)) receipts.set(value.id, scan(value.id));
    if (first) { first = false; disk.store.failNext(); }
    return receipts.get(value.id)!;
  }, afterRead: () => { completed++; } });
  await engine.addPages([page('p1')]); await engine.readPages();
  assert.equal(engine.snapshot().draft.rows.length, 0); assert.equal(completed, 0);
  assert.equal(disk.changes.some(change => change.draft.rows.length > 0), false);
  assert.equal(disk.store.saved().pages[0].status, 'error');
  await engine.readPages('p1'); assert.deepEqual(calls, ['p1', 'p1']); assert.equal(receipts.size, 1);
  assert.equal(engine.snapshot().draft.rows.length, 1); assert.equal(completed, 1);
});

test('la revocación de acceso corta el lote y solicita refrescar los permisos sin perder la revisión', async () => {
  const disk = fixture(), calls: string[] = [], failures: unknown[] = [];
  const denied = new ApiError(403, 'La licencia cambió.', 'LICENSE_EXPIRED');
  const engine = disk.make({ read: async value => { calls.push(value.id); throw denied; }, accessChanged: error => failures.push(error) });
  await engine.addPages([page('p1'), page('p2', 2)]); await engine.readPages();
  assert.deepEqual(calls, ['p1']); assert.equal(failures[0], denied);
  assert.deepEqual(engine.snapshot().draft.pages.map(value => value.status), ['error', 'queued']);
  assert.equal(engine.snapshot().reading, false); assert.equal(disk.store.saved().pages.length, 2);
});

test('quitar una página o descartar afecta únicamente el borrador y conserva los artículos de otras hojas', async () => {
  const disk = fixture(), engine = disk.make(); await engine.addPages([page('p1'), page('p2', 2)]); await engine.readPages();
  const secondId = engine.snapshot().draft.rows[1].id; await engine.removePage('p1');
  assert.deepEqual(engine.snapshot().draft.rows.map(row => row.id), [secondId]);
  await engine.discard(); assert.equal(disk.store.saved(), null); assert.deepEqual(engine.snapshot().draft, emptyCatalogScanDraft());
});

test('un borrador corrupto conserva su contenido y permite comunicar el error sin reemplazarlo', async () => {
  const disk = fixture(); disk.store.values.set(key, '{incompleto'); const engine = disk.make();
  await assert.rejects(engine.initialize()); assert.equal(engine.snapshot().ready, false);
  assert.equal(disk.store.values.get(key), '{incompleto'); assert.ok(engine.snapshot().error);
});

test('recuperar o descartar explícitamente un borrador corrupto permite continuar sin sobrescribirlo al fallar', async () => {
  const disk = fixture(); disk.store.values.set(key, '{incompleto'); const engine = disk.make();
  await assert.rejects(engine.initialize()); assert.equal(disk.store.values.get(key), '{incompleto');
  disk.store.values.set(key, JSON.stringify(emptyCatalogScanDraft())); await engine.initialize();
  assert.equal(engine.snapshot().ready, true); assert.equal(engine.snapshot().error, null);
  const other = fixture(); other.store.values.set(key, '{incompleto'); const broken = other.make(); await assert.rejects(broken.initialize());
  await broken.discard(); assert.equal(other.store.values.has(key), false); assert.equal(broken.snapshot().ready, true);
  await broken.addPages([page('after-recovery')]); assert.equal(other.store.saved().pages[0].id, 'after-recovery');
});

test('un JSON incompleto por dentro se rechaza antes de renderizar páginas o campos inválidos', async () => {
  const valid = { ...emptyCatalogScanDraft(), pages: [page('p1')] };
  for (const value of [null, { ...valid, pages: [{ ...page('p1'), warnings: null }] }, { ...valid, pages: [page('p1'), page('p1')] },
    { ...valid, rows: [{ id: 'bad', pageId: 'p1', included: true, rowNumber: 1, values: { name: null } }] },
    { ...valid, preparation: { total: 2, nextPage: 1, document: null } }]) {
    const disk = fixture(), original = JSON.stringify(value); disk.store.values.set(key, original); const engine = disk.make();
    await assert.rejects(engine.initialize(), /No se pudo leer el borrador/); assert.equal(engine.snapshot().ready, false); assert.equal(disk.store.values.get(key), original);
  }
});

test('el cliente envía la página con su catálogo, sesión y cancelación; diferencia precios nulos de cero', async () => {
  const calls: any[] = [], signal = new AbortController().signal;
  const transport: ModuleTransport = async (path, options) => { calls.push({ path, options }); return { data: { scan: { id: 'p1', items: [item()], warnings: [] } } as any }; };
  const reader = createCatalogPageReader(transport, 'session-token', 'catalog-1'), result = await reader('p1', 'image-data', signal);
  assert.equal(calls[0].path, '/api/catalog/scan'); assert.equal(calls[0].options.token, 'session-token'); assert.equal(calls[0].options.method, 'POST');
  assert.deepEqual(copy(calls[0].options.body), { scanId: 'p1', catalogId: 'catalog-1', base64: 'image-data' });
  assert.equal(calls[0].options.signal, signal); assert.equal(calls[0].options.timeoutMs, 85000);
  assert.equal(result.items[0].supplierPrice, 0); assert.equal(result.items[0].salePrice, null);
});

test('el cliente rechaza respuestas truncadas, IDs ajenos, campos null y precios inválidos', async () => {
  const valid = { id: 'p1', items: [item()], warnings: [] }, signal = new AbortController().signal;
  for (const value of [null, { ...valid, id: 'other' }, { ...valid, items: [] }, { ...valid, items: Array.from({ length: 101 }, () => item()) },
    { ...valid, warnings: [null] }, { ...valid, items: [{ ...item(), name: null }] },
    { ...valid, items: [{ ...item(), salePrice: -1 }] }, { ...valid, items: [{ ...item(), supplierPrice: NaN }] },
    { ...valid, items: [{ ...item(), supplierPrice: Infinity }] }]) {
    const reader = createCatalogPageReader(async () => ({ data: { scan: value } as any }), 'session', 'catalog');
    await assert.rejects(reader('p1', 'data', signal), (error: unknown) => error instanceof ApiError && error.status === 502 && error.code === 'INVALID_RESPONSE');
  }
  const denied = new ApiError(403, 'Acceso restringido.', 'LICENSE_EXPIRED');
  const reader = createCatalogPageReader(async () => { throw denied; }, 'session', 'catalog');
  await assert.rejects(reader('p1', 'data', signal), error => error === denied);
});
