import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type ScrollView } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { SupplierCatalog } from '../../../../api/src/contracts/supplierCatalog';
import { FormModal } from '../../components/FormModal';
import { PrimaryButton } from '../../components/PrimaryButton';
import { useTheme } from '../../theme/ThemeContext';
import { feedback } from '../../lib/feedback';
import { formatMoney } from '../../lib/format';
import { catalogSearchKey } from '../ui/catalogFormModel';
import type { CatalogUpdateRequest } from './coordinator';
import { catalogUpdateFingerprint, catalogUpdateSnapshot, compareCatalogUpdate, defaultUpdatePreferences, type CatalogUpdatePlan, type UpdateItem, type UpdateLinks, type UpdateRow } from './model';

export interface CatalogUpdateConfirmation { expectedVersion: number; baselineFingerprint: string; items: CatalogUpdatePlan['items']; inactiveItemIds: string[] }
type Section = UpdateRow['kind'] | 'missing' | 'all';
const captions: Record<Section, string> = { all: 'Todos', new: 'Nuevos', changed: 'Cambios', same: 'Iguales', unresolved: 'Por vincular', missing: 'Ausentes' };
const PAGE_SIZE = 20;

export function SupplierCatalogUpdateReview({ request, catalog, items, allowed, onClose, onConfirm }: {
  request: CatalogUpdateRequest; catalog: SupplierCatalog | null; items: readonly UpdateItem[]; allowed: boolean;
  onClose(): void; onConfirm(value: CatalogUpdateConfirmation): Promise<void>;
}) {
  const { colors } = useTheme();
  const [baseline, setBaseline] = useState(() => catalogUpdateSnapshot(request.catalog, request.items));
  const [preferences, setPreferences] = useState({ ...defaultUpdatePreferences });
  const [links, setLinks] = useState<UpdateLinks>({}), [section, setSection] = useState<Section>('all'), [page, setPage] = useState(0);
  const [linking, setLinking] = useState<string | null>(null), [search, setSearch] = useState(''), [saving, setSaving] = useState(false);
  const locked = useRef(false), alive = useRef(true);
  const scrollRef = useRef<ScrollView>(null), reviewTop = useRef(0);
  useLayoutEffect(() => { scrollRef.current?.scrollTo({ y: reviewTop.current, animated: false }); }, [page, section]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const plan = useMemo(() => compareCatalogUpdate(baseline.catalog.id, request.incoming, baseline.items, links, preferences), [baseline, request.incoming, links, preferences]);
  const baselineFingerprint = useMemo(() => catalogUpdateFingerprint(baseline.catalog, baseline.items), [baseline]);
  const latestFingerprint = useMemo(() => catalog ? catalogUpdateFingerprint(catalog, items) : '', [catalog, items]);
  const stale = !catalog || latestFingerprint !== baselineFingerprint;
  const row = plan.rows.find(value => value.incoming.id === linking);
  const taken = new Set(plan.rows.filter(value => value.incoming.id !== linking && value.existing).map(value => value.existing!.id));
  const term = catalogSearchKey(search);
  const choices = baseline.items.filter(value => !taken.has(value.id) && (!term || catalogSearchKey([value.name, value.sku, value.brand, value.unit].join(' ')).includes(term)))
    .sort((first, second) => Number(row?.candidates.some(value => value.id === second.id)) - Number(row?.candidates.some(value => value.id === first.id))).slice(0, 40);
  const visibleRows = section === 'missing' ? [] : plan.rows.filter(value => section === 'all' || value.kind === section);
  const visibleMissing = section === 'missing' ? plan.missing : [];
  const count = section === 'missing' ? visibleMissing.length : visibleRows.length, pages = Math.max(1, Math.ceil(count / PAGE_SIZE)), current = Math.min(page, pages - 1);
  const blocked = !allowed || saving || stale, canConfirm = !blocked && !plan.issues.length && !plan.counts.unresolved && !!request.incoming.length;
  const price = (value: string | number | boolean | null) => value === null ? 'Sin precio' : typeof value === 'number' ? formatMoney(value, baseline.catalog.currency)
    : typeof value === 'boolean' ? value ? 'Disponible' : 'No disponible' : value || 'Vacío';
  const confirm = async () => {
    if (!canConfirm || locked.current || !alive.current) return;
    locked.current = true; setSaving(true);
    try { await onConfirm({ expectedVersion: baseline.catalog.version, baselineFingerprint, items: plan.items, inactiveItemIds: plan.inactiveItemIds }); }
    catch (failure) { if (alive.current) feedback.error('No se pudo guardar la actualización', failure instanceof Error ? failure.message : 'Vuelve a intentarlo. La comparación sigue disponible.'); }
    finally { locked.current = false; if (alive.current) setSaving(false); }
  };
  const checkbox = (label: string, checked: boolean, action: () => void) => <Pressable accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked }}
    disabled={blocked} onPress={() => { if (!blocked) action(); }} style={styles.option}>
    <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={24} color={checked ? colors.primary : colors.muted} /><Text style={[styles.body, { color: colors.text, flex: 1 }]}>{label}</Text>
  </Pressable>;
  const navigation = <View style={styles.pager}>
    {([['Primera página de comparación', 'play-back-outline', 0, current === 0], ['Anterior página de comparación', 'chevron-back', current - 1, current === 0],
      ['Siguiente página de comparación', 'chevron-forward', current + 1, current + 1 >= pages], ['Última página de comparación', 'play-forward-outline', pages - 1, current + 1 >= pages]] as const)
      .map(([label, icon, next, inactive], index) => <View key={label} style={index === 2 ? styles.pageAfter : undefined}><Pressable accessibilityRole="button" accessibilityLabel={label} disabled={inactive}
        onPress={() => setPage(next)} style={[styles.icon, { opacity: inactive ? 0.35 : 1 }]}><Ionicons name={icon} size={22} color={colors.primary} /></Pressable></View>)}
    <Text style={[styles.pageNumber, { color: colors.muted }]}>{current + 1}/{pages}</Text>
  </View>;
  return <>
    <FormModal visible title="Revisar actualización" icon="git-compare-outline" scrollRef={scrollRef} onClose={() => { if (!locked.current) onClose(); }}
      footer={<PrimaryButton title="Confirmar actualización" icon="checkmark" loading={saving} disabled={!canConfirm} onPress={() => { void confirm(); }} />}>
      <Text style={[styles.heading, { color: colors.text }]}>{baseline.catalog.name}</Text>
      <Text style={[styles.caption, { color: colors.muted }]}>{request.source.name}</Text>
      <View style={styles.summary}>{(['new', 'changed', 'same', 'unresolved', 'missing'] as const).map(value => <Pressable key={value} accessibilityRole="button" accessibilityLabel={`Ver ${captions[value].toLowerCase()}`}
        onPress={() => { setSection(value); setPage(0); }} style={[styles.stat, { backgroundColor: colors.background, borderColor: section === value ? colors.primary : colors.border }]}>
        <Text style={[styles.statNumber, { color: value === 'unresolved' && plan.counts[value] ? colors.error : colors.text }]}>{plan.counts[value]}</Text>
        <Text style={[styles.caption, { color: colors.muted }]}>{captions[value]}</Text></Pressable>)}</View>
      {stale && <View accessibilityRole="alert" style={[styles.notice, { borderColor: colors.error, backgroundColor: colors.background }]}>
        <Text style={[styles.body, { color: colors.error }]}>{catalog ? 'El catálogo cambió mientras lo revisabas. Actualiza la comparación antes de confirmar.' : 'Este catálogo ya no está disponible.'}</Text>
        {catalog && <Pressable accessibilityRole="button" accessibilityLabel="Actualizar comparación" disabled={saving} onPress={() => {
          setBaseline(catalogUpdateSnapshot(catalog, items)); setLinks({}); setPage(0); setLinking(null);
        }} style={styles.option}><Ionicons name="refresh-outline" size={21} color={colors.primary} /><Text style={[styles.action, { color: colors.primary }]}>Actualizar comparación</Text></Pressable>}
      </View>}
      <Text style={[styles.caption, { color: colors.muted }]}>{preferences.recalculate
        ? 'Se recalculan los precios que tienen una regla guardada.' : 'Se conservan tus precios de venta y sus reglas.'}{' '}{preferences.markMissingInactive
        ? 'Los artículos ausentes quedarán no disponibles, sin borrarse.' : 'Los artículos ausentes permanecen en el catálogo.'}</Text>
      {checkbox('Conservar datos actuales cuando el campo importado esté vacío', preferences.preserveEmpty, () => setPreferences(value => ({ ...value, preserveEmpty: !value.preserveEmpty })))}
      {checkbox('Recalcular precios de venta con las reglas guardadas', preferences.recalculate, () => setPreferences(value => ({ ...value, recalculate: !value.recalculate })))}
      {!!plan.missing.length && checkbox('Marcar los artículos ausentes como no disponibles', preferences.markMissingInactive, () => setPreferences(value => ({ ...value, markMissingInactive: !value.markMissingInactive })))}
      {!!plan.counts.unresolved && <Text accessibilityRole="alert" style={[styles.body, { color: colors.error }]}>Vincula los artículos sin código o confirma que se registrarán como nuevos.</Text>}
      {plan.issues.map((issue, index) => <Text key={index} accessibilityRole="alert" style={[styles.body, { color: colors.error }]}>{issue.message}</Text>)}
      <View onLayout={event => { reviewTop.current = event.nativeEvent.layout.y; }} style={styles.sectionRow}><Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{captions[section]} ({count})</Text>
        {section !== 'all' && <Pressable accessibilityRole="button" onPress={() => { setSection('all'); setPage(0); }} style={styles.icon}><Text style={[styles.action, { color: colors.primary }]}>Ver todos</Text></Pressable>}</View>
      {pages > 1 && navigation}
      {visibleRows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(value => <View key={value.incoming.id} style={[styles.card, { borderColor: value.kind === 'unresolved' ? colors.error : colors.border, backgroundColor: colors.background }]}>
        <Text style={[styles.caption, { color: value.kind === 'unresolved' ? colors.error : colors.muted }]}>{captions[value.kind]}{value.incoming.sku ? ` · ${value.incoming.sku}` : ' · Sin código'}</Text>
        <Text style={[styles.heading, { color: colors.text }]}>{value.incoming.name}</Text>
        {!!value.existing && <Text style={[styles.caption, { color: colors.muted }]}>Vinculado a {value.existing.name}</Text>}
        {value.kind === 'new' && <Text style={[styles.body, { color: colors.text }]}>Costo {price(value.output?.supplierPrice ?? null)} · Venta {price(value.output?.salePrice ?? null)}</Text>}
        {value.changes.map(change => <View key={change.field} style={styles.diff}><Text style={[styles.caption, { color: colors.muted }]}>{change.label}</Text>
          <Text style={[styles.body, { color: colors.text }]}>{price(change.before)} → {price(change.after)}</Text></View>)}
        {value.warnings.map((warning, index) => <Text key={index} style={[styles.caption, { color: colors.muted }]}>{warning}</Text>)}
        {!value.incoming.sku.trim() && <Pressable accessibilityRole="button" accessibilityLabel={`Vincular ${value.incoming.name}`} disabled={blocked}
          onPress={() => { setLinking(value.incoming.id); setSearch(''); }} style={[styles.linkButton, { borderColor: colors.primary, opacity: blocked ? 0.4 : 1 }]}>
          <Ionicons name="link-outline" size={20} color={colors.primary} /><Text style={[styles.action, { color: colors.primary }]}>{value.kind === 'unresolved' ? 'Resolver coincidencia' : value.existing ? 'Cambiar vínculo' : 'Vincular a un artículo'}</Text></Pressable>}
      </View>)}
      {visibleMissing.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(value => <View key={value.id} style={[styles.card, { borderColor: colors.border, backgroundColor: colors.background }]}>
        <Text style={[styles.heading, { color: colors.text }]}>{value.name}</Text><Text style={[styles.caption, { color: colors.muted }]}>{value.sku || 'Sin código'} · {preferences.markMissingInactive ? 'Quedará no disponible' : 'Se conservará'}</Text></View>)}
      {pages > 1 && navigation}
    </FormModal>
    <FormModal visible={!!row} title="Vincular artículo" icon="link-outline" onClose={() => setLinking(null)}>
      <Text style={[styles.heading, { color: colors.text }]}>{row?.incoming.name}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Registrar como artículo nuevo" disabled={blocked} onPress={() => { if (row && !blocked) { setLinks(value => ({ ...value, [row.incoming.id]: 'new' })); setLinking(null); } }}
        style={[styles.linkButton, { borderColor: colors.primary }]}><Ionicons name="add-outline" size={21} color={colors.primary} /><Text style={[styles.action, { color: colors.primary }]}>Registrar como nuevo</Text></Pressable>
      <TextInput accessibilityLabel="Buscar artículo para vincular" value={search} onChangeText={setSearch} placeholder="Nombre, código o marca" placeholderTextColor={colors.muted}
        autoCorrect={false} style={[styles.search, { borderColor: colors.border, color: colors.text }]} />
      {choices.map(value => <Pressable key={value.id} accessibilityRole="button" accessibilityLabel={`Vincular con ${value.name}`} disabled={blocked}
        onPress={() => { if (row && !blocked) { setLinks(current => ({ ...current, [row.incoming.id]: value.id })); setLinking(null); } }} style={[styles.card, { borderColor: colors.border, backgroundColor: colors.background }]}>
        <Text style={[styles.heading, { color: colors.text }]}>{value.name}</Text><Text style={[styles.caption, { color: colors.muted }]}>{[value.sku, value.brand, value.unit].filter(Boolean).join(' · ')}</Text></Pressable>)}
      {!choices.length && <Text style={[styles.body, { color: colors.muted }]}>No hay coincidencias disponibles. Prueba otro nombre o regístralo como nuevo.</Text>}
      {choices.length === 40 && <Text style={[styles.caption, { color: colors.muted }]}>Escribe un nombre o código para encontrar otros artículos.</Text>}
    </FormModal>
  </>;
}

const styles = StyleSheet.create({
  body: { fontFamily: 'Poppins', fontSize: 12, lineHeight: 20 }, caption: { fontFamily: 'Poppins', fontSize: 11, lineHeight: 18 }, heading: { fontFamily: 'Poppins-SemiBold', fontSize: 13, lineHeight: 22 },
  summary: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, stat: { flexGrow: 1, minWidth: 80, minHeight: 70, borderWidth: 1, borderRadius: 18, padding: 10 }, statNumber: { fontFamily: 'Poppins-Bold', fontSize: 22 },
  option: { minHeight: 48, flexDirection: 'row', gap: 10, alignItems: 'center' }, notice: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 8 },
  card: { borderWidth: 1, borderRadius: 18, padding: 13, gap: 7 }, diff: { gap: 2 }, action: { fontFamily: 'Poppins-SemiBold', fontSize: 12 },
  linkButton: { minHeight: 48, borderWidth: 1, borderRadius: 28, padding: 10, gap: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  search: { minHeight: 50, borderWidth: 1, borderRadius: 14, padding: 12, fontFamily: 'Poppins', fontSize: 13 }, sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pager: { flexDirection: 'row', alignItems: 'center', gap: 4, position: 'relative' }, icon: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }, pageAfter: { marginLeft: 'auto' },
  pageNumber: { position: 'absolute', alignSelf: 'center', left: '42%', fontFamily: 'Poppins', fontSize: 12 },
});
