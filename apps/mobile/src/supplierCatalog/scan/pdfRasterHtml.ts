import type { PdfViewerAssets } from '../../lib/pdfViewerHtml';

export const PDF_RASTER_ERRORS: Record<string, string> = {
  password: 'El PDF está protegido o cifrado. Guarda una copia sin contraseña antes de escanearla.',
  invalid: 'El PDF está dañado o no se puede leer. Vuelve a exportarlo e inténtalo de nuevo.',
  pages: 'El PDF supera 50 páginas. Divídelo antes de escanearlo.',
  page: 'No se encontró la página solicitada en el PDF.',
  large: 'No se pudo reducir esta página a 2 MB. Usa un PDF con imágenes de menor resolución.',
  render: 'No se pudo convertir una página del PDF. Vuelve a intentarlo con otra copia.',
  runtime: 'No se pudo iniciar el lector local de PDF. Vuelve a abrir el documento.',
};
const scriptString = (value: string) => JSON.stringify(value).replace(/</g, '\\u003c');

/** Pure browser runtime, kept separate so its cancellation and one-page memory policy can be tested. */
export const PDF_RASTER_RUNTIME = String.raw`
const CHANNEL = 'supplier-catalog-pdf';
let pdf = null, loadingTask = null, renderTask = null, disposed = false, opened = false;
let revision = 0, latestRequest = -1, renderChain = Promise.resolve();
const send = (value) => { if (!disposed) window.ReactNativeWebView.postMessage(JSON.stringify({ channel: CHANNEL, id: documentId, token: bridgeToken, ...value })); };
function errorCode(error) { return error?.name === 'PasswordException' ? 'password' : 'invalid'; }
function release() {
  revision++; renderTask?.cancel(); renderTask = null;
  if (loadingTask) { void loadingTask.destroy().catch(() => {}); loadingTask = null; }
  pdf = null;
}
function fail(code, requestId) {
  send({ type: 'error', code, ...(requestId === undefined ? {} : { requestId }) });
}
async function open(base64) {
  if (opened || disposed) return;
  opened = true;
  let passwordReported = false;
  try {
    if (typeof base64 !== 'string' || base64.length > 26666668 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw Error('invalid');
    const raw = atob(base64);
    if (!raw.length || raw.length > 20000000) throw Error('invalid');
    const data = new Uint8Array(raw.length);
    for (let index = 0; index < raw.length; index++) data[index] = raw.charCodeAt(index);
    loadingTask = pdfjs.getDocument({ data, isEvalSupported: false, enableXfa: false, useWasm: false, useWorkerFetch: false,
      isOffscreenCanvasSupported: false, isImageDecoderSupported: false, useSystemFonts: true,
      disableAutoFetch: true, disableRange: true, disableStream: true, stopAtErrors: true });
    loadingTask.onPassword = () => { passwordReported = true; fail('password'); release(); };
    const task = loadingTask;
    const loaded = await task.promise;
    if (disposed || task !== loadingTask) { await loaded.destroy(); return; }
    if (!Number.isInteger(loaded.numPages) || loaded.numPages < 1 || loaded.numPages > 50) { fail('pages'); release(); return; }
    const metadata = await loaded.getMetadata();
    if (disposed || task !== loadingTask) { await loaded.destroy(); return; }
    if (metadata?.info?.EncryptFilterName) { fail('password'); release(); return; }
    pdf = loaded;
    send({ type: 'document', pages: loaded.numPages });
  } catch (error) { if (!disposed && !passwordReported) fail(errorCode(error)); release(); }
}
async function renderPage(number, requestId, started) {
  if (!pdf || disposed || started !== revision) return;
  let page = null, canvas = null, task = null;
  try {
    if (!Number.isInteger(number) || number < 1 || number > pdf.numPages) { fail('page', requestId); return; }
    page = await pdf.getPage(number);
    if (disposed || started !== revision) return;
    const natural = page.getViewport({ scale: 1 });
    if (!(natural.width > 0 && natural.height > 0) || !Number.isFinite(natural.width * natural.height)) throw Error('invalid page');
    const scale = Math.min(1800 / natural.width, 2600 / natural.height, 3);
    const viewport = page.getViewport({ scale });
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width)); canvas.height = Math.max(1, Math.floor(viewport.height));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw Error('canvas unavailable');
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height);
    task = renderTask = page.render({ canvas, canvasContext: context, viewport, background: 'rgb(255,255,255)',
      annotationMode: pdfjs.AnnotationMode.DISABLE, intent: 'display' });
    await task.promise;
    if (disposed || started !== revision) return;
    let image = null, encoded = '';
    // Preserve detail first; reduce the bitmap only if compression alone is not enough.
    for (const reduction of [1, 0.75, 0.5]) {
      let target = canvas;
      if (reduction !== 1) {
        image = document.createElement('canvas'); image.width = Math.max(1, Math.floor(canvas.width * reduction)); image.height = Math.max(1, Math.floor(canvas.height * reduction));
        image.getContext('2d', { alpha: false }).drawImage(canvas, 0, 0, image.width, image.height); target = image;
      }
      try {
        for (const quality of [0.82, 0.65, 0.45]) {
          const dataUrl = target.toDataURL('image/jpeg', quality);
          if (!dataUrl.startsWith('data:image/jpeg;base64,')) throw Error('jpeg unavailable');
          const candidate = dataUrl.slice(23);
          const padding = candidate.endsWith('==') ? 2 : candidate.endsWith('=') ? 1 : 0;
          if (candidate.length * 3 / 4 - padding <= 2000000) { encoded = candidate; break; }
        }
        if (encoded) {
          if (!disposed && started === revision) send({ type: 'page', requestId, page: number, base64: encoded, width: target.width, height: target.height });
          return;
        }
      } finally { if (image) { image.width = 0; image.height = 0; image = null; } }
    }
    fail('large', requestId);
  } catch (error) {
    if (!disposed && started === revision && error?.name !== 'RenderingCancelledException') fail('render', requestId);
  } finally {
    if (renderTask === task) renderTask = null;
    if (canvas) { canvas.width = 0; canvas.height = 0; }
    try { page?.cleanup(); } catch {}
    if (pdf && !disposed && started === revision) { try { await pdf.cleanup(); } catch {} }
  }
}
function receive(event) {
  if (disposed || typeof event.data !== 'string' || event.data.length > 26668000) return;
  let message; try { message = JSON.parse(event.data); } catch { return; }
  if (!message || message.channel !== CHANNEL || message.id !== documentId || message.token !== bridgeToken) return;
  if (message.type === 'open') { void open(message.base64); }
  else if (message.type === 'render' && Number.isInteger(message.requestId) && message.requestId > latestRequest) {
    latestRequest = message.requestId; const started = ++revision; renderTask?.cancel();
    renderChain = renderChain.catch(() => {}).then(() => renderPage(message.page, message.requestId, started));
  } else if (message.type === 'cancel') { revision++; renderTask?.cancel(); }
  else if (message.type === 'dispose') dispose();
}
function dispose() {
  if (disposed) return;
  disposed = true; release();
  document.removeEventListener('message', receive); window.removeEventListener('message', receive);
  URL.revokeObjectURL(engineUrl); URL.revokeObjectURL(workerUrl);
}
document.addEventListener('message', receive); window.addEventListener('message', receive);
window.addEventListener('pagehide', dispose);
send({ type: 'ready' });
`;

export function buildSupplierCatalogPdfHtml(assets: PdfViewerAssets, documentId: string, token: string): string {
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' blob:; worker-src blob:; child-src blob:; style-src \'unsafe-inline\'; font-src blob: data:; img-src blob: data:; connect-src \'none\';">'
    + '<style>html,body{margin:0;background:#fff;overflow:hidden}</style></head><body><script type="module">'
    + 'const documentId=' + scriptString(documentId) + ',bridgeToken=' + scriptString(token) + ';'
    + 'let engineUrl=null,workerUrl=null;try{'
    + 'engineUrl=URL.createObjectURL(new Blob([' + scriptString(assets.engine) + '],{type:"text/javascript"}));'
    + 'workerUrl=URL.createObjectURL(new Blob([' + scriptString(assets.worker) + '],{type:"text/javascript"}));'
    + 'const pdfjs=await import(engineUrl);pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;'
    + PDF_RASTER_RUNTIME
    + '}catch(error){window.ReactNativeWebView.postMessage(JSON.stringify({channel:"supplier-catalog-pdf",id:documentId,token:bridgeToken,type:"error",code:"runtime"}));'
    + 'if(engineUrl)URL.revokeObjectURL(engineUrl);if(workerUrl)URL.revokeObjectURL(workerUrl);}</script></body></html>';
}
