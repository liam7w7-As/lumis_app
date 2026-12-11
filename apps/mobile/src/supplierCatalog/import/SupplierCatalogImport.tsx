import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View, type ScrollView } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Crypto from 'expo-crypto';
import type { SupplierCatalog, SupplierCatalogItem, SupplierCatalogItemInput } from '../../../../api/src/contracts/supplierCatalog';
import { SUPPLIER_CATALOG_LIMITS } from '../../../../api/src/contracts/supplierCatalog';
import { FormModal } from '../../components/FormModal';
import { PrimaryButton } from '../../components/PrimaryButton';
import { useTheme } from '../../theme/ThemeContext';
import { buildDraftRows, IMPORT_FIELDS, suggestHeader, suggestMapping, validateImportRows } from './model';
import type { DecimalMode, ImportDraft, ImportField, ImportMapping } from './model';
import { parseCatalogFile } from './parser';
import type { CsvDelimiter, ImportSheet, ImportWorkbook } from './parser';
import { isCatalogUpdateCancelled } from '../updates/coordinator';

export interface SupplierCatalogImportProps {
  visible: boolean;
  catalog: SupplierCatalog | null;
  onClose(): void;
  onImport(items: SupplierCatalogItemInput[], source: { type: 'csv' | 'xlsx'; name: string }): Promise<void>;
  disabled?: boolean;
  suspended?: boolean;
  assistant?: boolean;
  inline?: boolean;
  attachment?: DocumentPicker.DocumentPickerAsset;
  existingItems?: readonly SupplierCatalogItem[];
}
type Choice = { kind: 'sheet' | 'header' } | { kind: 'field'; field: ImportField };
const PAGE_SIZE = 20;
const moneyLabels: { value: DecimalMode; label: string }[] = [
  { value: 'auto', label: 'Automático' }, { value: ',', label: 'Coma: 12,50' }, { value: '.', label: 'Punto: 12.50' },
];
function deleteCacheCopy(file: File | null) {
  if (file?.uri.startsWith(Paths.cache.uri)) { try { file.delete(); } catch { /* Cache eviction is harmless. */ } }
}

/** Reads the selected local file; the parent queues one atomic import in SQLite. */
export function SupplierCatalogImport(props: SupplierCatalogImportProps) {
  if (!props.visible || !props.catalog) return null;
  return <ImportWizard key={props.catalog.id} {...props} catalog={props.catalog} />;
}

function ImportWizard({ visible, catalog, onClose, onImport, disabled = false, suspended = false, assistant = false, inline = false, attachment }: SupplierCatalogImportProps & { catalog: SupplierCatalog }) {
  const { colors } = useTheme();
  const [workbook, setWorkbook] = useState<ImportWorkbook | null>(null);
  const [filename, setFilename] = useState('');
  const [sheetIndex, setSheetIndex] = useState(0);
  const [headerIndex, setHeaderIndex] = useState(0);
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [drafts, setDrafts] = useState<ImportDraft[] | null>(null);
  const [decimal, setDecimal] = useState<DecimalMode>('auto');
  const [page, setPage] = useState(0);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [editing, setEditing] = useState<ImportDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileBytes = useRef<Uint8Array | null>(null);
  const resource = useRef({ file: null as File | null, active: true });
  const rowIds = useRef(new Map<string, string>());
  const inFlight = useRef(false);
  const scrollRef = useRef<ScrollView>(null), reviewTop = useRef(0), reviewing = !!drafts;
  useLayoutEffect(() => { scrollRef.current?.scrollTo({ y: reviewing ? reviewTop.current : 0, animated: false }); }, [page, reviewing]);
  const sheet = workbook?.sheets[sheetIndex];
  const review = useMemo(() => validateImportRows(drafts ?? [], catalog?.id ?? '', decimal, [], { preserveEmptyUnit: true }), [drafts, catalog?.id, decimal]);
  const issuesByRow = useMemo(() => {
    const map = new Map<string, string[]>();
    review.issues.forEach(issue => map.set(issue.rowId, [...(map.get(issue.rowId) ?? []), issue.message]));
    return map;
  }, [review.issues]);
  const included = drafts?.filter(row => row.included).length ?? 0;
  const pageCount = Math.max(1, Math.ceil((drafts?.length ?? 0) / PAGE_SIZE));
  const columnCount = sheet ? Math.max(...sheet.rows.slice(Math.max(0, headerIndex), Math.max(0, headerIndex) + 10).map(row => row.length), 0) : 0;
  const columnLabel = (column: number) => `${column + 1}. ${sheet?.rows[headerIndex]?.[column]?.trim() || `Columna ${column + 1}`}`;
  const disposeCopy = () => {
    deleteCacheCopy(resource.current.file);
    resource.current.file = null;
  };

  useEffect(() => {
    const state = resource.current;
    state.active = true;
    return () => { state.active = false; deleteCacheCopy(state.file); state.file = null; };
  }, []);

  const close = () => { if (!inFlight.current) onClose(); };
  const applySheet = (next: ImportSheet, index: number) => {
    const header = suggestHeader(next);
    setSheetIndex(index); setHeaderIndex(header); setMapping(suggestMapping(next.rows[header] ?? []));
    setDrafts(null); setPage(0); setChoice(null); setError('');
  };
  const pickFile = async (selected?: DocumentPicker.DocumentPickerAsset) => {
    if (!resource.current.active || disabled || inFlight.current || !catalog) return;
    inFlight.current = true; setBusy(true); setError('');
    let pickedCopy: File | null = null;
    const active = () => resource.current.active;
    try {
      const result = selected ? null : await DocumentPicker.getDocumentAsync({
        type: ['text/csv', 'text/comma-separated-values', 'application/csv', 'text/tab-separated-values', 'text/plain',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'application/octet-stream'],
        // Android grants read access to this one content:// URI. Expo Go's picker copy
        // can land outside the scoped FileSystem cache, so read the authorized URI.
        copyToCacheDirectory: Platform.OS !== 'android', multiple: false,
      });
      if (result?.canceled || !active()) return;
      const asset = selected ?? result?.assets[0];
      if (!asset || !/\.(?:csv|xlsx)$/i.test(asset.name)) throw new Error('Selecciona un archivo Excel .xlsx o CSV. Si tienes un .xls, guárdalo primero como .xlsx.');
      if (asset.name.length > 180) throw new Error('El nombre del archivo es demasiado largo. Acórtalo a menos de 180 caracteres.');
      const mime = asset.mimeType?.toLowerCase().split(';')[0].trim();
      if (mime && !['text/csv', 'text/comma-separated-values', 'application/csv', 'text/tab-separated-values', 'text/plain',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'application/octet-stream', 'application/zip'].includes(mime)) {
        throw new Error('El tipo del archivo no corresponde a Excel o CSV. Vuelve a guardarlo en uno de esos formatos.');
      }
      pickedCopy = new File(asset.uri);
      const size = Math.max(asset.size ?? 0, pickedCopy.size);
      if (size > SUPPLIER_CATALOG_LIMITS.fileBytes) throw new Error('El archivo supera 5 MB. Divide el catálogo en archivos más pequeños.');
      const bytes = await pickedCopy.bytes();
      if (!active()) return;
      const parsed = parseCatalogFile(bytes, asset.name);
      disposeCopy(); resource.current.file = pickedCopy; pickedCopy = null;
      fileBytes.current = bytes; rowIds.current.clear();
      setWorkbook(parsed); setFilename(asset.name); setDecimal('auto'); applySheet(parsed.sheets[0], 0);
      if (inline && parsed.sheets.length === 1) {
        const sheet = parsed.sheets[0], header = suggestHeader(sheet), fields = suggestMapping(sheet.rows[header] ?? []);
        if (fields.name !== undefined) {
          const rows = buildDraftRows(sheet, header, fields, () => Crypto.randomUUID());
          setDrafts(rows.length ? rows : null);
          const review = validateImportRows(rows, catalog.id, 'auto', [], { preserveEmptyUnit: true });
          if (review.items.length && !review.issues.length) {
            await onImport(review.items, { type: parsed.type, name: asset.name });
            if (active()) { inFlight.current = false; onClose(); }
          }
        }
      }
    } catch (cause) {
      if (active() && !isCatalogUpdateCancelled(cause)) setError(cause instanceof Error ? cause.message : 'No se pudo abrir el archivo. Vuelve a intentarlo.');
    } finally {
      if (pickedCopy?.uri.startsWith(Paths.cache.uri)) { try { pickedCopy.delete(); } catch { /* Already removed by the OS. */ } }
      if (active()) { inFlight.current = false; setBusy(false); }
    }
  };
  const loadAttachment = useRef(pickFile);
  useLayoutEffect(() => { loadAttachment.current = pickFile; });
  useEffect(() => {
    if (!attachment || disabled) return;
    const timer = setTimeout(() => { void loadAttachment.current(attachment); }, 0);
    return () => clearTimeout(timer);
  }, [attachment, disabled]);
  const selectDelimiter = (delimiter: CsvDelimiter) => {
    if (!fileBytes.current || busy) return;
    try {
      const parsed = parseCatalogFile(fileBytes.current, filename, delimiter);
      setWorkbook(parsed); applySheet(parsed.sheets[0], 0);
    } catch (cause) { setError((cause as Error).message); }
  };
  const beginReview = () => {
    if (!resource.current.active || !sheet || disabled || busy) return;
    try {
      const rows = buildDraftRows(sheet, headerIndex, mapping, key => {
        if (!rowIds.current.has(key)) rowIds.current.set(key, Crypto.randomUUID());
        return rowIds.current.get(key)!;
      });
      if (!rows.length) throw new Error('No hay artículos debajo de la fila de encabezados. Revisa la hoja y las columnas.');
      setDrafts(rows); setPage(0); setError('');
    } catch (cause) { setError((cause as Error).message); }
  };
  const importRows = async () => {
    if (!resource.current.active || disabled || inFlight.current || !catalog || !workbook || !included || review.issues.length) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      await onImport(review.items, { type: workbook.type, name: filename });
      if (resource.current.active) { inFlight.current = false; onClose(); }
    } catch (cause) {
      if (resource.current.active && !isCatalogUpdateCancelled(cause)) setError(cause instanceof Error ? cause.message : 'No se pudo guardar la importación. Tus filas siguen aquí para reintentar.');
    } finally {
      if (resource.current.active) { inFlight.current = false; setBusy(false); }
    }
  };
  const toggleRow = (id: string) => setDrafts(rows => rows?.map(row => row.id === id ? { ...row, included: !row.included } : row) ?? null);
  const backToMapping = () => { setDrafts(null); setPage(0); setError(''); };
  const selection = (label: string, value: string, onPress: () => void) => (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} disabled={busy || disabled} onPress={onPress}
        style={[styles.select, { borderColor: colors.border, backgroundColor: colors.background }]}>
        <Text numberOfLines={2} style={[styles.value, { color: colors.text, flex: 1 }]}>{value}</Text>
        <Ionicons name="chevron-down" size={18} color={colors.muted} />
      </Pressable>
    </View>
  );
  const action = (label: string, onPress: () => void, inactive = false) => (
    <Pressable accessibilityRole="button" disabled={inactive || busy} onPress={onPress}
      style={[styles.action, { borderColor: colors.border, opacity: inactive || busy ? 0.45 : 1 }]}>
      <Text style={[styles.actionText, { color: colors.primary }]}>{label}</Text>
    </Pressable>
  );
  const chooserOptions = choice?.kind === 'sheet' ? workbook?.sheets.map((item, index) => ({ label: item.name, index })) ?? []
    : choice?.kind === 'header' ? [{ label: 'Sin encabezados: la primera fila ya contiene artículos', index: -1 }, ...(sheet?.rows.slice(0, 10).map((row, index) => ({ label: `Fila ${sheet.rowNumbers[index]}: ${row.slice(0, 3).join(' · ')}`, index })) ?? [])]
      : Array.from({ length: columnCount }, (_, index) => ({ label: columnLabel(index), index }));

  return <>
    <FormModal inline={inline} visible={visible && !suspended && !!catalog && !choice && !editing} title={drafts ? 'Revisar importación' : assistant ? 'Importar Excel del proveedor' : 'Importar catálogo'} onClose={close} icon="document-text-outline" scrollRef={scrollRef}
      footer={drafts ? <>
        <PrimaryButton title={assistant ? 'Elegir proveedor' : `Importar ${included} ${included === 1 ? 'artículo' : 'artículos'}`} onPress={importRows}
          loading={busy} disabled={disabled || !included || review.issues.length > 0} icon="download-outline" />
        {action('Volver a las columnas', backToMapping, disabled)}
      </> : workbook ? <PrimaryButton title="Revisar artículos" onPress={beginReview} disabled={disabled || mapping.name === undefined || busy} icon="eye-outline" /> : undefined}>
      <Text style={[styles.body, { color: colors.muted }]}>{drafts
        ? `${filename} · ${drafts.length} filas · ${catalog?.currency ?? ''} · Revisa los datos antes de añadirlos al catálogo.`
        : assistant ? 'Elige un Excel (.xlsx) o CSV de hasta 5 MB y 2000 artículos. Podrás elegir el proveedor después de revisar la lista.'
        : 'Importa Excel (.xlsx) o CSV desde tu teléfono. Funciona también sin internet. Hasta 5 MB y 2000 artículos por archivo.'}</Text>
      {!!error && <View accessibilityRole="alert" style={[styles.notice, { borderColor: colors.error, backgroundColor: colors.error + '0d' }]}>
        <Text style={[styles.body, { color: colors.error }]}>{error}</Text>
      </View>}
      {disabled && <Text style={[styles.body, { color: colors.error }]}>La importación no está disponible con tus permisos actuales.</Text>}
      {!drafts ? <>
        <Pressable accessibilityRole="button" disabled={disabled || busy} onPress={() => { void pickFile(); }}
          style={[styles.action, { borderColor: colors.border, opacity: disabled || busy ? 0.45 : 1 }]}>
          <Text style={[styles.actionText, { color: colors.primary }]}>{workbook ? 'Elegir otro archivo' : 'Seleccionar Excel o CSV'}</Text>
        </Pressable>
        {busy && <ActivityIndicator color={colors.primary} accessibilityLabel="Leyendo archivo" />}
        {workbook && sheet && <>
          <View style={[styles.notice, { backgroundColor: colors.background, borderColor: colors.border }]}>
            <Text style={[styles.subtitle, { color: colors.text }]} numberOfLines={2}>{filename}</Text>
            <Text style={[styles.body, { color: colors.muted }]}>{sheet.rows.length} filas con datos</Text>
          </View>
          {workbook.type === 'xlsx' && selection('Hoja del libro', sheet.name, () => setChoice({ kind: 'sheet' }))}
          {workbook.type === 'csv' && <View style={styles.field}>
            <Text style={[styles.label, { color: colors.muted }]}>Separador de columnas</Text>
            <View style={styles.wrap}>{([{ value: ',', label: 'Coma' }, { value: ';', label: 'Punto y coma' }, { value: '\t', label: 'Tabulación' }] as const).map(item =>
              <Pressable key={item.value} accessibilityRole="radio" accessibilityState={{ checked: workbook.delimiter === item.value }} disabled={busy || disabled}
                onPress={() => selectDelimiter(item.value)} style={[styles.chip, { borderColor: workbook.delimiter === item.value ? colors.primary : colors.border, backgroundColor: workbook.delimiter === item.value ? colors.primary + '12' : colors.background }]}>
                <Text style={[styles.label, { color: workbook.delimiter === item.value ? colors.primary : colors.text }]}>{item.label}</Text>
              </Pressable>)}</View>
          </View>}
          {selection('Fila de encabezados', headerIndex < 0 ? 'Sin encabezados: importar desde la primera fila' : `Fila ${sheet.rowNumbers[headerIndex]}: ${sheet.rows[headerIndex]?.slice(0, 3).join(' · ')}`, () => setChoice({ kind: 'header' }))}
          <Text style={[styles.subtitle, { color: colors.text }]}>Relaciona las columnas</Text>
          <Text style={[styles.body, { color: colors.muted }]}>El nombre del artículo es necesario. Las demás columnas pueden quedar sin importar.</Text>
          {IMPORT_FIELDS.map(([field, label]) => <View key={field}>{selection(label + (field === 'name' ? ' *' : ''), mapping[field] === undefined ? 'No importar' : columnLabel(mapping[field]!), () => setChoice({ kind: 'field', field }))}</View>)}
        </>}
      </> : <>
        <View style={styles.field}>
          <Text style={[styles.label, { color: colors.muted }]}>Separador decimal de los precios</Text>
          <View style={styles.wrap}>{moneyLabels.map(item => <Pressable key={item.value} accessibilityRole="radio" accessibilityState={{ checked: decimal === item.value }}
            onPress={() => setDecimal(item.value)} disabled={busy || disabled} style={[styles.chip, { borderColor: decimal === item.value ? colors.primary : colors.border, backgroundColor: decimal === item.value ? colors.primary + '12' : colors.background }]}>
            <Text style={[styles.label, { color: decimal === item.value ? colors.primary : colors.text }]}>{item.label}</Text>
          </Pressable>)}</View>
        </View>
        {review.issues.length > 0 && <View accessibilityRole="alert" style={[styles.notice, { borderColor: colors.error, backgroundColor: colors.error + '0d' }]}>
          <Text style={[styles.subtitle, { color: colors.error }]}>Revisa {issuesByRow.size} {issuesByRow.size === 1 ? 'fila' : 'filas'}</Text>
          <Text style={[styles.body, { color: colors.text }]}>Corrige los datos señalados o excluye esas filas. Un código no puede repetirse dentro de la lista nueva.</Text>
          {action('Excluir las filas con errores', () => setDrafts(rows => rows?.map(row => issuesByRow.has(row.id) ? { ...row, included: false } : row) ?? null), disabled)}
        </View>}
        <View onLayout={event => { reviewTop.current = event.nativeEvent.layout.y; }} style={styles.pager}>
          {action('Anterior', () => setPage(value => value - 1), page === 0)}
          <Text style={[styles.label, { color: colors.muted, textAlign: 'center', flex: 1 }]}>{page + 1} / {pageCount}</Text>
          {action('Siguiente', () => setPage(value => value + 1), page + 1 >= pageCount)}
        </View>
        {drafts.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(row => {
          const issues = issuesByRow.get(row.id);
          return <View key={row.id} style={[styles.rowCard, { borderColor: row.included && issues ? colors.error : colors.border, backgroundColor: colors.background, opacity: row.included ? 1 : 0.65 }]}>
            <View style={styles.rowHeading}>
              <Pressable accessibilityRole="checkbox" accessibilityLabel={`Incluir fila ${row.rowNumber}`} accessibilityState={{ checked: row.included }} onPress={() => toggleRow(row.id)} disabled={busy || disabled} style={styles.check}>
                <Ionicons name={row.included ? 'checkbox' : 'square-outline'} size={25} color={row.included ? colors.primary : colors.muted} />
              </Pressable>
              <View style={{ flex: 1 }}>
                <Text style={[styles.label, { color: colors.muted }]}>Fila {row.rowNumber}{!row.included ? ' · Excluida' : ''}</Text>
                <Text numberOfLines={2} style={[styles.subtitle, { color: colors.text }]}>{row.values.name || 'Sin nombre'}</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={`Editar fila ${row.rowNumber}`} disabled={busy || disabled} onPress={() => setEditing({ ...row, values: { ...row.values } })} style={styles.check}>
                <Ionicons name="create-outline" size={23} color={colors.primary} />
              </Pressable>
            </View>
            <Text style={[styles.body, { color: colors.muted }]}>Código: {row.values.sku || '—'} · Unidad: {row.values.unit || 'Unidad'}</Text>
            <Text style={[styles.body, { color: colors.text }]}>Proveedor: {row.values.supplierPrice || 'Sin precio'} · Venta: {row.values.salePrice || 'Sin precio'}</Text>
            {row.included && issues && <Text style={[styles.body, { color: colors.error }]}>{issues[0]}</Text>}
          </View>;
        })}
        <View style={styles.pager}>
          {action('Anterior', () => setPage(value => value - 1), page === 0)}
          <Text style={[styles.label, { color: colors.muted, textAlign: 'center', flex: 1 }]}>{page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, drafts.length)} de {drafts.length}</Text>
          {action('Siguiente', () => setPage(value => value + 1), page + 1 >= pageCount)}
        </View>
      </>}
    </FormModal>
    <FormModal inline={inline} inlineDismiss visible={visible && !!choice} title={choice?.kind === 'sheet' ? 'Elegir hoja' : choice?.kind === 'header' ? 'Fila de encabezados' : 'Elegir columna'} onClose={() => setChoice(null)} icon="list-outline">
      {choice?.kind === 'field' && choice.field !== 'name' && action('No importar esta columna', () => { const field = choice.field; setMapping(current => { const next = { ...current }; delete next[field]; return next; }); setChoice(null); })}
      {chooserOptions.map(option => <View key={option.index}>{action(option.label, () => {
        if (choice?.kind === 'sheet' && workbook) applySheet(workbook.sheets[option.index], option.index);
        else if (choice?.kind === 'header' && sheet) { setHeaderIndex(option.index); setMapping(option.index < 0 ? {} : suggestMapping(sheet.rows[option.index])); setChoice(null); }
        else if (choice?.kind === 'field') { const field = choice.field; setMapping(current => ({ ...current, [field]: option.index })); setChoice(null); }
      })}</View>)}
    </FormModal>
    <FormModal inline={inline} inlineDismiss visible={visible && !!editing} title={`Editar fila ${editing?.rowNumber ?? ''}`} onClose={() => setEditing(null)} icon="create-outline"
      footer={<PrimaryButton title="Aplicar cambios" onPress={() => { if (!editing) return; setDrafts(rows => rows?.map(row => row.id === editing.id ? editing : row) ?? null); setEditing(null); }} disabled={disabled || busy} />}>
      {editing && IMPORT_FIELDS.map(([field, label]) => <View key={field} style={styles.field}>
        <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
        <TextInput accessibilityLabel={label} value={editing.values[field]} onChangeText={text => setEditing(current => current ? { ...current, values: { ...current.values, [field]: text } } : current)}
          editable={!disabled && !busy} keyboardType={field === 'supplierPrice' || field === 'salePrice' ? 'decimal-pad' : 'default'} multiline={field === 'description'}
          autoCapitalize={field === 'sku' ? 'none' : 'sentences'} autoCorrect={field !== 'sku'} placeholder={field.endsWith('Price') ? 'Sin precio' : ''} placeholderTextColor={colors.muted}
          style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }, field === 'description' && { minHeight: 88, textAlignVertical: 'top' }]} />
      </View>)}
    </FormModal>
  </>;
}

const styles = StyleSheet.create({
  body: { fontFamily: 'Poppins', fontSize: 12, lineHeight: 19 },
  subtitle: { fontFamily: 'Poppins-SemiBold', fontSize: 13, lineHeight: 21 },
  label: { fontFamily: 'Poppins', fontSize: 11, lineHeight: 18 },
  value: { fontFamily: 'Poppins', fontSize: 13, lineHeight: 20 },
  field: { gap: 6 },
  select: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Poppins', fontSize: 13 },
  action: { minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderRadius: 12 },
  actionText: { fontFamily: 'Poppins-SemiBold', fontSize: 12, lineHeight: 19, textAlign: 'center' },
  notice: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44, borderWidth: 1, borderRadius: 12, justifyContent: 'center', paddingHorizontal: 11, paddingVertical: 8 },
  pager: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowCard: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 6 },
  rowHeading: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  check: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
});
