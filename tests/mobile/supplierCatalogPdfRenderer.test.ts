import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { CATALOG_PDF_RANGE_BYTES, encodePdfBytes } from '../../apps/mobile/src/supplierCatalog/scan/pdfBytes';
import { buildSupplierCatalogPdfHtml, PDF_RASTER_ERRORS } from '../../apps/mobile/src/supplierCatalog/scan/pdfRasterHtml';

const jpeg = '/9j/2Q==';
const settle = () => new Promise(resolve => setImmediate(resolve));
function renderer() {
  const state: any[] = [], cleanups: (() => void)[] = [], posted: any[] = [], errors: string[] = [], documents: number[] = [], pages: any[] = [];
  const timers = new Map<number, () => void>();
  let cursor = 0, tree: any, serial = 0, reads = 0;
  const native = { postMessage: (value: string) => posted.push(JSON.parse(value)) };
  const jsx = (type: any, props: any) => { if (type === 'WebView' && props.ref) props.ref.current = native;
    return typeof type === 'function' ? type(props) : { type, props }; };
  const modules: Record<string, any> = {
    react: {
      useState(initial: any) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useRef(initial: any) { const index = cursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
      useId: () => 'renderer-token',
      useEffect(fn: () => void | (() => void), deps: any[]) { const index = cursor++, previous = state[index];
        if (previous && deps.every((value, dep) => Object.is(value, previous[dep]))) return;
        state[index] = deps; const cleanup = fn(); if (cleanup) cleanups.push(cleanup); },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-native': { View: 'View', StyleSheet: { create: (value: any) => value } },
    'react-native-webview': { WebView: 'WebView' },
    'expo-file-system': { FileMode: { ReadOnly: 'r' }, File: class {
      exists = true; size = 8; open() { return { readBytes: () => Uint8Array.from(Buffer.from('%PDF-1.7')), close() {} }; }
      async base64() { reads++; return Buffer.from('%PDF-1.7').toString('base64'); }
    } },
    '../../lib/pdfViewerAssets': { loadPdfViewerAssets: async () => ({ engine: '', worker: '', runtime: '' }) },
    './pdfRasterHtml': { buildSupplierCatalogPdfHtml, PDF_RASTER_ERRORS },
    './media': { CATALOG_MEDIA_LIMITS: { pdfBytes: 20_000_000, imageBytes: 2_000_000, pages: 50, width: 1800, height: 2600 }, validCatalogJpeg: (value: any) => value === jpeg },
    './pdfBytes': { CATALOG_PDF_RANGE_BYTES, encodePdfBytes },
  };
  const code = ts.transpileModule(readFileSync(new URL('../../apps/mobile/src/supplierCatalog/scan/SupplierCatalogPdfRenderer.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports: any = {};
  runInNewContext(code, { exports, Error, setTimeout: (fn: () => void) => { const id = ++serial; timers.set(id, fn); return id; }, clearTimeout: (id: number) => timers.delete(id),
    require: (name: string) => { assert.ok(name in modules, name); return modules[name]; } });
  const props = { document: { id: 'pdf-one', uri: 'file:///private/pdf-one.pdf', name: 'Proveedor.pdf' }, page: null as number | null,
    onDocument: (count: number) => documents.push(count), onPage: (value: any) => pages.push(value), onError: (message: string) => errors.push(message) };
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const render = () => { cursor = 0; tree = exports.SupplierCatalogPdfRenderer(props); };
  const web = () => { const node = nodes(tree).find(node => node.type === 'WebView'); assert.ok(node); return node.props; };
  const message = (value: any) => web().onMessage({ nativeEvent: { data: JSON.stringify({ channel: 'supplier-catalog-pdf', id: 'pdf-one', token: 'renderer-token', ...value }) } });
  render();
  return { props, posted, errors, documents, pages, timers, reads: () => reads, render, web, message, async load() { await settle(); render(); }, unmount() { cleanups.forEach(fn => fn()); } };
}

test('renderer abre una vez por ID, verifica el puente y entrega una sola página por petición', async () => {
  const screen = renderer(); await screen.load();
  screen.message({ type: 'ready', token: 'foreign' }); assert.equal(screen.posted.length, 0);
  screen.message({ type: 'ready' }); screen.message({ type: 'ready' }); assert.equal(screen.posted.filter(value => value.type === 'open').length, 1);
  screen.message({ type: 'document', pages: 3 }); assert.deepEqual(screen.documents, [3]);
  screen.props.page = 1; screen.render(); const request = screen.posted.find(value => value.type === 'render');
  assert.equal(request.page, 1); assert.equal(screen.reads(), 0, 'El PDF completo nunca pasa a base64 en la app.');
  screen.message({ type: 'range', rangeRequest: 1, begin: 0, end: 8 });
  assert.equal(screen.posted.at(-1).type, 'rangeData');
  assert.equal(screen.posted.at(-1).base64, Buffer.from('%PDF-1.7').toString('base64'));
  screen.message({ type: 'page', requestId: request.requestId - 1, page: 1, base64: jpeg, width: 100, height: 200 }); assert.equal(screen.pages.length, 0);
  screen.message({ type: 'page', requestId: request.requestId, page: 1, base64: jpeg, width: 100, height: 200 });
  screen.message({ type: 'page', requestId: request.requestId, page: 1, base64: jpeg, width: 100, height: 200 }); assert.equal(screen.pages.length, 1);
  screen.props.page = 2; screen.render(); assert.equal(screen.reads(), 0);
  assert.equal(screen.web().allowFileAccess, false); assert.equal(screen.web().domStorageEnabled, false);
  assert.equal(screen.web().onShouldStartLoadWithRequest({ url: 'https://evil.example/' }), false);
  screen.unmount(); screen.message({ type: 'error', code: 'runtime' }); assert.deepEqual(screen.errors, []); assert.equal(screen.timers.size, 0);
});

test('rechaza mensajes de imagen fuera de límites y cancela en timeout sin callbacks tardíos', async () => {
  const invalid = renderer(); await invalid.load(); invalid.message({ type: 'ready' }); invalid.message({ type: 'document', pages: 2 });
  invalid.props.page = 1; invalid.render(); const request = invalid.posted.find(value => value.type === 'render');
  invalid.message({ type: 'page', requestId: request.requestId, page: 1, base64: jpeg, width: 999999, height: 200 });
  assert.equal(invalid.pages.length, 0); assert.equal(invalid.errors.length, 1); assert.equal(invalid.posted.at(-1).type, 'dispose');
  const timeout = renderer(); await timeout.load(); const timer = [...timeout.timers.values()][0]; timer();
  assert.match(timeout.errors[0], /tardando/); assert.equal(timeout.posted.at(-1).type, 'dispose');
  timeout.message({ type: 'ready' }); assert.equal(timeout.posted.filter(value => value.type === 'open').length, 0);
});

test('el transporte binario mantiene rangos exactos y rechaza lecturas fuera del archivo', async () => {
  for (const length of [0, 1, 2, 3, 1023, 262144]) {
    const bytes = Uint8Array.from({ length }, (_, index) => index % 256);
    assert.equal(encodePdfBytes(bytes), Buffer.from(bytes).toString('base64'));
  }
  const invalid = renderer(); await invalid.load(); invalid.message({ type: 'ready' });
  invalid.message({ type: 'range', rangeRequest: 1, begin: 0, end: 9 });
  assert.equal(invalid.errors.length, 1);
  assert.equal(invalid.posted.some(message => message.type === 'rangeData'), false);
});
