import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type ScrollView } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { CatalogPricingRule, SupplierCatalog, SupplierCatalogItem } from '../../../../api/src/contracts/supplierCatalog';
import { useSupplierCatalog } from '../SupplierCatalogProvider';
import { createSupplierCatalogId } from '../ids';
import { catalogSearchKey } from '../ui/catalogFormModel';
import { FormModal } from '../../components/FormModal';
import { PrimaryButton } from '../../components/PrimaryButton';
import { SegmentedTabs } from '../../components/SegmentedTabs';
import { useTheme } from '../../theme/ThemeContext';
import { formatMoney } from '../../lib/format';
import { feedback } from '../../lib/feedback';
import { buildCatalogPricing, pricingRuleFromInput } from './model';

export interface SupplierCatalogPricingProps {
  visible: boolean;
  catalog: SupplierCatalog | null;
  items: readonly SupplierCatalogItem[];
  onClose(): void;
}
export function SupplierCatalogPricing(props: SupplierCatalogPricingProps) {
  return props.visible && props.catalog ? <PricingEditor key={props.catalog.id} {...props} catalog={props.catalog} /> : null;
}

function PricingEditor({ catalog, items, onClose }: SupplierCatalogPricingProps & { catalog: SupplierCatalog }) {
  const { colors } = useTheme();
  const { canManage, enqueue } = useSupplierCatalog();
  const [base, setBase] = useState(() => ({ catalog, items: items.filter(item => item.catalogId === catalog.id && item.active !== false) }));
  const [selected, setSelected] = useState(() => new Set(base.items.filter(item => item.supplierPrice != null).map(item => item.id)));
  const [mode, setMode] = useState<CatalogPricingRule['mode']>('markup');
  const [percent, setPercent] = useState('');
  const [rounding, setRounding] = useState<CatalogPricingRule['rounding']>('cent');
  const [query, setQuery] = useState(''), [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const alive = useRef(true), lock = useRef(false);
  const current = useRef({ canManage, catalog, items, enqueue, onClose });
  useLayoutEffect(() => { current.current = { canManage, catalog, items, enqueue, onClose }; }, [canManage, catalog, items, enqueue, onClose]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const stale = base.catalog.version !== catalog.version;
  const parsed = useMemo(() => {
    try { return { rule: pricingRuleFromInput(mode, percent, rounding), error: '' }; }
    catch (problem) { return { rule: null, error: problem instanceof Error ? problem.message : 'Revisa el porcentaje.' }; }
  }, [mode, percent, rounding]);
  const result = useMemo(() => parsed.rule ? buildCatalogPricing(base.items, selected, parsed.rule) : null, [base.items, selected, parsed.rule]);
  const term = catalogSearchKey(query);
  const scrollRef = useRef<ScrollView>(null), itemsTop = useRef(0);
  useLayoutEffect(() => { scrollRef.current?.scrollTo({ y: itemsTop.current, animated: false }); }, [page, term]);
  const shown = base.items.filter(item => !term || catalogSearchKey([item.name, item.sku, item.brand, item.unit].join(' ')).includes(term));
  const pages = Math.max(1, Math.ceil(shown.length / 20)), currentPage = Math.min(page, pages - 1);
  const missingCost = base.items.filter(item => item.supplierPrice == null).length;
  const money = (value: number | null | undefined) => value == null ? 'Sin precio' : formatMoney(value, catalog.currency);
  const active = () => alive.current && current.current.canManage && !lock.current;
  const refreshBase = () => {
    if (!active()) return;
    const next = current.current.items.filter(item => item.catalogId === catalog.id && item.active !== false);
    setBase({ catalog: current.current.catalog, items: next });
    setSelected(previous => new Set(next.filter(item => previous.has(item.id) && item.supplierPrice != null).map(item => item.id)));
    setError('');
  };
  const toggle = (item: SupplierCatalogItem) => {
    if (!active() || stale || item.supplierPrice == null) return;
    setSelected(previous => { const next = new Set(previous); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next; });
    setError('');
  };
  const save = async () => {
    if (!active() || !parsed.rule || !result || result.errors || !result.changes.length) return;
    if (base.catalog.version !== current.current.catalog.version) { setError('El catálogo cambió. Revisa los últimos datos antes de aplicar precios.'); return; }
    if (result.changes.length > 2000) { setError('Aplica precios a un máximo de 2000 artículos por vez.'); return; }
    lock.current = true; setBusy(true); setError('');
    try {
      await current.current.enqueue({ id: createSupplierCatalogId(), kind: 'save-items', catalogId: catalog.id,
        expectedVersion: base.catalog.version, items: result.changes });
      if (alive.current) { current.current.onClose(); feedback.success('Precios actualizados', 'Los cambios quedaron guardados en este teléfono y se sincronizarán automáticamente.'); }
    } catch (problem) { if (alive.current) setError(problem instanceof Error ? problem.message : 'No se pudieron guardar los precios. Tus opciones se conservan.'); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  };
  const paging = () => <View style={styles.row}><PricingAction label="Anterior" onPress={() => setPage(value => value - 1)} disabled={busy || currentPage === 0} />
    <Text style={[styles.caption, styles.grow, { color: colors.muted, textAlign: 'center' }]}>{currentPage + 1} / {pages}</Text>
    <PricingAction label="Siguiente" onPress={() => setPage(value => value + 1)} disabled={busy || currentPage + 1 >= pages} /></View>;
  return <FormModal visible title="Precios y márgenes" icon="calculator-outline" scrollRef={scrollRef} onClose={() => { if (!lock.current) onClose(); }}
    footer={<>
      <Text style={[styles.caption, { color: colors.muted, textAlign: 'center' }]}>{selected.size} seleccionados · {result?.changes.length ?? 0} cambios</Text>
      <PrimaryButton title={`Aplicar a ${result?.changes.length ?? 0} artículos`} icon="checkmark" loading={busy}
        disabled={!canManage || stale || !result?.changes.length || !!result.errors || result.changes.length > 2000}
        onPress={() => { void save(); }} />
    </>}>
    <Text style={[styles.caption, { color: colors.muted }]}>{catalog.name} · {catalog.currency}</Text>
    <SegmentedTabs fullWidth options={[{ key: 'markup', label: 'Recargo' }, { key: 'margin', label: 'Margen' }]}
      value={mode} onChange={value => { if (!busy) { setMode(value); setError(''); } }} />
    <Text style={[styles.body, { color: colors.muted }]}>{mode === 'markup'
      ? 'El recargo suma un porcentaje al costo del proveedor. Con costo 100 y recargo 25 %, el precio es 125.'
      : 'El margen se calcula sobre el precio de venta. Con costo 100 y margen 25 %, el precio es 133,34.'}</Text>
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.text }]}>{mode === 'markup' ? 'Recargo sobre costo (%)' : 'Margen sobre venta (%)'}</Text>
      <TextInput accessibilityLabel={mode === 'markup' ? 'Porcentaje de recargo' : 'Porcentaje de margen'} value={percent}
        onChangeText={value => { setPercent(value); setError(''); }} keyboardType="decimal-pad" editable={!busy && canManage} maxLength={24}
        placeholder="Escribe un porcentaje" placeholderTextColor={colors.muted}
        style={[styles.input, { color: colors.text, backgroundColor: colors.background, borderColor: colors.border }]} />
      {!!percent.trim() && !!parsed.error && <Text accessibilityRole="alert" style={[styles.caption, { color: colors.error }]}>{parsed.error}</Text>}
    </View>
    <Text style={[styles.label, { color: colors.text }]}>Redondeo hacia arriba</Text>
    <SegmentedTabs fullWidth value={rounding} options={[{ key: 'cent', label: 'Al centavo' }, { key: 'unit', label: 'Al entero' }]}
      onChange={value => { if (!busy) setRounding(value); }} />
    {!canManage && <Text accessibilityRole="alert" style={[styles.body, { color: colors.error }]}>Tu acceso actual permite consultar el catálogo.</Text>}
    {stale && <View style={[styles.notice, { borderColor: colors.primary, backgroundColor: colors.background }]}>
      <Text style={[styles.body, { color: colors.text }]}>El catálogo cambió mientras calculabas los precios.</Text>
      <PricingAction label="Revisar últimos datos" onPress={refreshBase} disabled={busy} />
    </View>}
    {!!error && <Text accessibilityRole="alert" style={[styles.body, { color: colors.error }]}>{error}</Text>}
    {!!result?.errors && <Text accessibilityRole="alert" style={[styles.body, { color: colors.error }]}>Hay precios fuera del rango permitido. Ajusta el porcentaje o quita esos artículos.</Text>}
    {!!result && !result.changes.length && selected.size > 0 && !result.errors && <Text style={[styles.caption, { color: colors.muted }]}>Los artículos seleccionados ya tienen esta regla y precio.</Text>}
    {!!missingCost && <Text style={[styles.caption, { color: colors.muted }]}>{missingCost} {missingCost === 1 ? 'artículo sin costo registrado conserva su precio' : 'artículos sin costo registrado conservan sus precios'}.</Text>}
    <TextInput accessibilityLabel="Buscar artículos para calcular precios" value={query} onChangeText={value => { setQuery(value); setPage(0); }}
      placeholder="Buscar nombre, código o marca" placeholderTextColor={colors.muted} editable={!busy} autoCorrect={false}
      style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]} />
    <View onLayout={event => { itemsTop.current = event.nativeEvent.layout.y; }} style={styles.row}>
      <PricingAction label="Seleccionar visibles" onPress={() => { if (active() && !stale) setSelected(previous => new Set([...previous, ...shown.slice(currentPage * 20, (currentPage + 1) * 20).filter(item => item.supplierPrice != null).map(item => item.id)])); }} disabled={busy || !canManage || stale} />
      <PricingAction label="Quitar selección" onPress={() => { if (active() && !stale) setSelected(new Set()); }} disabled={busy || !canManage || stale} />
    </View>
    {pages > 1 && paging()}
    {!shown.length && <Text style={[styles.body, { color: colors.muted }]}>No hay artículos para esta búsqueda.</Text>}
    {shown.slice(currentPage * 20, (currentPage + 1) * 20).map(item => {
      const calculated = result?.preview.get(item.id), checked = selected.has(item.id);
      return <Pressable key={item.id} accessibilityRole="checkbox" accessibilityLabel={`Calcular precio de ${item.name}`}
        accessibilityState={{ checked, disabled: !canManage || busy || stale || item.supplierPrice == null }} onPress={() => toggle(item)}
        style={[styles.card, { borderColor: checked ? colors.primary : colors.border, backgroundColor: colors.background, opacity: item.supplierPrice == null ? 0.65 : 1 }]}>
        <View style={styles.row}><Ionicons name={checked ? 'checkbox' : 'square-outline'} size={24} color={checked ? colors.primary : colors.muted} />
          <View style={styles.grow}><Text style={[styles.label, { color: colors.text }]}>{item.name}</Text><Text style={[styles.caption, { color: colors.muted }]}>{[item.sku, item.unit].filter(Boolean).join(' · ')}</Text></View></View>
        <View style={styles.priceRow}><Text style={[styles.caption, { color: colors.muted }]}>Costo: {money(item.supplierPrice)}</Text>
          <Text style={[styles.caption, { color: colors.muted }]}>Actual: {money(item.salePrice)}</Text></View>
        {calculated?.error ? <Text style={[styles.caption, { color: colors.error }]}>{calculated.error}</Text> : calculated?.price != null && <>
          <Text style={[styles.newPrice, { color: colors.primary }]}>Nuevo: {money(calculated.price)}</Text>
          <Text style={[styles.caption, { color: colors.muted }]}>Diferencia: {money(calculated.profit)} · Margen real: {calculated.margin == null ? '—' : calculated.margin + ' %'}</Text>
        </>}
      </Pressable>;
    })}
    {pages > 1 && paging()}
  </FormModal>;
}
function PricingAction({ label, onPress, disabled = false }: { label: string; onPress(): void; disabled?: boolean }) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[styles.smallButton, { borderColor: colors.border, opacity: disabled ? 0.4 : 1 }]}>
    <Text style={[styles.smallText, { color: colors.primary }]}>{label}</Text>
  </Pressable>;
}
const styles = StyleSheet.create({
  body: { fontFamily: 'Poppins', fontSize: 12, lineHeight: 20 }, caption: { fontFamily: 'Poppins', fontSize: 11, lineHeight: 18 },
  label: { fontFamily: 'Poppins-SemiBold', fontSize: 13 }, field: { gap: 7 },
  input: { minHeight: 50, borderWidth: 1, borderRadius: 14, padding: 12, fontFamily: 'Poppins', fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9 }, grow: { flex: 1, minWidth: 0 },
  smallButton: { borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 10, paddingVertical: 9, alignItems: 'center', justifyContent: 'center' },
  smallText: { fontFamily: 'Poppins-SemiBold', fontSize: 11 }, card: { borderWidth: 1, borderRadius: 16, padding: 13, gap: 10 },
  priceRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }, newPrice: { fontFamily: 'Poppins-Bold', fontSize: 16 },
  notice: { borderWidth: 1, borderRadius: 16, padding: 13, gap: 10 },
});
