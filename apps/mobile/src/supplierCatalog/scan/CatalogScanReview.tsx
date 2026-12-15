import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View, type ScrollView } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { FormModal } from '../../components/FormModal';
import { PrimaryButton } from '../../components/PrimaryButton';
import { feedback } from '../../lib/feedback';
import { useTheme } from '../../theme/ThemeContext';
import { IMPORT_FIELDS, type ImportField } from '../import/model';
import type { CatalogScanPage, CatalogScanReviewProps, CatalogScanRow } from './types';

const ROWS_PER_PAGE = 20, SHEETS_PER_PAGE = 6;
const fieldLimits: Record<ImportField, number> = { name: 150, sku: 80, description: 1000, unit: 20, brand: 100, origin: 100, supplierPrice: 24, salePrice: 24 };
const pageStatus: Record<CatalogScanPage['status'], string> = { queued: 'Lista para leer', reading: 'Leyendo…', ready: 'Leída', error: 'Revisar página' };

/** Persistence and requests belong to the reader; this view reviews its current draft. */
export function CatalogScanReview(props: CatalogScanReviewProps) {
  const { visible, pdfOnly = false, title, pages, rows, issues, ready, busy, reading, canRead, canSave, disabled, statusText, error, quotaText,
    onPdf, onImages, onRead, onRetry, onRemove, onToggle, onEdit, onSave, onClose, onDiscard, onCancel, hasDraft, recovery = false, onRecover,
    pdfProgress, onContinuePdf, onFinishPdf } = props;
  const { colors } = useTheme();
  const [rowPage, setRowPage] = useState(0), [sheetPage, setSheetPage] = useState(0);
  const [editDraft, setEditing] = useState<CatalogScanRow | null>(null);
  const [applying, setApplying] = useState(false);
  const applyingRef = useRef(false), alive = useRef(true);
  const scrollRef = useRef<ScrollView>(null), reviewTop = useRef(0), sheetsTop = useRef(0);
  useLayoutEffect(() => { scrollRef.current?.scrollTo({ y: reviewTop.current, animated: false }); }, [rowPage]);
  useLayoutEffect(() => { scrollRef.current?.scrollTo({ y: sheetsTop.current, animated: false }); }, [sheetPage]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const editing = visible && editDraft && rows.some(row => row.id === editDraft.id) ? editDraft : null;
  const locked = disabled || !ready || busy || reading;
  const canDiscard = !disabled && !busy && !reading && (ready || recovery);
  const rowPages = Math.max(1, Math.ceil(rows.length / ROWS_PER_PAGE)), sheetPages = Math.max(1, Math.ceil(pages.length / SHEETS_PER_PAGE));
  const currentRows = Math.min(rowPage, rowPages - 1), currentSheets = Math.min(sheetPage, sheetPages - 1);
  const issuesByRow = useMemo(() => {
    const result = new Map<string, string[]>();
    issues.forEach(issue => { const messages = result.get(issue.rowId) ?? []; messages.push(issue.message); result.set(issue.rowId, messages); });
    return result;
  }, [issues]);
  const pagesById = useMemo(() => new Map(pages.map(page => [page.id, page])), [pages]);
  const countsByPage = useMemo(() => {
    const result = new Map<string, number>(); rows.forEach(row => result.set(row.pageId, (result.get(row.pageId) ?? 0) + 1)); return result;
  }, [rows]);
  const selected = rows.filter(row => row.included).length, invalidRows = rows.filter(row => row.included && issuesByRow.has(row.id));
  const pageName = (pageId: string) => { const source = pagesById.get(pageId); return source ? `${source.sourceType === 'pdf' ? 'Hoja' : 'Foto'} ${source.pageNumber}` : 'Hoja'; };
  const removePage = (page: CatalogScanPage) => {
    if (locked) return;
    feedback.warning('Quitar página', `Se quitará «${page.name}», ${pageName(page.id).toLowerCase()}, y sus artículos de este borrador. Los artículos ya guardados en tu catálogo se conservarán.`, [
      { text: 'Conservar', style: 'cancel' }, { text: 'Quitar página', style: 'destructive', onPress: () => onRemove(page.id) },
    ]);
  };
  const discard = () => {
    if (!canDiscard) return;
    feedback.warning('Descartar este escaneo', 'Se quitarán las páginas y los artículos de este borrador. Los artículos que ya guardaste en el catálogo se conservarán.', [
      { text: 'Conservar', style: 'cancel' }, { text: 'Descartar borrador', style: 'destructive', onPress: () => {
        if (!alive.current) return;
        setEditing(null); setRowPage(0); setSheetPage(0); onDiscard();
      } },
    ]);
  };
  const applyEditing = async () => {
    if (locked || applyingRef.current || !alive.current || !editing || !rows.some(row => row.id === editing.id)) return;
    applyingRef.current = true; setApplying(true);
    try { await onEdit(editing.id, editing.values); if (alive.current) setEditing(null); }
    catch (problem) { if (alive.current) feedback.error('No se pudieron aplicar los cambios', problem instanceof Error ? problem.message : 'Vuelve a intentarlo. Los campos siguen disponibles.'); }
    finally { applyingRef.current = false; if (alive.current) setApplying(false); }
  };
  const iconButton = (label: string, icon: keyof typeof Ionicons.glyphMap, onPress: () => void, inactive = false) => <Pressable
    accessibilityRole="button" accessibilityLabel={label} disabled={inactive} onPress={() => { if (!inactive) onPress(); }}
    style={[styles.iconButton, { borderColor: colors.border, opacity: inactive ? 0.35 : 1 }]}><Ionicons name={icon} size={21} color={colors.primary} /></Pressable>;
  const pagination = (kind: 'artículos' | 'páginas', current: number, total: number, choose: (page: number) => void) => <View style={styles.pagination}>
    {iconButton(`Primer grupo de ${kind}`, 'play-back-outline', () => choose(0), current === 0)}
    {iconButton(`Anterior grupo de ${kind}`, 'chevron-back', () => choose(current - 1), current === 0)}
    <Text style={[styles.caption, styles.center, { color: colors.muted }]}>{current + 1} / {total}</Text>
    {iconButton(`Siguiente grupo de ${kind}`, 'chevron-forward', () => choose(current + 1), current + 1 >= total)}
    {iconButton(`Último grupo de ${kind}`, 'play-forward-outline', () => choose(total - 1), current + 1 >= total)}
  </View>;
  const footer = <>
    {!!rows.length && <Text style={[styles.caption, { color: colors.muted, textAlign: 'center' }]}>{selected} de {rows.length} {rows.length === 1 ? 'artículo seleccionado' : 'artículos seleccionados'}</Text>}
    {reading || pdfProgress && !pdfProgress.paused ? <Pressable accessibilityRole="button" accessibilityLabel="Pausar lectura" onPress={onCancel}
      style={[styles.outlineButton, { borderColor: colors.primary }]}><Ionicons name="pause-outline" size={20} color={colors.primary} /><Text style={[styles.actionText, { color: colors.primary }]}>Pausar lectura</Text></Pressable>
      : !!pages.length && <Pressable accessibilityRole="button" accessibilityLabel="Leer páginas" disabled={locked || !canRead} onPress={() => { if (!locked && canRead) onRead(); }}
        style={[styles.outlineButton, { borderColor: colors.primary, opacity: locked || !canRead ? 0.4 : 1 }]}><Ionicons name="sparkles-outline" size={20} color={colors.primary} /><Text style={[styles.actionText, { color: colors.primary }]}>Leer páginas</Text></Pressable>}
    {pdfProgress?.paused && <>
      {!pages.some(page => page.status !== 'ready') && <PrimaryButton title="Continuar con el siguiente bloque" disabled={locked} onPress={() => { if (!locked) onContinuePdf?.(); }} />}
      {!!rows.length && <Pressable accessibilityRole="button" accessibilityLabel="Finalizar con lo leído" disabled={locked} style={styles.outlineButton}
        onPress={() => { if (locked) return; const from = Math.min(pdfProgress.current, ...pages.filter(page => page.status !== 'ready' && page.sourceType === 'pdf').map(page => page.pageNumber)); feedback.warning('Finalizar esta parte', `Solo se guardarán los artículos de las páginas completadas. Las páginas desde la ${from} no se analizarán ahora. Tu PDF original se conserva.`, [
          { text: 'Seguir leyendo', style: 'cancel' }, { text: 'Finalizar esta parte', onPress: () => onFinishPdf?.() },
        ]); }}><Text style={[styles.caption, { color: colors.muted }]}>Finalizar con lo leído</Text></Pressable>}
    </>}
    <PrimaryButton title={pdfOnly ? 'Elegir proveedor' : 'Guardar artículos'} icon="checkmark" disabled={locked || !canSave} onPress={() => { if (!locked && canSave) onSave(); }} />
    {!!(hasDraft || recovery || pages.length || rows.length) && !reading && <Pressable accessibilityRole="button" accessibilityLabel="Descartar borrador de escaneo" disabled={!canDiscard}
      onPress={discard} style={styles.discard}><Text style={[styles.caption, { color: canDiscard ? colors.error : colors.muted }]}>Descartar borrador</Text></Pressable>}
  </>;
  return <>
    <FormModal inline={props.inline} visible={visible && (!props.inline || !editing)} title={title} icon="scan-outline" scrollRef={scrollRef} onClose={() => { if (!applyingRef.current) { setEditing(null); onClose(); } }} footer={footer}>
      <View style={styles.internet}><Ionicons name="cloud-outline" size={17} color={colors.muted} /><Text style={[styles.caption, { color: colors.muted }]}>La lectura necesita internet.</Text></View>
      {!!quotaText && <Text style={[styles.caption, { color: colors.muted }]}>{quotaText}</Text>}
      {!!pdfProgress && <Text style={[styles.caption, { color: colors.muted }]}>Lectura por bloques de hasta 10 páginas con contenido. Puedes pausar y continuar desde este teléfono.</Text>}
      {!ready && <ActivityIndicator accessibilityLabel="Recuperando escaneo guardado" color={colors.primary} />}
      {(busy || reading || !!statusText) && <View accessibilityRole="progressbar" style={[styles.notice, { backgroundColor: colors.background, borderColor: colors.border }]}>
        {(busy || reading) && <ActivityIndicator color={colors.primary} />}<Text style={[styles.body, { color: colors.text }]}>{statusText || (reading ? 'Leyendo tus páginas…' : 'Preparando páginas…')}</Text>
      </View>}
      {!!error && <View accessibilityRole="alert" style={[styles.notice, { backgroundColor: colors.error + '0d', borderColor: colors.error }]}>
        <Ionicons name="alert-circle-outline" size={21} color={colors.error} /><Text style={[styles.body, { color: colors.error }]}>{error}</Text></View>}
      {recovery && onRecover && <Pressable accessibilityRole="button" accessibilityLabel="Reintentar abrir el borrador" disabled={disabled || busy}
        onPress={() => { if (!disabled && !busy) onRecover(); }} style={[styles.outlineButton, { borderColor: colors.primary }]}>
        <Ionicons name="refresh-outline" size={20} color={colors.primary} /><Text style={[styles.actionText, { color: colors.primary }]}>Reintentar abrir el borrador</Text></Pressable>}
      <View style={styles.sources}>
        {([['PDF', 'document-text-outline', onPdf], ['Galería', 'images-outline', () => onImages('library')], ['Cámara', 'camera-outline', () => onImages('camera')]] as [string, keyof typeof Ionicons.glyphMap, () => void][])
          .filter(([label]) => !pdfOnly || label === 'PDF')
          .map(([label, icon, action]) => <Pressable key={label} accessibilityRole="button" accessibilityLabel={`Añadir ${label}`} disabled={locked || !!pdfProgress && label !== 'PDF'} onPress={() => { if (!locked && (!pdfProgress || label === 'PDF')) action(); }}
            style={[styles.source, { borderColor: colors.primary, backgroundColor: colors.primary + '0d', opacity: locked || !!pdfProgress && label !== 'PDF' ? 0.4 : 1 }]}>
            <Ionicons name={icon} size={23} color={colors.primary} /><Text style={[styles.actionText, { color: colors.primary }]}>{label}</Text></Pressable>)}
      </View>
      {!!pages.length && <>
        <Text accessibilityRole="header" onLayout={event => { sheetsTop.current = event.nativeEvent.layout.y; }} style={[styles.heading, { color: colors.text }]}>Páginas ({pages.length})</Text>
        {sheetPages > 1 && pagination('páginas', currentSheets, sheetPages, setSheetPage)}
        {pages.slice(currentSheets * SHEETS_PER_PAGE, (currentSheets + 1) * SHEETS_PER_PAGE).map(page => <View key={page.id}
          style={[styles.pageCard, { backgroundColor: colors.background, borderColor: page.status === 'error' ? colors.error : colors.border }]}>
          <View style={styles.pageMain}>
            {!!page.uri && <Image source={{ uri: page.uri }} resizeMode="contain" accessibilityLabel={`Miniatura de ${pageName(page.id).toLowerCase()}`}
              style={[styles.thumbnail, { backgroundColor: colors.surface }]} />}
            <View style={styles.grow}><Text numberOfLines={2} style={[styles.subtitle, { color: colors.text }]}>{page.name}</Text>
              <Text style={[styles.caption, { color: colors.muted }]}>{pageName(page.id)} · {pageStatus[page.status]}</Text>
              {page.status === 'ready' && <Text style={[styles.caption, { color: colors.muted }]}>{countsByPage.get(page.id) ?? 0} artículos detectados</Text>}</View>
            {page.status === 'reading' ? <ActivityIndicator accessibilityLabel={`Leyendo ${pageName(page.id).toLowerCase()}`} color={colors.primary} />
              : page.status === 'ready' ? <Ionicons name="checkmark-circle" size={23} color={colors.primary} /> : null}
            {iconButton(`Quitar ${pageName(page.id).toLowerCase()} de ${page.name}`, 'close-outline', () => removePage(page), locked)}
          </View>
          {!!page.error && <Text accessibilityRole="alert" style={[styles.body, { color: colors.error }]}>{page.error}</Text>}
          {page.warnings.map((warning, index) => <Text key={index} style={[styles.caption, { color: colors.muted }]}>{warning}</Text>)}
          {page.status === 'error' && <Pressable accessibilityRole="button" accessibilityLabel={`Reintentar ${pageName(page.id).toLowerCase()} de ${page.name}`} disabled={locked}
            onPress={() => { if (!locked) onRetry(page.id); }} style={[styles.smallButton, { borderColor: colors.primary, opacity: locked ? 0.4 : 1 }]}>
            <Ionicons name="refresh-outline" size={18} color={colors.primary} /><Text style={[styles.actionText, { color: colors.primary }]}>Reintentar página</Text></Pressable>}
        </View>)}
      </>}
      {!!rows.length && <>
        <View onLayout={event => { reviewTop.current = event.nativeEvent.layout.y; }} style={styles.reviewHeading}><Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Revisar artículos</Text>
          <Text style={[styles.caption, { color: colors.muted }]}>{currentRows * ROWS_PER_PAGE + 1}–{Math.min((currentRows + 1) * ROWS_PER_PAGE, rows.length)} de {rows.length}</Text></View>
        {!!invalidRows.length && <View accessibilityRole="alert" style={[styles.notice, { borderColor: colors.error, backgroundColor: colors.error + '0d' }]}>
          <Text style={[styles.body, { color: colors.error }]}>{invalidRows.length} {invalidRows.length === 1 ? 'artículo necesita' : 'artículos necesitan'} revisión. Corrige sus datos o exclúyelos.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Ir al primer artículo con errores" onPress={() => setRowPage(Math.floor(rows.indexOf(invalidRows[0]) / ROWS_PER_PAGE))} style={styles.discard}>
            <Text style={[styles.actionText, { color: colors.primary }]}>Ir al primer error</Text></Pressable>
        </View>}
        {rowPages > 1 && pagination('artículos', currentRows, rowPages, setRowPage)}
        {rows.slice(currentRows * ROWS_PER_PAGE, (currentRows + 1) * ROWS_PER_PAGE).map(row => <View key={row.id}
          style={[styles.rowCard, { backgroundColor: colors.background, borderColor: row.included && issuesByRow.has(row.id) ? colors.error : colors.border, opacity: row.included ? 1 : 0.6 }]}>
          <View style={styles.rowHeading}>
            <Pressable accessibilityRole="checkbox" accessibilityLabel={`Incluir artículo ${row.rowNumber}`} accessibilityState={{ checked: row.included }} disabled={locked}
              onPress={() => { if (!locked) onToggle(row.id); }} style={styles.check}><Ionicons name={row.included ? 'checkbox' : 'square-outline'} size={25} color={row.included ? colors.primary : colors.muted} /></Pressable>
            <View style={styles.grow}><Text style={[styles.caption, { color: colors.muted }]}>{pageName(row.pageId)} · Artículo {row.rowNumber}{row.included ? '' : ' · Excluido'}</Text>
              <Text numberOfLines={2} style={[styles.subtitle, { color: colors.text }]}>{row.values.name || 'Sin nombre'}</Text></View>
            {iconButton(`Editar artículo ${row.rowNumber}`, 'create-outline', () => setEditing({ ...row, values: { ...row.values } }), locked)}
          </View>
          <Text style={[styles.caption, { color: colors.muted }]}>Código: {row.values.sku || '—'} · {row.values.unit || 'Unidad'}</Text>
          <Text style={[styles.body, { color: colors.text }]}>Proveedor: {row.values.supplierPrice || 'Sin precio'} · Venta: {row.values.salePrice || 'Sin precio'}</Text>
          {row.included && issuesByRow.get(row.id)?.map((message, index) => <Text key={index} style={[styles.caption, { color: colors.error }]}>{message}</Text>)}
        </View>)}
        {rowPages > 1 && pagination('artículos', currentRows, rowPages, setRowPage)}
      </>}
      {!pages.length && !rows.length && ready && !busy && <View style={styles.empty}><Ionicons name="documents-outline" size={40} color={colors.primary} />
        <Text style={[styles.heading, { color: colors.text, textAlign: 'center' }]}>Trae el catálogo de tu proveedor</Text>
        <Text style={[styles.body, { color: colors.muted, textAlign: 'center' }]}>Añade un PDF o fotos de sus hojas y revisa los productos antes de guardarlos.</Text></View>}
    </FormModal>
    <FormModal inline={props.inline} inlineDismiss visible={visible && !!editing} title={`Editar artículo ${editing?.rowNumber ?? ''}`} icon="create-outline" onClose={() => { if (!applyingRef.current) setEditing(null); }}
      footer={<PrimaryButton title="Aplicar cambios" loading={applying} disabled={locked || applying || !editing} onPress={() => { void applyEditing(); }} />}>
      {editing && IMPORT_FIELDS.map(([field, label]) => <View key={field} style={styles.field}>
        <Text style={[styles.caption, { color: colors.muted }]}>{label}</Text>
        <TextInput accessibilityLabel={label} value={editing.values[field]} editable={!locked && !applying} maxLength={fieldLimits[field]}
          onChangeText={text => setEditing(current => current ? { ...current, values: { ...current.values, [field]: text } } : null)}
          multiline={field === 'description'} keyboardType={field.endsWith('Price') ? 'decimal-pad' : 'default'} autoCapitalize={field === 'sku' ? 'none' : 'sentences'} autoCorrect={field !== 'sku'}
          placeholder={field.endsWith('Price') ? 'Sin precio' : ''} placeholderTextColor={colors.muted}
          style={[styles.input, { color: colors.text, backgroundColor: colors.background, borderColor: colors.border }, field === 'description' && styles.multiline]} />
      </View>)}
    </FormModal>
  </>;
}

const styles = StyleSheet.create({
  body: { fontFamily: 'Poppins', fontSize: 12, lineHeight: 20 }, caption: { fontFamily: 'Poppins', fontSize: 11, lineHeight: 18 },
  heading: { fontFamily: 'Poppins-Bold', fontSize: 15, lineHeight: 23 }, subtitle: { fontFamily: 'Poppins-SemiBold', fontSize: 13, lineHeight: 21 },
  grow: { flex: 1, minWidth: 0, gap: 3 }, internet: { flexDirection: 'row', gap: 7, alignItems: 'center' }, notice: { padding: 12, borderWidth: 1, borderRadius: 16, gap: 8 },
  sources: { flexDirection: 'row', gap: 8 }, source: { flex: 1, minWidth: 0, minHeight: 72, padding: 8, borderWidth: 1, borderRadius: 28, alignItems: 'center', justifyContent: 'center', gap: 6 },
  actionText: { fontFamily: 'Poppins-SemiBold', fontSize: 12, lineHeight: 19, textAlign: 'center' },
  outlineButton: { minHeight: 50, borderWidth: 1, borderRadius: 28, padding: 12, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  discard: { minHeight: 44, alignItems: 'center', justifyContent: 'center' }, pageCard: { borderWidth: 1, borderRadius: 18, padding: 10, gap: 8 }, pageMain: { flexDirection: 'row', gap: 9, alignItems: 'center' },
  thumbnail: { width: 48, height: 64, borderRadius: 8 }, smallButton: { minHeight: 44, borderWidth: 1, borderRadius: 28, padding: 9, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  iconButton: { minHeight: 44, minWidth: 40, borderWidth: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  pagination: { flexDirection: 'row', gap: 5, alignItems: 'center' }, center: { flex: 1, textAlign: 'center' }, reviewHeading: { gap: 3 },
  rowCard: { borderWidth: 1, borderRadius: 18, padding: 12, gap: 7 }, rowHeading: { flexDirection: 'row', gap: 5, alignItems: 'center' }, check: { minWidth: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  empty: { paddingVertical: 24, alignItems: 'center', gap: 14 }, field: { gap: 6 }, input: { minHeight: 50, padding: 12, borderWidth: 1, borderRadius: 14, fontFamily: 'Poppins', fontSize: 13 }, multiline: { minHeight: 96, textAlignVertical: 'top' },
});
