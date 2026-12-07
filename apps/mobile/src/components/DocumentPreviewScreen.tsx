import { TutorialTarget, TutorialHelpButton, useTutorialAvailability, withTutorial } from '../tutorials/TutorialElements';
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { generatePdfFile, assertPdfAvailable, type PreparedPdf } from '../lib/pdfFile';
import { feedback } from '../lib/feedback';
import { NoticeCard } from './NoticeCard';
import { PdfViewer } from './PdfViewer';
import { watchDocumentConfirmation, type DocumentConfirmation } from '../lib/documentConfirmation';

export type DocumentSource = { fileName: string; title: string; warnings: string[]; confirmation?: DocumentConfirmation } &
  ({ html: string; pdf?: never } | { pdf: PreparedPdf; html?: never });
type Action = 'print' | 'download' | 'share';
type PreparedDocument = { pdf: PreparedPdf; title: string; warnings: string[] };
function DocumentPreviewScreenContent({ loadDocument, headerAction, onBack }: {
  loadDocument: (token: string) => Promise<DocumentSource>;
  headerAction?: ReactNode;
  onBack?:()=>void;
}) {
  const { token } = useAuth();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [document, setDocument] = useState<PreparedDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [viewerRevision, setViewerRevision] = useState(0);
  const [busy, setBusy] = useState<Action | null>(null);
  const lock = useRef(false);
  const requestId = useRef(0);
  const focusEpoch = useRef(0);
  const focused = useRef(false);
  const latestDocument = useRef<PreparedDocument | null>(null);
  const needsConfirmation = useRef(false);
  const stopConfirmation = useRef<() => void>(() => {});
  const refreshOnConfirmation = useRef<() => void>(() => {});

  const load = useCallback(async function prepare(background = false): Promise<PreparedDocument | null> {
    const request = ++requestId.current;
    const retaining = background && !!latestDocument.current;
    stopConfirmation.current(); stopConfirmation.current = () => {};
    if (retaining) setUpdating(true);
    else { setLoading(true); setDocument(null); latestDocument.current = null; }
    setError(null); setRefreshError(null);
    try {
      if (!token) throw new Error('Inicia sesión para abrir este documento.');
      const source = await loadDocument(token);
      if (request !== requestId.current || !focused.current) return null;
      let confirmedDuringGeneration = false;
      stopConfirmation.current = watchDocumentConfirmation(source.confirmation, token, () => {
        if (request !== requestId.current || !focused.current) return;
        confirmedDuringGeneration = true;
        needsConfirmation.current = true;
        refreshOnConfirmation.current();
      });
      const pdf = source.pdf ?? await generatePdfFile(source.html, source.fileName);
      if (request !== requestId.current || !focused.current) return null;
      // A native sharing action can defer the observer. Do not publish/send a
      // provisional PDF if its number changed while this file was generating.
      if (confirmedDuringGeneration) return prepare(background);
      const prepared = { pdf, title: source.title, warnings: source.warnings };
      latestDocument.current = prepared; needsConfirmation.current = false;
      setViewerError(null); setDocument(prepared);
      return prepared;
    } catch (err) {
      if (request !== requestId.current || !focused.current) return null;
      const message = err instanceof Error ? err.message : 'No se pudo generar el documento.';
      if (retaining) setRefreshError(message); else setError(message);
      feedback.error(retaining ? 'No se pudo actualizar el PDF' : 'No se pudo abrir el documento', message);
      return null;
    } finally { if (request === requestId.current && focused.current) { setLoading(false); setUpdating(false); } }
  }, [token, loadDocument]);
  useLayoutEffect(() => {
    refreshOnConfirmation.current = () => { if (focused.current && !lock.current) void load(true); };
  }, [load]);
  useFocusEffect(useCallback(() => {
    focusEpoch.current++; focused.current = true; needsConfirmation.current = false; setBusy(null);
    void load();
    return () => { focused.current = false; focusEpoch.current++; requestId.current++; stopConfirmation.current(); };
  }, [load]));

  const action = async (kind: Action) => {
    if (!latestDocument.current || loading || updating || lock.current) return;
    lock.current = true; setBusy(kind);
    const epoch = focusEpoch.current;
    const current = () => focused.current && epoch === focusEpoch.current;
    let attemptedRefresh = false;
    const fresh = async () => {
      if (!needsConfirmation.current) return latestDocument.current;
      attemptedRefresh = true;
      return load(true);
    };
    try {
      let target = await fresh();
      if (!target || !current()) return;
      assertPdfAvailable(target.pdf);
      if (kind === 'print') await Print.printAsync({ uri: target.pdf.uri });
      else {
        if (!await Sharing.isAvailableAsync()) throw new Error('Compartir no está disponible en este dispositivo.');
        if (!current()) return;
        target = await fresh();
        if (!target || !current()) return;
        assertPdfAvailable(target.pdf);
        await Sharing.shareAsync(target.pdf.uri, { mimeType: 'application/pdf', UTI: '.pdf', dialogTitle: target.title });
      }
    } catch (err) {
      if (current()) feedback.error(kind === 'print' ? 'No se pudo imprimir' : 'No se pudo compartir',
        err instanceof Error ? err.message : 'Inténtalo de nuevo.');
    } finally {
      lock.current = false;
      if (current()) setBusy(null);
      if (focused.current && needsConfirmation.current && (!current() || !attemptedRefresh)) refreshOnConfirmation.current();
    }
  };
  const showViewerError = useCallback((uri: string, message: string) => {
    if (!focused.current || latestDocument.current?.pdf.uri !== uri) return;
    setViewerError(message);
    feedback.error('No se pudo mostrar la vista previa', message);
  }, []);
  const disabled = !document || loading || updating || busy !== null;
  useTutorialAvailability({ ready: !loading && !updating && !!document && !error && !viewerError });

  return <View style={[styles.root, { backgroundColor: colors.background }]}>
    <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
      <Pressable onPress={onBack ?? (() => router.back())} hitSlop={10} accessibilityLabel={onBack?'Volver al documento':'Volver'}>
        <Ionicons name="arrow-back" size={24} color={colors.text} />
      </Pressable>
      <Text style={[styles.title, { color: colors.text }]}>Vista previa</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>{headerAction}<TutorialHelpButton /><TutorialTarget id="print" ><Pressable onPress={() => { void action('print'); }} disabled={disabled} hitSlop={10} accessibilityLabel="Imprimir PDF">
        {busy === 'print' || updating ? <ActivityIndicator color={colors.primary} /> :
          <Ionicons name="print-outline" size={24} color={disabled ? colors.muted : colors.text} />}
      </Pressable></TutorialTarget></View>
    </View>
    {loading ? <View style={styles.center}>
      <ActivityIndicator size="large" color={colors.primary} />
      <Text style={[styles.hint, { color: colors.muted }]}>Generando PDF…</Text>
    </View> : error || !document ? <View style={styles.center}>
      <View style={styles.notice}><NoticeCard tone="error" title="No se pudo abrir el documento"
        message={error ?? 'Documento no encontrado'} action="Reintentar" onPress={() => { void load(); }} /></View>
    </View> : <>
      {refreshError && <View style={styles.warning}><NoticeCard tone="error" title="Actualiza la numeración del PDF"
        message={refreshError} action="Reintentar" onPress={() => { void load(true); }} /></View>}
      {!!document.warnings.length && <View style={styles.warning}>
        <Text style={[styles.hint, { color: colors.muted }]}>{document.warnings.join('\n')}</Text>
        <Pressable onPress={() => { void load(); }} accessibilityRole="button" style={styles.retry}>
          <Text style={{ color: colors.primary, fontFamily: 'Poppins-SemiBold' }}>Reintentar imágenes</Text>
        </Pressable>
      </View>}
      {viewerError ? <View style={styles.center}><View style={styles.notice}>
        <NoticeCard tone="error" title="El PDF está generado, pero no se pudo mostrar" message={viewerError}
          action="Reabrir visor" onPress={() => { setViewerError(null); setViewerRevision((value) => value + 1); }} />
      </View></View> : <TutorialTarget id="paper" style={{ flex: 1 }}><PdfViewer key={document.pdf.uri + ':' + viewerRevision} pdf={document.pdf} onError={message => showViewerError(document.pdf.uri, message)} /></TutorialTarget>}
    </>}
    <TutorialTarget id="share" ><View style={[styles.actions, { paddingBottom: insets.bottom + 10, borderColor: colors.border }]}>
      {(['download', 'share'] as const).map((kind) =>
        <Pressable key={kind} accessibilityRole="button" disabled={disabled}
          onPress={() => { void action(kind); }}
          style={[styles.action, { backgroundColor: colors.surface, opacity: disabled ? .5 : 1 }]}>
          {busy === kind ? <ActivityIndicator color={colors.primary} /> :
            <Ionicons name={kind === 'download' ? 'download-outline' : 'share-social-outline'} size={22} color={colors.primary} />}
          <Text style={[styles.actionText, { color: colors.text }]}>{kind === 'download' ? 'Descargar' : 'Compartir'}</Text>
        </Pressable>)}
    </View></TutorialTarget>
  </View>;
}
const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 12 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 19 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  hint: { fontSize: 12, fontFamily: 'Poppins' },
  notice: { width: '100%', maxWidth: 480, padding: 20 },
  warning: { paddingHorizontal: 16, paddingVertical: 8 },
  retry: { minHeight: 36, justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  action: { flex: 1, minHeight: 50, borderRadius: 16, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontFamily: 'Poppins-SemiBold', fontSize: 13 },
});

export const DocumentPreviewScreen = withTutorial(DocumentPreviewScreenContent, 'pdf');
