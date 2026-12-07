import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { createSupplierCatalogId } from '../ids';
import type {
  CatalogSupplier, CatalogSupplierInput, SupplierCatalog, SupplierCatalogInput, SupplierCatalogItem, SupplierCatalogItemInput,
} from '../../../../api/src/contracts/supplierCatalog';
import { FormModal } from '../../components/FormModal';
import { PrimaryButton } from '../../components/PrimaryButton';
import { feedback } from '../../lib/feedback';
import { useTheme } from '../../theme/ThemeContext';
import { catalogInput, catalogPrice, itemInput, supplierInput, type ItemFormDraft } from './catalogFormModel';
import { catalogPriceMetrics } from '../../../../api/src/contracts/catalogPricing';
import { formatMoney } from '../../lib/format';

function Field({ label, value, onChange, limit, multiline = false, decimal = false, email = false }: {
  label: string; value: string; onChange(value: string): void; limit: number; multiline?: boolean; decimal?: boolean; email?: boolean;
}) {
  const { colors } = useTheme();
  return <View style={styles.field}>
    <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} maxLength={limit}
      multiline={multiline} keyboardType={decimal ? 'decimal-pad' : email ? 'email-address' : 'default'}
      autoCapitalize={email ? 'none' : 'sentences'} autoCorrect={!email && !decimal} textAlignVertical={multiline ? 'top' : 'center'}
      style={[styles.input, multiline && styles.multiline, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]} />
  </View>;
}

function useSubmission(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = async (work: () => Promise<void>) => {
    if (locked.current || !alive.current) return;
    locked.current = true; setBusy(true);
    try { await work(); if (alive.current) onClose(); }
    catch (error) { if (alive.current) feedback.warning('Revisa los datos', error instanceof Error ? error.message : 'No se pudo guardar. Vuelve a intentarlo.'); }
    finally { locked.current = false; if (alive.current) setBusy(false); }
  };
  return { busy, run, close: () => { if (!locked.current && alive.current) onClose(); } };
}

export function SupplierEditor({ supplier, allowed, onClose, onSave }: {
  supplier?: CatalogSupplier; allowed: boolean; onClose(): void;
  onSave(input: CatalogSupplierInput, version: number): Promise<void>;
}) {
  const [draft, setDraft] = useState<CatalogSupplierInput>(() => supplier ?? {
    id: createSupplierCatalogId(), name: '', contact: '', phone: '', email: '', notes: '',
  });
  const submit = useSubmission(onClose);
  const update = (field: keyof CatalogSupplierInput) => (value: string) => setDraft(current => ({ ...current, [field]: value }));
  return <FormModal visible title={supplier ? 'Editar proveedor' : 'Nuevo proveedor'} icon="business-outline" onClose={submit.close}
    footer={<PrimaryButton title="Guardar proveedor" icon="checkmark" loading={submit.busy} disabled={!allowed}
      onPress={() => { if (allowed) void submit.run(async () => { await onSave(supplierInput(draft), supplier?.version ?? 0); }); }} />}>
    <Field label="Nombre del proveedor" value={draft.name} onChange={update('name')} limit={150} />
    <Field label="Persona de contacto" value={draft.contact} onChange={update('contact')} limit={120} />
    <Field label="Teléfono" value={draft.phone} onChange={update('phone')} limit={50} />
    <Field label="Correo" value={draft.email} onChange={update('email')} limit={190} email />
    <Field label="Notas" value={draft.notes} onChange={update('notes')} limit={1000} multiline />
  </FormModal>;
}

export function SupplierCatalogEditor({ catalog, supplierId, currency, allowed, onClose, onSave }: {
  catalog?: SupplierCatalog; supplierId: string; currency: string; allowed: boolean; onClose(): void;
  onSave(input: SupplierCatalogInput, version: number): Promise<void>;
}) {
  const [draft, setDraft] = useState<SupplierCatalogInput>(() => catalog ?? {
    id: createSupplierCatalogId(), supplierId, name: '', currency: currency || 'Bs.', source: 'manual', sourceName: '',
  });
  const submit = useSubmission(onClose);
  return <FormModal visible title={catalog ? 'Editar catálogo' : 'Nuevo catálogo'} icon="albums-outline" onClose={submit.close}
    footer={<PrimaryButton title="Guardar catálogo" icon="checkmark" loading={submit.busy} disabled={!allowed}
      onPress={() => { if (allowed) void submit.run(async () => { await onSave(catalogInput(draft), catalog?.version ?? 0); }); }} />}>
    <Field label="Nombre del catálogo" value={draft.name} onChange={name => setDraft(current => ({ ...current, name }))} limit={150} />
    <Field label="Moneda de los precios" value={draft.currency} onChange={value => setDraft(current => ({ ...current, currency: value }))} limit={10} />
  </FormModal>;
}

export function SupplierItemEditor({ item, catalog, allowed, onClose, onSave, onDelete }: {
  item?: SupplierCatalogItem; catalog: SupplierCatalog; allowed: boolean; onClose(): void;
  onSave(input: SupplierCatalogItemInput, version: number): Promise<void>;
  onDelete?(item: SupplierCatalogItem, version: number): Promise<void>;
}) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState<ItemFormDraft>(() => ({
    id: item?.id ?? createSupplierCatalogId(), catalogId: catalog.id, sku: item?.sku ?? '', name: item?.name ?? '',
    description: item?.description ?? '', unit: item?.unit ?? 'Unidad', brand: item?.brand ?? '', origin: item?.origin ?? '',
    supplierPrice: item?.supplierPrice == null ? '' : String(item.supplierPrice), salePrice: item?.salePrice == null ? '' : String(item.salePrice),
    active: item?.active !== false, pricingRule: item?.pricingRule ?? null,
  }));
  const submit = useSubmission(onClose);
  const update = (field: keyof ItemFormDraft) => (value: string) => setDraft(current => ({ ...current, [field]: value }));
  const metrics = useMemo(() => {
    try { return catalogPriceMetrics(catalogPrice(draft.supplierPrice), catalogPrice(draft.salePrice)); }
    catch { return { profit: null, markupPercent: null, marginPercent: null }; }
  }, [draft.supplierPrice, draft.salePrice]);
  const remove = () => {
    if (!item || !allowed || !onDelete) return;
    feedback.warning('Eliminar artículo', `¿Quieres quitar «${item.name}» de este catálogo?`, [
      { text: 'Conservar', style: 'cancel' },
      { text: 'Eliminar', style: 'destructive', onPress: () => submit.run(() => onDelete(item, catalog.version)) },
    ]);
  };
  return <FormModal visible title={item ? 'Editar artículo' : 'Nuevo artículo'} icon="cube-outline" onClose={submit.close}
    footer={<>
      <PrimaryButton title="Guardar artículo" icon="checkmark" loading={submit.busy} disabled={!allowed}
        onPress={() => { if (allowed) void submit.run(async () => {
          const input = itemInput(draft);
          await onSave({ ...input, pricingRule: input.salePrice === (item?.salePrice ?? null) ? item?.pricingRule ?? null : null }, catalog.version);
        }); }} />
      {item && onDelete && <Pressable accessibilityRole="button" disabled={submit.busy || !allowed} onPress={remove} style={styles.remove}>
        <Text style={{ color: colors.error, fontFamily: 'Poppins-SemiBold' }}>Eliminar artículo del catálogo</Text>
      </Pressable>}
    </>}>
    <Field label="Nombre del artículo" value={draft.name} onChange={update('name')} limit={150} />
    <Field label="Código del proveedor (SKU)" value={draft.sku} onChange={update('sku')} limit={80} />
    <View style={styles.columns}>
      <View style={styles.column}><Field label={`Costo del proveedor (${catalog.currency})`} value={draft.supplierPrice} onChange={update('supplierPrice')} limit={24} decimal /></View>
      <View style={styles.column}><Field label={`Precio de venta (${catalog.currency})`} value={draft.salePrice} onChange={update('salePrice')} limit={24} decimal /></View>
    </View>
    {metrics.profit !== null && <View style={[styles.metrics, { backgroundColor: colors.background, borderColor: colors.border }]}>
      <Text style={[styles.metricLabel, { color: colors.muted }]}>Diferencia por unidad: {formatMoney(metrics.profit, catalog.currency)}</Text>
      <Text style={[styles.metricLabel, { color: colors.muted }]}>Recargo real: {metrics.markupPercent == null ? '—' : metrics.markupPercent + ' %'} · Margen real: {metrics.marginPercent == null ? '—' : metrics.marginPercent + ' %'}</Text>
    </View>}
    <View style={styles.availability}>
      <View style={styles.column}><Text style={[styles.label, { color: colors.text }]}>Disponible para compartir</Text>
        <Text style={[styles.metricLabel, { color: colors.muted }]}>Los artículos no disponibles se conservan en tu catálogo.</Text></View>
      <Switch accessibilityLabel="Artículo disponible" value={draft.active !== false} disabled={!allowed || submit.busy}
        onValueChange={active => setDraft(current => ({ ...current, active }))} trackColor={{ false: colors.border, true: colors.primary }} />
    </View>
    <Field label="Unidad de medida" value={draft.unit} onChange={update('unit')} limit={20} />
    <Field label="Marca" value={draft.brand} onChange={update('brand')} limit={100} />
    <Field label="Procedencia" value={draft.origin} onChange={update('origin')} limit={100} />
    <Field label="Descripción" value={draft.description} onChange={update('description')} limit={1000} multiline />
  </FormModal>;
}

const styles = StyleSheet.create({
  field: { gap: 7 }, label: { fontSize: 12, fontFamily: 'Poppins-Medium' },
  input: { borderWidth: 1, borderRadius: 14, padding: 12, minHeight: 50, fontFamily: 'Poppins', fontSize: 14 },
  multiline: { minHeight: 100 }, columns: { flexDirection: 'row', gap: 12 }, column: { flex: 1, minWidth: 0 },
  remove: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  availability: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  metrics: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 6 }, metricLabel: { fontFamily: 'Poppins', fontSize: 11, lineHeight: 18 },
});
