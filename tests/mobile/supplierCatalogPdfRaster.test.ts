import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildSupplierCatalogPdfHtml, PDF_RASTER_RUNTIME } from '../../apps/mobile/src/supplierCatalog/scan/pdfRasterHtml';

const jpeg = '/9j/2Q==';
const settle = () => new Promise(resolve => setImmediate(resolve));
function raster(options: { pages?: number; encrypted?: boolean; pendingFirst?: boolean; empty?: number[]; numbers?: number[]; vector?: number[]; photo?: number[] } = {}) {
  const messages: any[] = [], getPages: number[] = [], canvases: any[] = [], loadOptions: any[] = [], renderOptions: any[] = [];
  const listeners = new Map<string, (event: any) => void>();
  let destroyed = 0, pageCleaned = 0, documentCleaned = 0, resolvePage!: (value: any) => void;
  const pdfPage = { getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 900 * scale }),
    render(value: any) { renderOptions.push(value); return { promise: Promise.resolve(), cancel() {} }; }, cleanup() { pageCleaned++; } };
  const pdf = { numPages: options.pages ?? 5, async getMetadata() { return { info: { EncryptFilterName: options.encrypted ? 'Standard' : null } }; },
    getPage(number: number) {
      getPages.push(number);
      if (options.pendingFirst && number === 1) return new Promise(resolve => { resolvePage = resolve; });
      const inspected = options.empty?.includes(number) || options.numbers?.includes(number) || options.vector?.includes(number) || options.photo?.includes(number);
      return Promise.resolve(inspected ? { ...pdfPage,
        getTextContent: async () => ({ items: options.numbers?.includes(number) ? [{ str: String(number) }] : [] }),
        getOperatorList: async () => ({ fnArray: options.photo?.includes(number) ? [10] : options.empty?.includes(number) ? [] : [91],
          argsArray: [[options.vector?.includes(number) ? 23 : 28, [], [0, 0, 80, 100]]] }),
      } : pdfPage);
    },
    async cleanup() { documentCleaned++; }, async destroy() { destroyed++; } };
  const task = { promise: Promise.resolve(pdf), async destroy() { destroyed++; }, onPassword: null as (() => void) | null };
  const sandbox = { documentId: 'document-one', bridgeToken: 'token-one', engineUrl: 'blob:engine', workerUrl: 'blob:worker',
    URL: { revokeObjectURL() {} }, atob: (value: string) => Buffer.from(value, 'base64').toString('binary'),
    pdfjs: { GlobalWorkerOptions: {}, OPS: { constructPath: 91, endPath: 28, paintImageXObject: 10, transform: 12 },
      PDFDataRangeTransport: class { constructor(readonly length: number) {} onDataRange(begin: number, bytes: Uint8Array) { delivered.push({ begin, bytes }); } },
      AnnotationMode: { DISABLE: 0 }, getDocument(value: any) { loadOptions.push(value); return task; } },
    window: { ReactNativeWebView: { postMessage: (value: string) => messages.push(JSON.parse(value)) },
      addEventListener: (name: string, fn: any) => listeners.set('window:' + name, fn), removeEventListener: (name: string) => listeners.delete('window:' + name) },
    document: { addEventListener: (name: string, fn: any) => listeners.set('document:' + name, fn), removeEventListener: (name: string) => listeners.delete('document:' + name),
      createElement(type: string) { assert.equal(type, 'canvas'); const canvas = { width: 0, height: 0,
        getContext: () => ({ fillStyle: '', fillRect() {}, drawImage() {} }), toDataURL: (mime: string, quality: number) => { assert.equal(mime, 'image/jpeg'); assert.equal(quality, 0.82); return 'data:image/jpeg;base64,' + jpeg; } };
        canvases.push(canvas); return canvas; } },
  };
  const delivered: { begin: number; bytes: Uint8Array }[] = [];
  runInNewContext(PDF_RASTER_RUNTIME, sandbox);
  const send = (value: any) => listeners.get('document:message')?.({ data: JSON.stringify({ channel: 'supplier-catalog-pdf', id: 'document-one', token: 'token-one', ...value }) });
  return { messages, getPages, canvases, loadOptions, renderOptions, delivered, send, resolveFirst: () => resolvePage(pdfPage),
    destroyed: () => destroyed, pageCleaned: () => pageCleaned, documentCleaned: () => documentCleaned };
}
async function open(runtime: ReturnType<typeof raster>) {
  runtime.send({ type: 'open', base64: Buffer.from('%PDF-1.7').toString('base64') }); await settle();
}

test('HTML usa motor local, bloquea red/archivos externos y escapa IDs y scripts', () => {
  const injected = '</script><script src="https://untrusted.example/script.js"></script>';
  const html = buildSupplierCatalogPdfHtml({ engine: injected, worker: injected, runtime: 'unused' }, injected, injected);
  assert.equal((html.match(/<script\b/g) ?? []).length, 1);
  assert.equal(html.includes(injected), false); assert.ok(html.includes("connect-src 'none'"));
  assert.ok(html.includes("default-src 'none'")); assert.ok(html.includes('worker-src blob:'));
  assert.ok(html.includes('isEvalSupported: false')); assert.ok(html.includes('enableXfa: false'));
  assert.ok(html.includes('annotationMode: pdfjs.AnnotationMode.DISABLE'));
  new Function(PDF_RASTER_RUNTIME);
});

test('abre un PDF una sola vez y rasteriza únicamente cada página solicitada, liberando canvas', async () => {
  const runtime = raster(); await open(runtime); await open(runtime);
  assert.equal(runtime.loadOptions.length, 1); assert.equal(runtime.loadOptions[0].useWorkerFetch, false);
  assert.equal(runtime.loadOptions[0].isEvalSupported, false); assert.equal(runtime.loadOptions[0].disableAutoFetch, true);
  assert.deepEqual(runtime.getPages, []); assert.equal(runtime.messages.find(message => message.type === 'document').pages, 5);
  runtime.send({ type: 'render', page: 3, requestId: 1 }); runtime.send({ type: 'render', page: 3, requestId: 1 }); await settle();
  assert.deepEqual(runtime.getPages, [3]);
  const page = runtime.messages.find(message => message.type === 'page');
  assert.equal(page.page, 3); assert.equal(page.base64, jpeg); assert.ok(page.width <= 1800 && page.height <= 2600);
  assert.equal(runtime.renderOptions[0].annotationMode, 0);
  assert.equal(runtime.canvases.length, 1); assert.equal(runtime.canvases[0].width, 0); assert.equal(runtime.canvases[0].height, 0);
  assert.equal(runtime.pageCleaned(), 1); assert.equal(runtime.documentCleaned(), 1);
});

test('ignora mensajes ajenos, rechaza cifrado/exceso de páginas y no entrega imágenes de peticiones canceladas', async () => {
  const foreign = raster(); foreign.send({ type: 'open', token: 'foreign', base64: 'anything' }); await settle(); assert.equal(foreign.loadOptions.length, 0);
  const many = raster({ pages: 20001 }); await open(many); assert.equal(many.messages.find(message => message.type === 'error').code, 'pages'); assert.ok(many.destroyed() > 0);
  const encrypted = raster({ encrypted: true }); await open(encrypted); assert.equal(encrypted.messages.find(message => message.type === 'error').code, 'password');
  const canceled = raster({ pendingFirst: true }); await open(canceled);
  canceled.send({ type: 'render', page: 1, requestId: 1 }); await settle();
  canceled.send({ type: 'render', page: 2, requestId: 2 }); canceled.resolveFirst(); await settle();
  assert.deepEqual(canceled.getPages, [1, 2]);
  assert.deepEqual(canceled.messages.filter(message => message.type === 'page').map(message => message.page), [2]);
  canceled.send({ type: 'dispose' }); canceled.send({ type: 'render', page: 3, requestId: 3 }); await settle(); assert.deepEqual(canceled.getPages, [1, 2]);
});

test('omite páginas vacías y numeración aislada, conservando imágenes y gráficos sin texto', async () => {
  const runtime = raster({ pages: 4, empty: [1], numbers: [2], vector: [3], photo: [4] });
  await open(runtime);
  runtime.send({ type: 'render', page: 1, requestId: 1 }); await settle();
  assert.equal(runtime.messages.find(message => message.type === 'skipped').through, 2);
  assert.equal(runtime.canvases.length, 0);
  for (const number of [3, 4]) { runtime.send({ type: 'render', page: number, requestId: number }); await settle(); }
  assert.deepEqual(runtime.messages.filter(message => message.type === 'page').map(message => message.page), [3, 4]);
});

test('reconstruye cada rango pedido por PDF.js antes de entregarlo, aunque sus fragmentos lleguen desordenados', async () => {
  const runtime = raster(); runtime.send({ type: 'open', length: 800000 }); await settle();
  const range = runtime.loadOptions[0].range;
  range.requestDataRange(0, 600000);
  const chunks = runtime.messages.filter(message => message.type === 'range');
  assert.equal(chunks.length, 3);
  const bytes = Buffer.alloc(600000, 127);
  for (const chunk of [...chunks].reverse()) {
    runtime.send({ type: 'rangeData', rangeRequest: chunk.rangeRequest, begin: chunk.begin, end: chunk.end,
      base64: bytes.subarray(chunk.begin, chunk.end).toString('base64') });
  }
  assert.equal(runtime.delivered.length, 1);
  assert.equal(runtime.delivered[0].begin, 0);
  assert.deepEqual(Buffer.from(runtime.delivered[0].bytes), bytes);
});
