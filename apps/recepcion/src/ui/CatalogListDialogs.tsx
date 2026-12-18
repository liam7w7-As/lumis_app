import { useReceptionHost, useReceptionStyles } from './ReceptionHost';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { filterDraft, normalizeCatalogText, parseCatalogFilters } from '../lib/catalogFilters';
import type { CatalogExport, CatalogExportOptions, CatalogFilters } from '../lib/catalogFilters';
import type { CatalogProduct, CatalogSnapshot } from '../lib/catalogTypes';
import { catalogDayFromDisplay, catalogDayToDisplay } from '../lib/catalogDate';
import { CatalogDateField } from './CatalogDateField';
import { Heading, Muted } from './catalogUi';
import { Button, colors, describeError, Field, Notice } from './ReceptionScreens';
import { fonts } from './designTokens';
import { Icon, LumisDialog } from './LumisPresentation';
import { VoiceStatus } from './VoiceControls';

function ChoiceRow({ title, selected, onPress, scale, disabled }: {
  title: string;
  selected: boolean;
  onPress: () => void;
  scale: number;
  disabled?: boolean;
}) {
  const styles = useReceptionStyles(baseStyles);
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected, disabled }}
    onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.option, selected && styles.optionSelected, pressed && styles.pressed]}>
    <View importantForAccessibility="no" style={[styles.indicator, selected && styles.indicatorSelected]}>
      {selected && <View style={styles.dot} />}
    </View>
    <Text style={[styles.optionText, { fontSize: 16 * scale }]}>{title}</Text>
  </Pressable>;
}

function FilterChoice({ title, empty, choices, value, scale, onChange }: {
  title: string;
  empty: string;
  choices: readonly { id: string; name: string }[];
  value?: string;
  scale: number;
  onChange: (id?: string) => void;
}) {
  const styles = useReceptionStyles(baseStyles);
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const selectedLabel = choices.find(choice => choice.id === value)?.name ?? empty;
  const search = normalizeCatalogText(query);
  const matches = choices.filter(choice => normalizeCatalogText(choice.name).includes(search));
  const visibleChoices = matches.slice(0, 20);

  function select(id?: string) {
    onChange(id);
    setExpanded(false);
    setQuery('');
  }

  return <View style={styles.group}>
    <Heading scale={scale}>{title}</Heading>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={`${title}. ${selectedLabel}`}
      style={({ pressed }) => [styles.option, pressed && styles.pressed]} onPress={() => setExpanded(value => !value)}>
      <Text style={[styles.optionText, { fontSize: 16 * scale }]}>{selectedLabel}</Text>
      <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={18} />
    </Pressable>
    {expanded && <View style={styles.group}>
      {choices.length > 6 && <Field label={`Buscar ${title.toLocaleLowerCase('es')}`} value={query} onChangeText={setQuery} scale={scale} />}
      <ChoiceRow title={empty} selected={!value} onPress={() => select()} scale={scale} />
      {visibleChoices.map(choice => <ChoiceRow key={choice.id} title={choice.name} selected={choice.id === value}
        onPress={() => select(choice.id)} scale={scale} />)}
      {matches.length > visibleChoices.length && <Muted scale={scale}>Escribe para encontrar más opciones.</Muted>}
      {choices.length > 0 && !matches.length && <Muted scale={scale}>No hay coincidencias.</Muted>}
    </View>}
  </View>;
}

function CatalogSheet({ title, children, footer, onClose, scale, closeDisabled }: {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  scale: number;
  closeDisabled?: boolean;
}) {
  return <LumisDialog title={title} icon={title === 'Filtros' ? 'options-outline' : 'document-text-outline'} sheet scale={scale} onClose={onClose} footer={<><VoiceStatus />{footer}</>} closeDisabled={closeDisabled}>
    {children}
  </LumisDialog>;
}

const artChoices = [
  { label: 'Todos', value: undefined },
  { label: 'Arte pendiente', value: 'pending' },
  { label: 'Arte hecho', value: 'done' },
] as const;

export function CatalogFilterSheet({ catalog, filters, admin, scale, onApply, onClose }: {
  catalog: CatalogSnapshot;
  filters: CatalogFilters;
  admin: boolean;
  scale: number;
  onApply: (filters: CatalogFilters) => void;
  onClose: () => void;
}) {
  const { currency } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const [draft, setDraft] = useState(() => filterDraft(filters));
  const [error, setError] = useState<string>();

  function apply() {
    const result = parseCatalogFilters(draft, admin);
    if ('error' in result) setError(result.error);
    else onApply(result.filters);
  }

  return <CatalogSheet title="Filtros" scale={scale} onClose={onClose} footer={<>
    {!!error && <Notice message={error} scale={scale} />}
    <Button label="Aplicar filtros" onPress={apply} scale={scale} />
    <View style={styles.actions}>
      <View style={styles.flex}><Button label="Limpiar filtros" onPress={() => onApply({})} scale={scale} tone="secondary" /></View>
      <View style={styles.flex}><Button label="Cancelar" onPress={onClose} scale={scale} tone="secondary" /></View>
    </View>
  </>}>
    <FilterChoice title="Categoría" empty="Todas las categorías" choices={catalog.categories} value={draft.categoryId} scale={scale}
      onChange={categoryId => setDraft(current => ({ ...current, categoryId }))} />
    {admin && <FilterChoice title="Proveedor" empty="Todos los proveedores" choices={catalog.suppliers} value={draft.supplierId} scale={scale}
      onChange={supplierId => setDraft(current => ({ ...current, supplierId }))} />}
    <View style={styles.group}>
      <Heading scale={scale}>Estado del arte</Heading>
      {artChoices.map(choice => <ChoiceRow key={choice.label} title={choice.label} scale={scale}
        selected={draft.art === choice.value} onPress={() => setDraft(current => ({ ...current, art: choice.value }))} />)}
    </View>
    {admin && <>
      <View style={styles.group}>
        <Heading scale={scale}>Fecha de registro</Heading>
        <View style={styles.fields}>
          <View style={styles.fieldWide}><CatalogDateField label="Fecha desde" value={catalogDayFromDisplay(draft.from) ?? ''}
            scale={scale} optionalClear onChange={iso => { setDraft(current => ({ ...current, from: catalogDayToDisplay(iso) })); setError(undefined); }} /></View>
          <View style={styles.fieldWide}><CatalogDateField label="Fecha hasta" value={catalogDayFromDisplay(draft.to) ?? ''}
            scale={scale} optionalClear onChange={iso => { setDraft(current => ({ ...current, to: catalogDayToDisplay(iso) })); setError(undefined); }} /></View>
        </View>
      </View>
      <View style={styles.group}>
        <Heading scale={scale}>Precio de venta</Heading>
        <View style={styles.fields}>
          <View style={[styles.field, scale > 1.12 && styles.fieldWide]}><Field label={`Mínimo (${currency})`} keyboardType="decimal-pad" value={draft.minPrice}
            maxLength={13} scale={scale} onChangeText={minPrice => setDraft(current => ({ ...current, minPrice }))} /></View>
          <View style={[styles.field, scale > 1.12 && styles.fieldWide]}><Field label={`Máximo (${currency})`} keyboardType="decimal-pad" value={draft.maxPrice}
            maxLength={13} scale={scale} onChangeText={maxPrice => setDraft(current => ({ ...current, maxPrice }))} /></View>
        </View>
      </View>
    </>}
  </CatalogSheet>;
}

const priceOptions = [
  { label: 'Sin precios', value: 'none' },
  { label: 'Precio de venta', value: 'sale' },
  { label: 'Costo promedio de compra (PPP)', value: 'purchase' },
  { label: 'Precio de venta y PPP', value: 'both' },
] as const;

export function CatalogExportDialog({ visibleProducts, selectedProducts, summary, onExport, onClose, scale }: {
  visibleProducts: readonly CatalogProduct[];
  selectedProducts: readonly CatalogProduct[];
  summary: (includePriceRange: boolean) => string;
  onExport: CatalogExport;
  onClose: () => void;
  scale: number;
}) {
  const styles = useReceptionStyles(baseStyles);
  const [scope, setScope] = useState<'selected' | 'visible'>(() => selectedProducts.length ? 'selected' : 'visible');
  const [prices, setPrices] = useState<CatalogExportOptions['prices']>('none');
  const [withPhoto, setWithPhoto] = useState(false);
  const [busy, setBusy] = useState<'preview' | 'download' | null>(null);
  const [error, setError] = useState<string>();
  const exporting = useRef(false);
  const products = scope === 'selected' ? selectedProducts : visibleProducts;

  async function exportList(action: 'preview' | 'download') {
    if (exporting.current || !products.length) return;
    exporting.current = true;
    setBusy(action);
    setError(undefined);
    try {
      const includePriceRange = prices === 'sale' || prices === 'both';
      const result = await onExport(products, { prices, withPhoto }, action,
        scope === 'selected' ? 'Selección manual' : summary(includePriceRange));
      if (result !== false) onClose();
    } catch (cause) {
      setError(describeError(cause, 'No se pudo preparar el PDF. Inténtalo de nuevo.'));
    } finally {
      exporting.current = false;
      setBusy(null);
    }
  }

  return <CatalogSheet title="Exportar PDF" closeDisabled={busy !== null} onClose={() => { if (!exporting.current) onClose(); }} scale={scale} footer={<>
    {!!error && <Notice message={error} scale={scale} />}
    <View style={styles.actions}>
      <View style={styles.flex}><Button label="Ver" scale={scale} tone="secondary" busy={busy === 'preview'}
        disabled={!!busy || !products.length} onPress={() => void exportList('preview')} /></View>
      <View style={styles.flex}><Button label="Descargar" scale={scale} busy={busy === 'download'}
        disabled={!!busy || !products.length} onPress={() => void exportList('download')} /></View>
    </View>
    <Button label="Cancelar" onPress={onClose} scale={scale} tone="secondary" disabled={!!busy} />
  </>}>
    <View style={styles.group}>
      <Heading scale={scale}>Productos</Heading>
      {selectedProducts.length > 0 && <ChoiceRow title={`Seleccionados (${selectedProducts.length})`} selected={scope === 'selected'}
        scale={scale} disabled={!!busy} onPress={() => setScope('selected')} />}
      <ChoiceRow title={`Resultados actuales (${visibleProducts.length})`} selected={scope === 'visible'}
        scale={scale} disabled={!!busy || !visibleProducts.length} onPress={() => setScope('visible')} />
    </View>
    <View style={styles.group}>
      <Heading scale={scale}>Precios</Heading>
      {priceOptions.map(option => <ChoiceRow key={option.value} title={option.label} selected={prices === option.value}
        scale={scale} disabled={!!busy} onPress={() => setPrices(option.value)} />)}
    </View>
    <View style={styles.group}>
      <Heading scale={scale}>Fotos</Heading>
      <ChoiceRow title="Sin foto" selected={!withPhoto} scale={scale} disabled={!!busy} onPress={() => setWithPhoto(false)} />
      <ChoiceRow title="Con foto" selected={withPhoto} scale={scale} disabled={!!busy} onPress={() => setWithPhoto(true)} />
    </View>
  </CatalogSheet>;
}

const baseStyles = StyleSheet.create({
  flex: { flex: 1 },
  group: { gap: 8 },
  option: {
    minHeight: 48, paddingHorizontal: 12, paddingVertical: 9, gap: 11,
    flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12,
    borderColor: colors.border, backgroundColor: colors.surface,
  },
  optionSelected: { borderColor: colors.accent, backgroundColor: colors.tint },
  optionText: { flex: 1, color: colors.text, fontFamily: fonts.medium },
  indicator: { width: 22, height: 22, borderRadius: 11, borderColor: colors.muted, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  indicatorSelected: { borderColor: colors.accent },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  pressed: { opacity: 0.72 },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  field: { flexBasis: 135, flexGrow: 1 },
  fieldWide: { flexBasis: '100%' },
  actions: { flexDirection: 'row', gap: 9 },
});
