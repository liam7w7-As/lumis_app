import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { validateImportRows } from '../../apps/mobile/src/supplierCatalog/import/model';
import { supplierCatalogScanDraftKey, supplierCatalogScope } from '../../apps/mobile/src/supplierCatalog/model';
import { emptyCatalogScanDraft } from '../../apps/mobile/src/supplierCatalog/scan/types';
import type { CatalogScanSessionState } from '../../apps/mobile/src/supplierCatalog/scan/session';
import type { SupplierCatalogAiImportProps } from '../../apps/mobile/src/supplierCatalog/scan/SupplierCatalogAiImport';
import { isCatalogUpdateCancelled } from '../../apps/mobile/src/supplierCatalog/updates/coordinator';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const settle = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
function wrapper(options: { pendingEdit?: boolean; failEnqueue?: boolean; initializationFailure?: boolean } = {}) {
  const hooks: any[] = [], layouts: (() => void)[] = [], effects: (() => void)[] = [];
  let cursor = 0, tree: any, enqueuing = deferred(), failEnqueue = !!options.failEnqueue, mounted = true, stateAfterUnmount = 0;
  const order: string[] = [], imports: any[] = [], media = new Set(['file:///catalog/page-1.jpg']);
  let sqlDraft: string | null, changed: (state: CatalogScanSessionState) => void = () => {};
  let state: CatalogScanSessionState = { ready: true, reading: false, error: null, progress: null, draft: {
    version: 1, preparation: null,
    pages: [{ id: 'page-1', uri: 'file:///catalog/page-1.jpg', name: 'proveedor.pdf', sourceType: 'pdf', pageNumber: 1, width: 800, height: 1100, status: 'ready', error: null, warnings: [] }],
    rows: [{ id: 'product-1', pageId: 'page-1', rowNumber: 1, included: true, values: { name: 'Nombre antes de guardar', sku: '00045', description: '', unit: 'Unidad', brand: '', origin: '', supplierPrice: '0', salePrice: '' } }],
  } };
  sqlDraft = JSON.stringify(state.draft);
  let initializationFailure = !!options.initializationFailure, initializations = 0;
  if (initializationFailure) sqlDraft = '{borrador-incompleto';
  const engine = {
    async initialize() {
      initializations++;
      if (initializationFailure) {
        state = { ...state, draft: emptyCatalogScanDraft(), ready: false, error: 'No se pudo leer el borrador guardado.' }; changed(copy(state)); throw new Error(state.error!);
      }
      changed(copy(state));
    }, snapshot: () => state,
    async discard() { initializationFailure = false; sqlDraft = null; state = { ...state, draft: emptyCatalogScanDraft(), ready: true, error: null }; changed(copy(state)); order.push('discard'); },
    async flush() {
      order.push('flush');
      if (options.pendingEdit) {
        state = { ...state, draft: { ...state.draft, rows: state.draft.rows.map(row => ({ ...row, values: { ...row.values, name: 'Último nombre ya persistido', brand: 'Marca editada' } })) } };
        sqlDraft = JSON.stringify(state.draft);
        // Deliberately no React notification: flush() must read the engine, not a render's earlier review.
      }
    },
    accepted() { order.push('accepted'); state = { ...state, draft: emptyCatalogScanDraft() }; changed(copy(state)); },
    stop() { order.push('stop'); },
  };
  const props: SupplierCatalogAiImportProps = {
    visible: true, catalog: { id: 'catalog-1', supplierId: 'supplier-1', name: 'Diciembre', currency: 'Bs.', source: 'manual', sourceName: '', version: 4, updatedAt: '' },
    onClose() { order.push('close'); },
    async onImport(items, source, draftKey) {
      order.push('enqueue'); imports.push(copy({ items, source, draftKey }));
      if (failEnqueue) throw new Error('No se pudo confirmar el guardado local.');
      await enqueuing.promise;
      // The provider enqueues rows and removes this SQL draft atomically.
      sqlDraft = null; order.push('enqueue-confirmed');
    },
  };
  const catalogValue = { snapshot: { items: [] }, refresh: async () => {} };
  const refreshLicense = async () => {};
  const jsx = (type: unknown, props: unknown, key?: string) => ({ type, props, key });
  const equal = (first: unknown[] | undefined, second: unknown[] | undefined) => !!first && !!second && first.length === second.length && first.every((value, index) => Object.is(value, second[index]));
  const effect = (work: () => void | (() => void), deps: unknown[], queue: (() => void)[]) => {
    const index = cursor++, previous = hooks[index];
    if (previous && equal(previous.deps, deps)) return;
    hooks[index] = { deps, cleanup: previous?.cleanup };
    queue.push(() => { previous?.cleanup?.(); hooks[index].cleanup = work(); });
  };
  const modules: Record<string, unknown> = {
    react: {
      useState(initial: any) { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial;
        return [hooks[index], (value: any) => { if (!mounted) { stateAfterUnmount++; return; } hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }]; },
      useRef(initial: unknown) { const index = cursor++; if (!(index in hooks)) hooks[index] = { current: initial }; return hooks[index]; },
      useMemo(work: () => unknown, deps: unknown[]) { const index = cursor++, previous = hooks[index]; if (!previous || !equal(previous.deps, deps)) hooks[index] = { deps, value: work() }; return hooks[index].value; },
      useEffect: (work: () => void | (() => void), deps: unknown[]) => effect(work, deps, effects),
      useLayoutEffect: (work: () => void | (() => void), deps: unknown[]) => effect(work, deps, layouts),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'expo-network': { useNetworkState: () => ({ isConnected: true, isInternetReachable: true }) },
    'expo-file-system': { File: class {} },
    'react-native': { Text: 'Text' },
    '../../components/FormModal': { FormModal: 'FormModal' },
    '../../theme/ThemeContext': { useTheme: () => ({ colors: {} }) },
    '../../context/AuthContext': { useAuth: () => ({ token: 'session-token', user: { id: 7, businessId: 10, role: 'admin' } }) },
    '../../context/LicenseContext': { useLicense: () => ({ license: { quotas: { scans: { remaining: 8 } } }, refresh: refreshLicense }) },
    '../../lib/backend': { API_URL: 'https://catalog.test' }, '../../lib/api': { requestOnline: async () => { throw new Error('Unexpected network request'); } },
    '../ids': { createSupplierCatalogId: () => 'unused-id' }, '../model': { supplierCatalogScanDraftKey, supplierCatalogScope },
    '../store': { openSupplierCatalogStore: async () => ({}) }, '../SupplierCatalogProvider': { useSupplierCatalog: () => catalogValue },
    '../import/model': { validateImportRows }, './client': { createCatalogPageReader: () => async () => { throw new Error('Unexpected scan'); } },
    '../updates/coordinator': { isCatalogUpdateCancelled },
    './session': { createCatalogScanSession: (value: { changed: typeof changed }) => { changed = value.changed; return engine; } },
    './types': { emptyCatalogScanDraft, CATALOG_SCAN_MAX_PAGES: 50 }, './CatalogScanReview': { CatalogScanReview: 'Review' },
    './SupplierCatalogPdfRenderer': { SupplierCatalogPdfRenderer: 'Renderer' },
    './media': { removeCatalogMedia: async (uri: string) => { order.push('cleanup'); media.delete(uri); } },
  };
  const source = readFileSync(new URL('../../apps/mobile/src/supplierCatalog/scan/SupplierCatalogAiImport.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, Error, AbortController, require(name: string) { assert.ok(name in modules, name); return modules[name]; } });
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const render = () => {
    cursor = 0; layouts.length = 0; effects.length = 0;
    const outer = exports.SupplierCatalogAiImport(props); tree = outer.type(outer.props);
    layouts.forEach(work => work()); effects.forEach(work => work());
  };
  const review = () => { const node = nodes(tree).find(value => value.type === 'Review'); assert.ok(node); return node.props; };
  render();
  return { props, order, imports, media, render, review, sql: () => sqlDraft, state: () => state,
    async ready() { await settle(); render(); assert.equal(review().canSave, true); },
    completeEnqueue() { enqueuing.resolve(); },
    allowRetry() { failEnqueue = false; enqueuing = deferred(); },
    unmount() { mounted = false; hooks.forEach(value => { value?.cleanup?.(); }); },
    stateAfterUnmount: () => stateAfterUnmount,
    initializations: () => initializations,
  };
}

test('guardar toma el último snapshot después de flush y limpia archivos solo tras la confirmación atómica', async () => {
  const app = wrapper({ pendingEdit: true }); await app.ready();
  const oldSave = app.review().onSave;
  oldSave(); oldSave(); await settle(); app.render();
  assert.equal(app.imports.length, 1); assert.deepEqual(app.order, ['flush', 'enqueue']);
  assert.equal(app.imports[0].items[0].name, 'Último nombre ya persistido'); assert.equal(app.imports[0].items[0].brand, 'Marca editada');
  assert.equal(app.imports[0].items[0].supplierPrice, 0); assert.equal(app.imports[0].items[0].salePrice, null);
  assert.equal(app.imports[0].items[0].id, 'product-1'); assert.equal(app.imports[0].items[0].sku, '00045');
  assert.deepEqual(app.imports[0].source, { type: 'pdf', name: 'proveedor.pdf' });
  assert.equal(app.imports[0].draftKey, supplierCatalogScanDraftKey(supplierCatalogScope('https://catalog.test', 10, 7, 'admin'), 'catalog-1'));
  assert.ok(app.sql()); assert.equal(app.media.size, 1); assert.equal(app.review().busy, true);
  app.completeEnqueue(); await settle(); app.render();
  assert.deepEqual(app.order, ['flush', 'enqueue', 'enqueue-confirmed', 'accepted', 'cleanup', 'close']);
  assert.equal(app.sql(), null); assert.equal(app.state().draft.rows.length, 0); assert.equal(app.media.size, 0);
  assert.equal(app.imports.length, 1);
});

test('fallar enqueue conserva el borrador y sus medios, muestra error y reintenta con las mismas filas', async () => {
  const app = wrapper({ failEnqueue: true }); await app.ready(); const original = app.sql();
  app.review().onSave(); await settle(); app.render();
  assert.deepEqual(app.order, ['flush', 'enqueue']); assert.equal(app.sql(), original); assert.equal(app.media.size, 1);
  assert.match(app.review().error, /guardado local/); assert.equal(app.review().canSave, true); assert.equal(app.review().busy, false);
  app.allowRetry(); app.review().onSave(); await settle();
  assert.equal(app.imports.length, 2); assert.deepEqual(app.imports[1].items, app.imports[0].items);
  assert.equal(app.media.size, 1); assert.ok(app.sql());
  app.completeEnqueue(); await settle(); app.render();
  assert.equal(app.order.filter(value => value === 'accepted').length, 1); assert.equal(app.order.filter(value => value === 'cleanup').length, 1);
  assert.equal(app.order.filter(value => value === 'close').length, 1); assert.equal(app.sql(), null);
});

test('confirmar enqueue tras desmontar conserva la sesión capturada para limpiar medios sin cerrar ni actualizar UI antigua', async () => {
  const app = wrapper(); await app.ready(); app.review().onSave(); await settle();
  assert.equal(app.imports.length, 1); assert.deepEqual(app.order, ['flush', 'enqueue']);
  app.unmount(); assert.deepEqual(app.order, ['flush', 'enqueue', 'stop']); assert.equal(app.media.size, 1);
  app.completeEnqueue(); await settle();
  assert.deepEqual(app.order, ['flush', 'enqueue', 'stop', 'enqueue-confirmed', 'accepted', 'cleanup']);
  assert.equal(app.sql(), null); assert.equal(app.state().draft.rows.length, 0); assert.equal(app.media.size, 0);
  assert.equal(app.stateAfterUnmount(), 0); assert.equal(app.order.includes('close'), false);
});

test('cerrar una revisión ilegible no queda atrapado en flush ni sobrescribe el borrador original', async () => {
  const app = wrapper({ initializationFailure: true }); await settle(); app.render();
  assert.equal(app.review().ready, false); assert.equal(app.review().recovery, true);
  app.review().onClose(); await settle();
  assert.deepEqual(app.order, ['close']); assert.equal(app.sql(), '{borrador-incompleto'); assert.equal(app.media.size, 1);
});

test('reintentar una carga fallida conserva datos y descartarla explícitamente permite empezar otra revisión', async () => {
  const app = wrapper({ initializationFailure: true }); await settle(); app.render();
  app.review().onRecover(); await settle(); app.render(); assert.equal(app.initializations(), 2); assert.equal(app.sql(), '{borrador-incompleto');
  app.review().onDiscard(); await settle(); app.render();
  assert.equal(app.sql(), null); assert.equal(app.review().ready, true); assert.equal(app.review().recovery, false); assert.equal(app.review().error, null);
  assert.equal(app.imports.length, 0);
});
