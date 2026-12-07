import { useReceptionHost, useReceptionStyles } from './ReceptionHost';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { buildPdfViewerHtml } from '../../../mobile/src/lib/pdfViewerHtml';
import { prepareCatalogPdfViewer, shareCatalogPdf, type CatalogPdfDocument } from '../lib/catalogPdfFile';
import { Button, colors, describeError, Notice } from './ReceptionScreens';
import { fonts } from './designTokens';

const viewerError = 'No se pudo mostrar el PDF. Puedes reintentar o descargar el archivo.';

function PdfCanvas({ document, onRetry, scale }: { document: CatalogPdfDocument; onRetry(): void; scale: number }) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const web = useRef<WebView>(null);
  const [source, setSource] = useState<{ html: string }>();
  const [rendered, setRendered] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    void prepareCatalogPdfViewer().then(assets => {
      if (active) setSource({ html: buildPdfViewerHtml(assets, false) });
    }).catch(() => { if (active) setError(viewerError); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (rendered || error) return;
    const timer = setTimeout(() => setError(viewerError), 45000);
    return () => clearTimeout(timer);
  }, [rendered, error]);

  function message(event: WebViewMessageEvent) {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'ready') {
        web.current?.postMessage(JSON.stringify({ type: 'open', id: document.uri, base64: document.base64 }));
      } else if (data.type === 'rendered' && data.id === document.uri) setRendered(true);
      else if (data.type === 'error') setError(viewerError);
    } catch { /* Solo se admiten los mensajes del protocolo del visor. */ }
  }

  if (error) return <View style={styles.failure}>
    <Notice message={error} scale={scale} />
    <Button label="Reintentar" tone="secondary" scale={scale} onPress={onRetry} />
  </View>;

  return <View style={styles.viewer}>
    {source && <WebView ref={web} source={source} onMessage={message} originWhitelist={['*']}
      javaScriptEnabled domStorageEnabled={false} allowFileAccess={false}
      allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false}
      javaScriptCanOpenWindowsAutomatically={false} setSupportMultipleWindows={false}
      onShouldStartLoadWithRequest={request => request.url === 'about:blank' || request.url.startsWith('data:text/html')}
      onError={() => setError(viewerError)} onContentProcessDidTerminate={() => setError(viewerError)}
      onRenderProcessGone={() => setError(viewerError)} forceDarkOn={false} setDisplayZoomControls={false} />}
    {!rendered && <View pointerEvents="none" style={styles.loading} accessibilityLiveRegion="polite">
      <ActivityIndicator color={colors.accent} size="large" />
      <Text style={[styles.hint, { fontSize: 16 * scale }]}>Abriendo el PDF…</Text>
    </View>}
  </View>;
}

export function CatalogPdfPreview({ document, onBack, scale = 1, onDownload = shareCatalogPdf }: {
  document: CatalogPdfDocument;
  onBack(): void;
  scale?: number;
  onDownload?(document: CatalogPdfDocument): Promise<boolean>;
}) {
  const styles = useReceptionStyles(baseStyles);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string }>();
  const busy = useRef(false);

  async function download() {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setNotice(undefined);
    try {
      const saved = await onDownload(document);
      if (saved) setNotice({ error: false, text: 'Archivo PDF preparado.' });
    } catch (failure) {
      setNotice({ error: true, text: describeError(failure, 'No se pudo guardar el PDF.') });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return <SafeAreaView style={styles.screen}>
    <View style={styles.toolbar}>
      <View style={styles.action}><Button label="Volver" icon="arrow-back" onPress={onBack} tone="secondary" scale={scale} /></View>
      <View style={styles.action}><Button label="Descargar PDF" icon="download-outline" onPress={() => void download()} busy={saving} scale={scale} /></View>
    </View>
    {!!notice && <View style={styles.notice}><Notice message={notice.text} tone={notice.error ? 'error' : 'success'} scale={scale} /></View>}
    <PdfCanvas key={`${document.uri}:${attempt}`} document={document} onRetry={() => setAttempt(previous => previous + 1)} scale={scale} />
  </SafeAreaView>;
}

const baseStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  viewer: { flex: 1 },
  loading: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, justifyContent: 'center', alignItems: 'center', gap: 12, backgroundColor: colors.background },
  hint: { color: colors.muted, fontFamily: fonts.regular },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, padding: 12, backgroundColor: colors.surface },
  action: { flexGrow: 1, flexBasis: 130 },
  notice: { paddingHorizontal: 12, paddingTop: 8 },
  failure: { flex: 1, justifyContent: 'center', padding: 24, gap: 16 },
});
