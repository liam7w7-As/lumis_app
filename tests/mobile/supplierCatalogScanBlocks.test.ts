import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createCatalogScanSession } from '../../apps/mobile/src/supplierCatalog/scan/session';
import * as types from '../../apps/mobile/src/supplierCatalog/scan/types';
import { validateImportRows } from '../../apps/mobile/src/supplierCatalog/import/model';
import { supplierCatalogScanDraftKey, supplierCatalogScope } from '../../apps/mobile/src/supplierCatalog/model';
import { isCatalogUpdateCancelled } from '../../apps/mobile/src/supplierCatalog/updates/coordinator';

const jpeg = '/9j/2Q==';
const settle = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const state: any[] = [], layouts: (() => void)[] = [], effects: (() => void)[] = [];
  const saved = new Map<string, string>(), ai: string[] = [], removed: string[] = [];
  let cursor = 0, id = 0, tree: any, closed = 0, quota = 100;
  const store = { readDraft: async (key: string) => saved.get(key) ?? null,
    writeDraft: async (key: string, value: string) => { saved.set(key, value); }, deleteDraft: async (key: string) => { saved.delete(key); } };
  const catalogState = { refresh: async () => {}, snapshot: { items: [] } }, refreshLicense = async () => {};
  const effect = (work: () => void | (() => void), deps: unknown[] | undefined, queue: (() => void)[]) => {
    const index = cursor++, previous = state[index];
    if (previous?.deps && deps && deps.length === previous.deps.length && deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
    state[index] = { deps }; queue.push(() => { previous?.cleanup?.(); state[index].cleanup = work(); });
  };
  const modules: Record<string, any> = {
    react: {
      useState(initial: any) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useRef(initial: any) { const index = cursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
      useMemo(work: () => unknown, deps: unknown[]) { const index = cursor++, previous = state[index]; if (!previous || !deps.every((value, i) => Object.is(value, previous.deps[i]))) state[index] = { deps, value: work() }; return state[index].value; },
      useEffect: (work: () => void, deps: unknown[]) => effect(work, deps, effects),
      useLayoutEffect: (work: () => void, deps: unknown[]) => effect(work, deps, layouts),
    },
    'react/jsx-runtime': { jsx: (type: any, props: any) => ({ type, props }), jsxs: (type: any, props: any) => ({ type, props }) },
    'expo-network': { useNetworkState: () => ({ isConnected: true, isInternetReachable: true }) },
    'expo-file-system': { File: class { exists = true; size = 4; async base64() { return jpeg; } } },
    'react-native': { Text: 'Text' }, '../../components/FormModal': { FormModal: 'FormModal' },
    '../../theme/ThemeContext': { useTheme: () => ({ colors: {} }) },
    '../../context/AuthContext': { useAuth: () => ({ token: 'local', user: { id: 7, businessId: 10, role: 'admin' } }) },
    '../../context/LicenseContext': { useLicense: () => ({ license: { quotas: { scans: { remaining: quota } } }, refresh: refreshLicense }) },
    '../../lib/backend': { API_URL: 'https://local.test' }, '../../lib/api': { requestOnline() {} },
    '../ids': { createSupplierCatalogId: () => 'id-' + ++id }, '../model': { supplierCatalogScanDraftKey, supplierCatalogScope },
    '../store': { openSupplierCatalogStore: async () => store }, '../SupplierCatalogProvider': { useSupplierCatalog: () => catalogState },
    '../import/model': { validateImportRows }, '../updates/coordinator': { isCatalogUpdateCancelled }, './session': { createCatalogScanSession }, './types': types,
    './client': { createCatalogPageReader: () => async (scanId: string) => {
      ai.push(scanId); if (quota-- <= 0) { const error = Object.assign(Error('Cupo agotado.'), { status: 403 }); throw error; }
      return { id: scanId, items: [{ name: 'Artículo ' + scanId, sku: '', description: '', unit: '', brand: '', origin: '', supplierPrice: 10, salePrice: null }], warnings: [] };
    } }, './CatalogScanReview': { CatalogScanReview: 'Review' }, './SupplierCatalogPdfRenderer': { SupplierCatalogPdfRenderer: 'Renderer' },
    './media': { selectCatalogPdf: async () => ({ uri: 'file:///private/source.pdf', name: 'Grande.pdf' }),
      persistCatalogPage: async () => 'file:///private/image-' + ++id + '.jpg', removeCatalogMedia: async (uri: string) => { removed.push(uri); } },
  };
  const source = readFileSync(new URL('../../apps/mobile/src/supplierCatalog/scan/SupplierCatalogAiImport.tsx', import.meta.url), 'utf8');
  const exports: any = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText,
    { exports, Error, AbortController, require: (key: string) => { assert.ok(key in modules, key); return modules[key]; } });
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const render = () => { cursor = 0; const outer = exports.SupplierCatalogAiImport({ visible: true, catalog: { id: 'catalog', name: 'Catálogo' },
    onClose: () => { closed++; }, onImport: async () => { throw Error('El guardado necesita confirmación.'); } }); tree = outer.type(outer.props); layouts.splice(0).forEach(work => work()); effects.splice(0).forEach(work => work()); };
  const find = (type: string) => nodes(tree).find(node => node.type === type)?.props;
  const flush = async () => { for (let i = 0; i < 8; i++) { await settle(); render(); } };
  render();
  return { ai, removed, saved, flush, review: () => find('Review'), renderer: () => find('Renderer'), closed: () => closed,
    async start(total: number) { await flush(); find('Review').onPdf(); await flush(); find('Renderer').onDocument(total); await flush(); },
    async page(number: number) { find('Renderer').onPage({ page: number, base64: jpeg, width: 800, height: 1100 }); await flush(); },
    setQuota(value: number) { quota = value; },
  };
}

test('el lector prepara diez páginas, analiza y continúa los bloques sin guardar productos por su cuenta', async () => {
  const app = fixture(); await app.start(25);
  for (let page = 1; page <= 10; page++) await app.page(page);
  assert.equal(app.renderer().page, null);
  assert.equal(app.review().canRead, true);
  assert.equal(app.ai.length, 0);
  app.review().onRead(); await app.flush();
  assert.equal(app.ai.length, 10);
  assert.equal(app.renderer().page, 11);
  for (let page = 11; page <= 20; page++) await app.page(page);
  assert.equal(app.ai.length, 20);
  assert.equal(app.renderer().page, 21);
  app.renderer().onSkipped({ from: 21, through: 25 }); await app.flush();
  assert.equal(app.renderer(), undefined);
  assert.equal(app.review().rows.length, 20);
  assert.equal(app.review().canSave, true);
  assert.equal(app.ai.length, 20, 'Las cinco páginas omitidas no usan IA.');
  assert.equal(new Set(app.ai).size, 20);
  assert.equal(app.closed(), 0);
  assert.deepEqual(app.removed, ['file:///private/source.pdf']);
});

test('agotar el cupo detiene los bloques y reintenta solo páginas pendientes con los mismos IDs', async () => {
  const app = fixture(); app.setQuota(2); await app.start(20);
  for (let page = 1; page <= 10; page++) await app.page(page);
  app.review().onRead(); await app.flush();
  assert.equal(app.ai.length, 3);
  assert.equal(app.review().rows.length, 2);
  assert.equal(app.renderer().page, null);
  assert.equal(app.review().pdfProgress.current, 11);
  assert.match(app.review().error, /Cupo agotado/);
  assert.deepEqual(app.removed, []);
  const failedId = app.ai[2];
  app.setQuota(100); app.review().onRead(); await app.flush();
  assert.equal(app.ai[3], failedId);
  assert.equal(app.review().rows.length, 10);
  assert.equal(app.renderer().page, 11);
});

test('si no puede continuar, finalizar la parte conserva artículos completados y elimina solo copias pendientes', async () => {
  const app = fixture(); app.setQuota(2); await app.start(20);
  for (let page = 1; page <= 10; page++) await app.page(page);
  app.review().onRead(); await app.flush();
  const completedIds = app.review().pages.filter((page: any) => page.status === 'ready').map((page: any) => page.id);
  app.review().onFinishPdf(); await app.flush();
  assert.equal(app.renderer(), undefined);
  assert.deepEqual(app.review().pages.map((page: any) => page.id), completedIds);
  assert.equal(app.review().rows.length, 2);
  assert.equal(app.review().canSave, true);
  assert.equal(app.removed.length, 9, 'Solo se borran la copia PDF y las ocho imágenes no importadas.');
  assert.equal(app.ai.length, 3);
});
