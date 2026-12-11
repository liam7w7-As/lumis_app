import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { DocumentPickerAsset } from 'expo-document-picker';
import type { CatalogPricingRule, SupplierCatalogItemInput } from '../../../../api/src/contracts/supplierCatalog';
import { useAuth } from '../../context/AuthContext';
import { useBusiness } from '../../context/BusinessContext';
import { useTheme } from '../../theme/ThemeContext';
import { FormModal } from '../../components/FormModal';
import { PrimaryButton } from '../../components/PrimaryButton';
import { API_URL } from '../../lib/backend';
import type { User } from '../../lib/api';
import { createSupplierCatalogId } from '../ids';
import { supplierCatalogScope } from '../model';
import { openSupplierCatalogStore } from '../store';
import { useSupplierCatalog } from '../SupplierCatalogProvider';
import { SupplierCatalogImport } from '../import/SupplierCatalogImport';
import { SupplierCatalogAiImport } from '../scan/SupplierCatalogAiImport';
import { CatalogUpdateCancelledError } from '../updates/coordinator';
import { openQuickImportCursor, quickImportCatalog, quickImportKey, quickImportOperations, type QuickImportCursor, type QuickImportSource } from '../import/quickImport';
import { prepareAssistantCatalogPrices } from '../import/assistantTask';
import { catalogSearchKey } from './catalogFormModel';

type Review = { items: SupplierCatalogItemInput[]; source: QuickImportSource; draftKey?: string };
type QuickImportProps = {
  mode: 'file' | 'scan'; assistant?: boolean; inline?: boolean; attachment?: DocumentPickerAsset; pricing?: CatalogPricingRule; exportPdf?: boolean; beforeSave?(): Promise<void>; onClose(): void; onSaved(supplierId: string, catalogId: string): void;
};
export function SupplierCatalogQuickImport(props: QuickImportProps) {
  const { token, user } = useAuth();
  if (!token || !user || user.role !== 'admin') return null;
  return <QuickImportSession key={[token, user.businessId, user.id, user.role].join(':')} {...props} token={token} user={user} />;
}
function QuickImportSession({ mode, assistant = false, inline = false, attachment, pricing, exportPdf = false, beforeSave, onClose, onSaved, token, user }: QuickImportProps & { token: string; user: User }) {
  const { business } = useBusiness();
  const state = useSupplierCatalog();
  const { colors } = useTheme();
  const scope = supplierCatalogScope(API_URL, user.businessId, user.id, user.role);
  const identity = scope + token;
  const current = useRef({ state, identity });
  useLayoutEffect(() => { current.current = { state, identity }; }, [state, identity]);
  const alive = useRef(true), locked = useRef(false);
  const pending = useRef<{ resolve(): void; reject(error: Error): void } | null>(null);
  const completed = useRef<{ supplierId: string; catalogId: string } | null>(null);
  const [cursor, setCursor] = useState<QuickImportCursor | null>(null);
  const [attempt, setAttempt] = useState(0), [review, setReview] = useState<Review | null>(null);
  const [supplierId, setSupplierId] = useState<string | null>(null), [supplierName, setSupplierName] = useState('');
  const [name, setName] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const cursorMode = assistant ? (mode === 'file' ? 'assistant-file' : 'assistant-pdf') : mode;
  const currency = business?.moneda || 'Bs.';
  useEffect(() => {
    alive.current = true;
    let active = true;
    void openSupplierCatalogStore().then(store => openQuickImportCursor(store, scope,
      () => current.current.state.snapshot.catalogs.map(item => item.id), createSupplierCatalogId, cursorMode))
      .then(value => { if (active) { setCursor(value); setError(''); } })
      .catch(problem => { if (active) setError(problem instanceof Error ? problem.message : 'No se pudo abrir la importación.'); });
    return () => { active = false; alive.current = false; pending.current?.reject(new CatalogUpdateCancelledError('La importación se cerró.')); pending.current = null; };
  }, [scope, cursorMode, attempt]);
  const cancelAssignment = () => {
    if (locked.current) return;
    pending.current?.reject(new CatalogUpdateCancelledError('Vuelve a revisar los artículos.'));
    pending.current = null; setReview(null); setError('');
  };
  const pricedReview = useMemo(() => {
    if (!pricing || !review) return null;
    try { return { result: prepareAssistantCatalogPrices(review.items, pricing), error: '' }; }
    catch (problem) { return { result: null, error: problem instanceof Error ? problem.message : 'Revisa los precios.' }; }
  }, [pricing, review]);
  const requestAssignment = (items: SupplierCatalogItemInput[], source: QuickImportSource, draftKey?: string) => new Promise<void>((resolve, reject) => {
    if (!alive.current || !current.current.state.canManage || current.current.identity !== identity || pending.current) {
      reject(new CatalogUpdateCancelledError('Tu acceso cambió.')); return;
    }
    setName(previous => previous || source.name.replace(/\.[^.]+$/, '').slice(0, 150));
    setError(''); setReview({ items, source, draftKey }); pending.current = { resolve, reject };
  });
  const close = () => {
    if (locked.current) return;
    if (completed.current) onSaved(completed.current.supplierId, completed.current.catalogId);
    else onClose();
  };
  const save = async () => {
    if (!cursor || !review || !pending.current || locked.current || !current.current.state.canManage || current.current.identity !== identity || pricedReview?.error) return;
    locked.current = true; setBusy(true); setError('');
    try {
      if (beforeSave) await beforeSave();
      if (!alive.current || !current.current.state.canManage || current.current.identity !== identity) return;
      const operations = quickImportOperations({ cursor, supplierId, supplierName, name, currency, suppliers: current.current.state.snapshot.suppliers,
        items: pricedReview?.result?.items ?? review.items, source: review.source, id: createSupplierCatalogId });
      await current.current.state.enqueueBatch(operations, review.draftKey);
      if (!alive.current || current.current.identity !== identity) return;
      // The catalog ID itself makes recovery safe if clearing this pointer fails after saving.
      await openSupplierCatalogStore().then(store => store.deleteDraft(quickImportKey(scope, cursorMode))).catch(() => {});
      if (!alive.current || current.current.identity !== identity) return;
      completed.current = { supplierId: supplierId ?? cursor.supplierId, catalogId: cursor.id };
      const waiting = pending.current; pending.current = null; setReview(null); waiting?.resolve();
    } catch (problem) { if (alive.current) setError(problem instanceof Error ? problem.message : 'No se pudo guardar. La revisión sigue disponible.'); }
    finally { locked.current = false; if (alive.current) setBusy(false); }
  };
  const catalog = cursor ? quickImportCatalog(cursor, currency) : null;
  const matches = supplierId === null && supplierName.trim() ? state.snapshot.suppliers.filter(supplier => catalogSearchKey(supplier.name).includes(catalogSearchKey(supplierName))).slice(0, 5) : [];
  return <>
    {!catalog && <FormModal visible inline={inline} title="Abrir importación" onClose={onClose} icon="document-attach-outline">
      {error ? <><Text style={{ color: colors.error }}>{error}</Text><PrimaryButton title="Reintentar" onPress={() => setAttempt(value => value + 1)} /></>
        : <ActivityIndicator color={colors.primary} />}
    </FormModal>}
    {catalog && (mode === 'file' ? <SupplierCatalogImport visible assistant={assistant} inline={inline} attachment={attachment} catalog={catalog} suspended={!!review} disabled={!state.canManage}
      onClose={close} onImport={requestAssignment} /> : <SupplierCatalogAiImport visible unassigned assistant={assistant} inline={inline} attachment={attachment} autoReadPdf={!!attachment || !!pricing} catalog={catalog} suspended={!!review}
      disabled={!state.canManage} onClose={close} onImport={requestAssignment} />)}
    <FormModal visible={!!review} inline={inline} title="Guardar catálogo" icon="albums-outline" onClose={cancelAssignment}>
      <Text style={[styles.caption, { color: colors.muted }]}>{review?.items.length} artículos revisados · {review?.source.name}</Text>
      <View style={styles.field}><Text style={{ color: colors.muted }}>Proveedor</Text><TextInput accessibilityLabel="Nombre del proveedor" placeholder="Nombre del proveedor"
        placeholderTextColor={colors.muted} value={supplierName} onChangeText={value => { setSupplierName(value); setSupplierId(null); }} editable={!busy} maxLength={150} style={[styles.input, { color: colors.text, borderColor: colors.border }]} /></View>
      {!!matches.length && <View style={styles.choices}>{matches.map(supplier => <Pressable key={supplier.id} accessibilityRole="button" disabled={busy}
        accessibilityLabel={`Usar proveedor ${supplier.name}`} onPress={() => { setSupplierId(supplier.id); setSupplierName(supplier.name); }} style={[styles.choice, { borderColor: colors.border }]}>
        <Text style={{ color: colors.primary }}>{supplier.name}</Text><Text style={[styles.caption, { color: colors.muted }]}>Usar proveedor registrado</Text></Pressable>)}</View>}
      <View style={styles.field}><Text style={{ color: colors.muted }}>Nombre del catálogo</Text><TextInput accessibilityLabel="Nombre del catálogo importado" value={name}
        onChangeText={setName} editable={!busy} maxLength={150} style={[styles.input, { color: colors.text, borderColor: colors.border }]} /></View>
      {pricedReview?.result && pricing && <Text style={[styles.caption, { color: colors.muted }]}>
        {pricing.mode === 'markup' ? 'Recargo' : 'Margen'} del {pricing.percent} % · {pricedReview.result.calculated} precios calculados.
        {pricedReview.result.missingCost ? ' Los artículos sin costo conservan su precio de venta.' : ''}
        {pricedReview.result.unpriced ? ' Los que no tienen precio quedan pendientes.' : ''}
      </Text>}
      {!!pricedReview?.error && <Text accessibilityRole="alert" style={{ color: colors.error }}>{pricedReview.error}</Text>}
      {!!error && <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text>}
      <PrimaryButton title={busy ? 'Guardando…' : inline ? 'Confirmar' : exportPdf ? 'Guardar y generar PDF' : 'Guardar catálogo'}
        disabled={busy || !state.canManage || !!pricedReview?.error || (inline && (!name.trim() || (!supplierId && !supplierName.trim())))} onPress={() => { void save(); }} />
      {!inline && <Pressable accessibilityRole="button" disabled={busy} onPress={cancelAssignment} style={styles.back}><Text style={{ color: colors.primary }}>Volver a la revisión</Text></Pressable>}
    </FormModal>
  </>;
}
const styles = StyleSheet.create({
  caption: { fontFamily: 'Poppins', fontSize: 12, lineHeight: 19 }, field: { gap: 7 },
  input: { borderWidth: 1, borderRadius: 14, padding: 13, minHeight: 50, fontFamily: 'Poppins', fontSize: 14 },
  choices: { gap: 8 }, choice: { borderWidth: 1, borderRadius: 14, padding: 12, minHeight: 46 }, back: { minHeight: 46, alignItems: 'center', justifyContent: 'center' },
});
