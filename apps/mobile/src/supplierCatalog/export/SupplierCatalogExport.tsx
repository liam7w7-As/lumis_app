import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View, type ScrollView } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Sharing from 'expo-sharing';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SupplierCatalog, SupplierCatalogItem } from '../../../../api/src/contracts/supplierCatalog';
import type { Business } from '../../lib/api';
import { mediaUrl, requestOnline } from '../../lib/api';
import { loadCatalogExportPhotos } from './photos';
import { useBusiness } from '../../context/BusinessContext';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../theme/ThemeContext';
import { FormModal } from '../../components/FormModal';
import { AppModal } from '../../components/AppModal';
import { PrimaryButton } from '../../components/PrimaryButton';
import { NoticeCard } from '../../components/NoticeCard';
import { PdfViewer } from '../../components/PdfViewer';
import { assertPdfAvailable, generatePdfFile, type PreparedPdf } from '../../lib/pdfFile';
import { loadDocFonts, loadDocImages } from '../../lib/docAssets';
import { documentBusiness } from '../../lib/documentBusiness';
import { feedback } from '../../lib/feedback';
import { buildSupplierCatalogExportHtml } from './html';
import { CATALOG_EXPORT_MAX_ITEMS, catalogExportFileName, catalogExportSearchKey, exportableCatalogItems, hasCatalogSalePrice, publicCatalogProducts } from './model';

export interface SupplierCatalogExportProps {
  automatic?: boolean; inline?: boolean; authorize?(): Promise<void>;
  visible: boolean; catalog: SupplierCatalog | null; items: readonly SupplierCatalogItem[]; onClose(): void;
}
const PAGE_SIZE = 20;

/** The authenticated company is the only branding source. Remembered login branding is never read. */
export function SupplierCatalogExport(props: SupplierCatalogExportProps) {
  const { token, user } = useAuth();
  const { business } = useBusiness();
  const { colors } = useTheme();
  if (!props.visible || !props.catalog) return null;
  if (!token || !user || !business || business.id !== user.businessId) return <FormModal inline={props.inline} visible title="Exportar catálogo" onClose={props.onClose} icon="document-text-outline">
    <Text style={[styles.body, { color: colors.muted }]}>Espera a que se carguen los datos de tu empresa para preparar el catálogo.</Text>
  </FormModal>;
  const identity = JSON.stringify([token, user.id, user.businessId, user.role, business.id, business.nombre, business.color_primario,
    business.logo_url, business.moneda, business.email, business.telefono, business.website, business.redes_sociales, business.direccion, business.ciudad,
    business.mostrar_facebook, business.mostrar_instagram, business.mostrar_tiktok, business.mostrar_linkedin, business.mostrar_website, business.mostrar_direccion,
    props.catalog.id, props.automatic ? null : props.catalog.version]);
  return <ExportSession key={identity} {...props} catalog={props.catalog} business={business} token={token} />;
}

function ExportSession({ catalog, items, business, token, onClose, automatic = false, inline = false, authorize }: SupplierCatalogExportProps & { catalog: SupplierCatalog; business: Business; token: string }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const eligible = useMemo(() => exportableCatalogItems(items, catalog.id), [items, catalog.id]);
  const [selected, setSelected] = useState(() => new Set(eligible.filter(item => automatic || hasCatalogSalePrice(item)).map(item => item.id)));
  const [title, setTitle] = useState('Catálogo de productos');
  const [includeUnpriced, setIncludeUnpriced] = useState(automatic);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [busy, setBusy] = useState<'share' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<{ pdf: PreparedPdf; warnings: boolean } | null>(null);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [viewerRevision, setViewerRevision] = useState(0);
  const resource = useRef({ active: true, locked: false, request: 0 });
  useEffect(() => { const state = resource.current; state.active = true; return () => { state.active = false; state.request++; }; }, []);
  const query = catalogExportSearchKey(search.trim());
  const scrollRef = useRef<ScrollView>(null), itemsTop = useRef(0);
  useLayoutEffect(() => { scrollRef.current?.scrollTo({ y: itemsTop.current, animated: false }); }, [page, query]);
  const results = useMemo(() => eligible.filter(item => !query || catalogExportSearchKey([item.name, item.sku, item.description, item.brand, item.origin, item.unit].join(' ')).includes(query)), [eligible, query]);
  const pageCount = Math.max(1, Math.ceil(results.length / PAGE_SIZE)), currentPage = Math.min(page, pageCount - 1);
  const selectedCount = eligible.filter(item => selected.has(item.id) && (hasCatalogSalePrice(item) || includeUnpriced)).length;
  const unpricedCount = eligible.filter(item => !hasCatalogSalePrice(item)).length;
  const currency = catalog.currency || business.moneda || 'Bs.';
  const close = () => { resource.current.request++; onClose(); };
  const toggle = (id: string) => setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const toggleUnpriced = (value: boolean) => {
    setIncludeUnpriced(value);
    setSelected(current => { const next = new Set(current); eligible.filter(item => !hasCatalogSalePrice(item)).forEach(item => { if (value) next.add(item.id); else next.delete(item.id); }); return next; });
  };
  const generate = useCallback(async () => {
    const state = resource.current;
    if (!state.active || state.locked) return;
    state.locked = true; const request = ++state.request;
    setGenerating(true); setError(null); setViewerError(null);
    const active = () => state.active && state.request === request;
    try {
      if (authorize) await authorize();
      if (!active()) return;
      const options = automatic ? { includeUnpriced: true } : { selectedIds: selected, includeUnpriced };
      // Validate the selection before downloading any protected product photos.
      publicCatalogProducts(items, catalog.id, options);
      const photos = await loadCatalogExportPhotos(items.filter(item => item.catalogId === catalog.id && item.active !== false
        && (automatic || selected.has(item.id)) && (hasCatalogSalePrice(item) || options.includeUnpriced)),
      async path => (await requestOnline<{ base64: string; version: string }>(path, { token, timeoutMs: 10000 })).data, active);
      const products = publicCatalogProducts(items, catalog.id, { ...options, photos });
      const date = new Date();
      const [fonts, images] = await Promise.all([loadDocFonts(), loadDocImages({ token, logoUrl: mediaUrl(business.logo_url), includeSeal: false })]);
      if (!active()) return;
      if (automatic && business.logo_url && !images.logo) throw new Error('No se pudo cargar el logo de tu empresa. Reintenta la generación.');
      const html = buildSupplierCatalogExportHtml({ title, business: documentBusiness(business), products, currency, date, revision: catalog.listRevision ?? 0, fonts, images });
      const pdf = await generatePdfFile(html, catalogExportFileName(business.nombre, date), { width: 595, height: 842 });
      if (!active()) return;
      setPrepared({ pdf, warnings: images.warnings.length > 0 });
    } catch (problem) {
      if (active()) { const message = problem instanceof Error ? problem.message : 'No se pudo preparar el catálogo. Vuelve a intentarlo.'; setError(message); feedback.error('No se pudo generar el catálogo', message); }
    } finally {
      state.locked = false;
      if (active()) setGenerating(false);
    }
  }, [authorize, automatic, business, catalog.id, catalog.listRevision, currency, includeUnpriced, items, selected, title, token]);
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!automatic || !eligible.length || autoStarted.current) return;
    const timer = setTimeout(() => {
      autoStarted.current = true;
      void generate();
    }, 0);
    return () => clearTimeout(timer);
  }, [automatic, eligible.length, generate]);
  const action = async (kind: 'share' | 'save') => {
    const state = resource.current;
    if (!prepared || !state.active || state.locked) return;
    state.locked = true; const request = ++state.request; setBusy(kind);
    const active = () => state.active && state.request === request;
    try {
      if (authorize) await authorize();
      if (!active()) return;
      assertPdfAvailable(prepared.pdf);
      if (!await Sharing.isAvailableAsync()) throw new Error('Compartir y guardar archivos no está disponible en este dispositivo.');
      if (!active()) return;
      // Same behavior as DocumentPreviewScreen: the system sheet also offers Save to Files/Drive.
      await Sharing.shareAsync(prepared.pdf.uri, { mimeType: 'application/pdf', UTI: '.pdf', dialogTitle: kind === 'save' ? 'Guardar catálogo PDF' : 'Compartir catálogo PDF' });
    } catch (problem) {
      if (active()) feedback.error(kind === 'save' ? 'No se pudo guardar' : 'No se pudo compartir', problem instanceof Error ? problem.message : 'Vuelve a intentarlo.');
    } finally { state.locked = false; if (active()) setBusy(null); }
  };
  const control = (label: string, onPress: () => void, disabled = false) => <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[styles.control, { borderColor: colors.border, opacity: disabled ? 0.45 : 1 }]}><Text style={[styles.controlText, { color: colors.primary }]}>{label}</Text></Pressable>;

  if (inline && prepared) return <PrimaryButton title="Compartir PDF" icon="share-outline" onPress={() => { void action('share'); }} disabled={busy !== null} />;
  return <>
    {automatic && <FormModal inline={inline} visible={!prepared} title="Generar catálogo PDF" icon="document-text-outline" onClose={close}>
      {error ? <NoticeCard tone="error" title="El catálogo está guardado" message={error} action="Reintentar PDF" onPress={() => { void generate(); }} />
        : <View style={styles.controls} accessibilityRole="progressbar"><ActivityIndicator color={colors.primary} />
          <Text style={[styles.body, { color: colors.muted }]}>Preparando el PDF con la marca de {business.nombre}…</Text></View>}
    </FormModal>}
    {!automatic && <FormModal visible={!prepared} title="Exportar catálogo" icon="document-text-outline" scrollRef={scrollRef} onClose={close}
      footer={<PrimaryButton title={`Generar PDF · ${selectedCount}`} onPress={() => { void generate(); }} loading={generating}
        disabled={!selectedCount || selectedCount > CATALOG_EXPORT_MAX_ITEMS || !title.trim()} icon="document-text-outline" />}>
      <Text style={[styles.body, { color: colors.muted }]}>Selecciona los artículos que compartirás con la marca de {business.nombre}.</Text>
      {error && <NoticeCard tone="error" title="No se pudo generar el PDF" message={error} action="Reintentar" onPress={() => { void generate(); }} />}
      <View style={styles.field}><Text style={[styles.label, { color: colors.muted }]}>Título del documento</Text>
        <TextInput value={title} onChangeText={setTitle} maxLength={100} accessibilityLabel="Título del catálogo" editable={!generating}
          style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]} />
      </View>
      {!!unpricedCount && <View style={[styles.option, { borderColor: colors.border }]}><View style={{ flex: 1 }}>
        <Text style={[styles.subtitle, { color: colors.text }]}>Incluir artículos sin precio</Text>
        <Text style={[styles.body, { color: colors.muted }]}>Se mostrarán como «Consultar precio».</Text>
      </View><Switch accessibilityLabel="Incluir artículos sin precio" value={includeUnpriced} onValueChange={toggleUnpriced} disabled={generating} trackColor={{ true: colors.primary }} /></View>}
      <TextInput value={search} onChangeText={text => { setSearch(text); setPage(0); }} placeholder="Buscar artículo o código" accessibilityLabel="Buscar artículos del catálogo" editable={!generating}
        placeholderTextColor={colors.muted} style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]} />
      <View style={styles.controls}>{control('Seleccionar resultados', () => setSelected(current => new Set([...current, ...results.filter(item => hasCatalogSalePrice(item) || includeUnpriced).map(item => item.id)])), generating)}
        {control('Quitar selección', () => setSelected(new Set()), generating)}</View>
      <Text onLayout={event => { itemsTop.current = event.nativeEvent.layout.y; }} style={[styles.body, { color: selectedCount > CATALOG_EXPORT_MAX_ITEMS ? colors.error : colors.muted }]}>{selectedCount} seleccionados de {eligible.length}{selectedCount > CATALOG_EXPORT_MAX_ITEMS ? '. Selecciona hasta 2000 artículos por PDF.' : ''}</Text>
      {!results.length && <Text style={[styles.body, { color: colors.muted }]}>{eligible.length ? 'No hay artículos que coincidan con la búsqueda.' : 'Este catálogo no tiene artículos disponibles para exportar.'}</Text>}
      {results.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map(item => {
        const unavailable = !hasCatalogSalePrice(item) && !includeUnpriced;
        return <Pressable key={item.id} accessibilityRole="checkbox" accessibilityState={{ checked: selected.has(item.id) && !unavailable, disabled: unavailable || generating }}
          accessibilityLabel={`Exportar ${item.name}`} disabled={unavailable || generating} onPress={() => toggle(item.id)}
          style={[styles.item, { borderColor: colors.border, backgroundColor: colors.background, opacity: unavailable ? .55 : 1 }]}>
          <Ionicons name={selected.has(item.id) && !unavailable ? 'checkbox' : 'square-outline'} size={24} color={colors.primary} />
          <View style={{ flex: 1 }}><Text numberOfLines={2} style={[styles.subtitle, { color: colors.text }]}>{item.name}</Text>
            {!!item.sku && <Text style={[styles.body, { color: colors.muted }]}>{item.sku}</Text>}
            <Text style={[styles.body, { color: colors.text }]}>{hasCatalogSalePrice(item) ? `${currency} ${item.salePrice!.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : includeUnpriced ? 'Consultar precio' : 'Sin precio de venta'}</Text>
          </View>
        </Pressable>;
      })}
      {pageCount > 1 && <View style={styles.controls}>
        {control('Anterior', () => setPage(currentPage - 1), generating || currentPage === 0)}
        <Text style={[styles.label, { color: colors.muted }]}>{currentPage + 1} / {pageCount}</Text>
        {control('Siguiente', () => setPage(currentPage + 1), generating || currentPage + 1 >= pageCount)}
      </View>}
    </FormModal>}
    <AppModal visible={!!prepared} onRequestClose={close}>
      <View style={[styles.preview, { backgroundColor: colors.background, paddingTop: insets.top + 8, paddingBottom: insets.bottom }]}>
        <View style={styles.previewHeader}>
          <Pressable accessibilityRole="button" accessibilityLabel={automatic ? 'Volver al asistente' : 'Volver a la selección'} disabled={busy !== null} onPress={() => { if (automatic) close(); else { setPrepared(null); setViewerError(null); } }} style={styles.iconButton}><Ionicons name="arrow-back" size={24} color={colors.text} /></Pressable>
          <Text style={[styles.previewTitle, { color: colors.text }]}>Catálogo PDF</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Cerrar catálogo PDF" onPress={close} style={styles.iconButton}><Ionicons name="close" size={24} color={colors.text} /></Pressable>
        </View>
        {prepared?.warnings && <View style={styles.warning}><Text style={[styles.body, { color: colors.muted }]}>No se pudieron cargar el logo o algunos iconos. {automatic ? 'Puedes volver al asistente para generarlo otra vez.' : 'Puedes volver a la selección y generar el PDF de nuevo.'}</Text></View>}
        {prepared && (viewerError ? <View style={styles.viewerError}><NoticeCard tone="error" title="El PDF está listo" message={viewerError} action="Reabrir visor" onPress={() => { setViewerError(null); setViewerRevision(value => value + 1); }} /></View>
          : <PdfViewer key={prepared.pdf.uri + ':' + viewerRevision} pdf={prepared.pdf} onError={message => { if (resource.current.active) { setViewerError(message); feedback.error('No se pudo mostrar la vista previa', message); } }} />)}
        <View style={[styles.previewActions, { borderColor: colors.border }]}>{(['save', 'share'] as const).map(kind => <Pressable key={kind} accessibilityRole="button" disabled={!prepared || busy !== null}
          onPress={() => { void action(kind); }} style={[styles.previewAction, { backgroundColor: colors.surface, opacity: busy && busy !== kind ? .5 : 1 }]}>
          {busy === kind ? <ActivityIndicator color={colors.primary} /> : <Ionicons name={kind === 'save' ? 'download-outline' : 'share-social-outline'} size={22} color={colors.primary} />}
          <Text style={[styles.controlText, { color: colors.text }]}>{kind === 'save' ? 'Guardar' : 'Compartir'}</Text>
        </Pressable>)}</View>
      </View>
    </AppModal>
  </>;
}

const styles = StyleSheet.create({
  body: { fontFamily: 'Poppins', fontSize: 12, lineHeight: 19 }, label: { fontFamily: 'Poppins', fontSize: 11, lineHeight: 18 },
  subtitle: { fontFamily: 'Poppins-SemiBold', fontSize: 13, lineHeight: 21 }, field: { gap: 6 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Poppins', fontSize: 13 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderWidth: 1, borderRadius: 14 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  control: { minHeight: 44, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, justifyContent: 'center', alignItems: 'center' },
  controlText: { fontFamily: 'Poppins-SemiBold', fontSize: 12, lineHeight: 19, textAlign: 'center' },
  item: { flexDirection: 'row', alignItems: 'center', minHeight: 68, gap: 10, borderWidth: 1, borderRadius: 14, padding: 12 },
  preview: { flex: 1 }, previewHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 8 },
  previewTitle: { flex: 1, textAlign: 'center', fontFamily: 'Poppins-SemiBold', fontSize: 17 }, iconButton: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  warning: { paddingHorizontal: 16, paddingVertical: 8 }, viewerError: { flex: 1, justifyContent: 'center', padding: 20 },
  previewActions: { flexDirection: 'row', gap: 12, borderTopWidth: StyleSheet.hairlineWidth, padding: 12 },
  previewAction: { flex: 1, minHeight: 50, borderRadius: 16, flexDirection: 'row', gap: 8, justifyContent: 'center', alignItems: 'center' },
});
