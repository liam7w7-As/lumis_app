import { useEffect, useId, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { File, FileMode } from 'expo-file-system';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { loadPdfViewerAssets } from '../../lib/pdfViewerAssets';
import { buildSupplierCatalogPdfHtml, PDF_RASTER_ERRORS } from './pdfRasterHtml';
import { CATALOG_MEDIA_LIMITS, validCatalogJpeg } from './media';

export interface SupplierCatalogPdfRendererProps {
  document: { id: string; uri: string; name: string } | null;
  page: number | null;
  onDocument(pageCount: number): void;
  onPage(result: { page: number; base64: string; width: number; height: number }): void;
  onError(message: string): void;
}
const CHANNEL = 'supplier-catalog-pdf';
interface RendererSession {
  active: boolean; failed: boolean; opened: boolean; loaded: boolean; count: number; requestId: number;
  requested: number | null; pending: number | null; base64: string | null;
  openTimer: ReturnType<typeof setTimeout> | null; pageTimer: ReturnType<typeof setTimeout> | null;
}
function clearTimers(state: RendererSession) {
  if (state.openTimer) clearTimeout(state.openTimer);
  if (state.pageTimer) clearTimeout(state.pageTimer);
  state.openTimer = state.pageTimer = null;
}

/** Invisible, local-only worker. A key change releases the previous PDF/worker and all pending callbacks. */
export function SupplierCatalogPdfRenderer(props: SupplierCatalogPdfRendererProps) {
  return props.document ? <RasterDocument key={props.document.id} {...props} document={props.document} /> : null;
}
function RasterDocument({ document, page, onDocument, onPage, onError }: SupplierCatalogPdfRendererProps & { document: NonNullable<SupplierCatalogPdfRendererProps['document']> }) {
  // A document ID is immutable. Page and callback changes must never reopen its file.
  const [initial] = useState(document);
  const token = useId();
  const web = useRef<WebView>(null);
  const [source, setSource] = useState<{ html: string } | null>(null);
  const callbacks = useRef({ onDocument, onPage, onError });
  useEffect(() => { callbacks.current = { onDocument, onPage, onError }; }, [onDocument, onPage, onError]);
  const session = useRef<RendererSession>({ active: true, failed: false, opened: false, loaded: false, count: 0,
    requestId: 0, requested: null, pending: null, base64: null, openTimer: null, pageTimer: null });
  const post = (message: Record<string, unknown>) => web.current?.postMessage(JSON.stringify({ channel: CHANNEL, id: initial.id, token, ...message }));
  const fail = (message: string) => {
    const state = session.current;
    if (!state.active || state.failed) return;
    state.failed = true; state.base64 = null; state.pending = null; clearTimers(state);
    post({ type: 'dispose' }); callbacks.current.onError(message);
  };
  const requestPage = () => {
    const state = session.current, number = state.requested;
    if (!state.active || state.failed || !state.loaded || number === null || state.pending === number) return;
    if (!Number.isInteger(number) || number < 1 || number > state.count) { fail(PDF_RASTER_ERRORS.page); return; }
    state.requestId++; state.pending = number;
    if (state.pageTimer) clearTimeout(state.pageTimer);
    state.pageTimer = setTimeout(() => fail('La página está tardando demasiado. Vuelve a abrir el PDF o usa una copia más pequeña.'), 45000);
    post({ type: 'render', requestId: state.requestId, page: number });
  };

  useEffect(() => {
    const state = session.current;
    state.active = true;
    state.openTimer = setTimeout(() => {
      if (!state.active || state.failed) return;
      state.failed = true; state.base64 = null; clearTimers(state);
      web.current?.postMessage(JSON.stringify({ channel: CHANNEL, id: initial.id, token, type: 'dispose' }));
      callbacks.current.onError('El PDF está tardando demasiado en abrirse. Vuelve a intentarlo con una copia más pequeña.');
    }, 60000);
    void (async () => {
      try {
        if (!initial.id || initial.id.length > 160 || !initial.uri.startsWith('file://')) throw new Error('No se encontró la copia local del PDF. Selecciónalo de nuevo.');
        const file = new File(initial.uri);
        if (!file.exists || !file.size) throw new Error('La copia local del PDF no está disponible. Selecciónalo de nuevo.');
        if (file.size > CATALOG_MEDIA_LIMITS.pdfBytes) throw new Error('El PDF supera 20 MB. Divide el catálogo antes de escanearlo.');
        const handle = file.open(FileMode.ReadOnly);
        try {
          const header = Array.from(handle.readBytes(1024), byte => String.fromCharCode(byte)).join('');
          if (!/%PDF-\d\.\d/.test(header)) throw new Error('El archivo elegido no contiene un PDF válido.');
        } finally { handle.close(); }
        const [assets, base64] = await Promise.all([loadPdfViewerAssets(), file.base64()]);
        if (!state.active || state.failed) return;
        if (!base64 || base64.length > Math.ceil(CATALOG_MEDIA_LIMITS.pdfBytes / 3) * 4) throw new Error('El PDF está vacío o supera 20 MB.');
        state.base64 = base64;
        setSource({ html: buildSupplierCatalogPdfHtml(assets, initial.id, token) });
      } catch (cause) {
        if (state.active && !state.failed) {
          state.failed = true; state.base64 = null; clearTimers(state);
          callbacks.current.onError(cause instanceof Error ? cause.message : PDF_RASTER_ERRORS.invalid);
        }
      }
    })();
    const renderer = web;
    return () => {
      state.active = false; state.base64 = null; clearTimers(state);
      renderer.current?.postMessage(JSON.stringify({ channel: CHANNEL, id: initial.id, token, type: 'dispose' }));
    };
  }, [initial, token]);

  useEffect(() => {
    const state = session.current;
    state.requested = page;
    if (state.pending !== null) {
      state.pending = null; state.requestId++;
      if (state.pageTimer) clearTimeout(state.pageTimer);
      state.pageTimer = null;
      web.current?.postMessage(JSON.stringify({ channel: CHANNEL, id: initial.id, token, type: 'cancel' }));
    }
    // Readiness arrives via the bridge. The document handler uses the latest requested page.
    if (!state.active || state.failed || !state.loaded || page === null) return;
    if (!Number.isInteger(page) || page < 1 || page > state.count) {
      state.failed = true; clearTimers(state);
      web.current?.postMessage(JSON.stringify({ channel: CHANNEL, id: initial.id, token, type: 'dispose' }));
      callbacks.current.onError(PDF_RASTER_ERRORS.page); return;
    }
    state.requestId++; state.pending = page;
    state.pageTimer = setTimeout(() => {
      if (state.active && !state.failed) {
        state.failed = true; clearTimers(state);
        web.current?.postMessage(JSON.stringify({ channel: CHANNEL, id: initial.id, token, type: 'dispose' }));
        callbacks.current.onError('La página está tardando demasiado. Vuelve a abrir el PDF o usa una copia más pequeña.');
      }
    }, 45000);
    web.current?.postMessage(JSON.stringify({ channel: CHANNEL, id: initial.id, token, type: 'render', page, requestId: state.requestId }));
  }, [page, initial.id, token]);

  const message = (event: WebViewMessageEvent) => {
    const state = session.current, text = event.nativeEvent.data;
    if (!state.active || state.failed || typeof text !== 'string' || text.length > 2_670_000) return;
    let data: Record<string, unknown>;
    try { data = JSON.parse(text); } catch { return; }
    if (!data || data.channel !== CHANNEL || data.id !== initial.id || data.token !== token) return;
    if (data.type === 'ready' && !state.opened && state.base64) {
      state.opened = true; post({ type: 'open', base64: state.base64 }); state.base64 = null;
    } else if (data.type === 'document' && state.opened && !state.loaded) {
      if (!Number.isInteger(data.pages) || Number(data.pages) < 1 || Number(data.pages) > CATALOG_MEDIA_LIMITS.pages) { fail(PDF_RASTER_ERRORS.pages); return; }
      state.loaded = true; state.count = Number(data.pages);
      if (state.openTimer) clearTimeout(state.openTimer); state.openTimer = null;
      callbacks.current.onDocument(state.count); requestPage();
    } else if (data.type === 'page' && state.loaded && state.pending !== null && data.requestId === state.requestId && data.page === state.pending) {
      if (!Number.isInteger(data.width) || !Number.isInteger(data.height) || Number(data.width) < 1 || Number(data.width) > CATALOG_MEDIA_LIMITS.width
        || Number(data.height) < 1 || Number(data.height) > CATALOG_MEDIA_LIMITS.height || !validCatalogJpeg(data.base64)) { fail(PDF_RASTER_ERRORS.render); return; }
      if (state.pageTimer) clearTimeout(state.pageTimer); state.pageTimer = null; state.pending = null;
      callbacks.current.onPage({ page: Number(data.page), base64: data.base64, width: Number(data.width), height: Number(data.height) });
    } else if (data.type === 'error' && (data.requestId === undefined || data.requestId === state.requestId)) {
      fail(typeof data.code === 'string' ? PDF_RASTER_ERRORS[data.code] ?? PDF_RASTER_ERRORS.render : PDF_RASTER_ERRORS.render);
    }
  };
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.hidden}>
    {source && <WebView ref={web} source={source} onMessage={message}
      originWhitelist={['about:blank', 'data:*']} javaScriptEnabled domStorageEnabled={false}
      allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false}
      javaScriptCanOpenWindowsAutomatically={false} setSupportMultipleWindows={false} mixedContentMode="never"
      onShouldStartLoadWithRequest={request => request.url === 'about:blank' || request.url.startsWith('data:text/html')}
      onError={() => fail(PDF_RASTER_ERRORS.runtime)} onContentProcessDidTerminate={() => fail(PDF_RASTER_ERRORS.runtime)} onRenderProcessGone={() => fail(PDF_RASTER_ERRORS.runtime)}
      webviewDebuggingEnabled={false} forceDarkOn={false} setDisplayZoomControls={false} style={styles.web} />}
  </View>;
}
const styles = StyleSheet.create({ hidden: { position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden', top: 0, left: 0 }, web: { width: 1, height: 1 } });
