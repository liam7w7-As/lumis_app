import { useReceptionHost, useReceptionStyles } from './ReceptionHost';
import { hexToHsl, hslToHex } from '../../../mobile/src/lib/brandColors';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { createCatalogId } from '../lib/catalogId';
import { CATALOG_LIMITS } from '../lib/catalogTypes';
import type { CatalogCategory, CatalogProductInput, CatalogSupplier } from '../lib/catalogTypes';
import { Card, CatalogDialog, CatalogField, DetectedHint, Heading, Muted, normalizeCatalogText } from './catalogUi';
import { Button, colors, Notice } from './ReceptionScreens';
import { fonts, shape } from './designTokens';
import { Icon } from './LumisPresentation';
import type { MeasurementDraft } from '../lib/catalogUnits';
import { CatalogUnitField } from './CatalogUnitField';

export type Choice<T> = { value: T; created: boolean };
export type SizeDraft = MeasurementDraft;
type NamedItem = { id: string; name: string };
type ChoiceProps<T extends NamedItem> = { value: Choice<T> | null; onChange: (value: Choice<T>) => void; scale: number; error?: string; disabled?: boolean; detected?: boolean };
type Finish = CatalogProductInput['finishes'][number];

function ChoiceTrigger({ label, value, onPress, scale, error, disabled }: {
  label: string; value: string | undefined; onPress: () => void; scale: number; error?: string; disabled?: boolean;
}) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  return (
    <View style={styles.choice}>
      <Text style={[styles.label, { fontSize: 14 * scale }]}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}. ${value ?? 'Seleccionar'}`} disabled={disabled} accessibilityState={{ disabled }} onPress={onPress} style={[styles.trigger, error && styles.invalid]}>
        <Text style={[styles.triggerValue, { color: value ? colors.text : colors.muted, fontSize: 16 * scale }]}>{value ?? 'Seleccionar'}</Text>
        <Icon name="chevron-down" size={18} color={colors.muted} />
      </Pressable>
      {error && <Text accessibilityLiveRegion="polite" style={[styles.errorMessage, { fontSize: 15 * scale }]}>{error}</Text>}
    </View>
  );
}

function ChoiceSearch<T extends NamedItem>({ items, label, onSelect, onCreate, onClose, scale }: {
  items: readonly T[]; label: string; onSelect: (value: T) => void; onCreate: (name: string) => void; onClose: () => void; scale: number;
}) {
  const [query, setQuery] = useState('');
  const search = normalizeCatalogText(query);
  const options = items.filter(item => normalizeCatalogText(item.name).includes(search));
  return (
    <>
      <CatalogField label={`Buscar ${label}`} value={query} onChangeText={setQuery} maxLength={120} scale={scale} />
      {options.slice(0, 20).map(item => <Button key={item.id} label={item.name} onPress={() => onSelect(item)} scale={scale} tone="secondary" />)}
      {options.length > 20 && <Muted scale={scale}>Escribe más letras para encontrar el resultado.</Muted>}
      {!options.length && <Muted scale={scale}>{query.trim() ? 'No hay coincidencias.' : 'La lista está vacía.'}</Muted>}
      {search && !items.some(item => normalizeCatalogText(item.name) === search) && <Button label={`Añadir ${label} «${query.trim()}»`} onPress={() => onCreate(query.trim())} scale={scale} />}
      {!search && <Button label={`Añadir ${label}`} onPress={() => onCreate('')} scale={scale} />}
      <Button label="Cancelar" onPress={onClose} scale={scale} tone="secondary" />
    </>
  );
}

export function CategoryField({ categories, value, onChange, scale, error, detected }: ChoiceProps<CatalogCategory> & { categories: readonly CatalogCategory[] }) {
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string>();
  const choices = value?.created ? [...categories, value.value] : categories;

  function close() { setOpen(false); setNewName(null); setNameError(undefined); }

  function select(next: Choice<CatalogCategory>) {
    onChange(next);
    close();
  }

  function save() {
    const name = newName?.trim();
    if (!name) { setNameError('Escribe el nombre de la categoría.'); return; }
    const existing = choices.find(category => normalizeCatalogText(category.name) === normalizeCatalogText(name));
    if (existing) select({ value: existing, created: value?.created === true && value.value.id === existing.id });
    else select({ value: { id: createCatalogId(), name }, created: true });
  }

  return (
    <>
      <ChoiceTrigger label="Categoría" value={value?.value.name} scale={scale} error={error} onPress={() => setOpen(true)} />
      {detected && <DetectedHint scale={scale} />}
      {open && <CatalogDialog title={newName === null ? 'Elegir categoría' : 'Nueva categoría'} onClose={close} scale={scale}>
        {newName === null ? <ChoiceSearch items={choices} label="categoría" scale={scale} onCreate={setNewName} onClose={close} onSelect={selected => select({ value: selected, created: value?.created === true && value.value.id === selected.id })} /> : (
          <>
            <CatalogField label="Nombre de la categoría" scale={scale} value={newName} onChangeText={next => { setNewName(next); setNameError(undefined); }} maxLength={120} error={nameError} />
            <Button label="Elegir categoría" onPress={save} scale={scale} />
            <Button label="Volver a la lista" onPress={() => { setNewName(null); setNameError(undefined); }} scale={scale} tone="secondary" />
          </>
        )}
      </CatalogDialog>}
    </>
  );
}

const supplierFields = [
  { field: 'name', label: 'Nombre del proveedor', maxLength: 120, keyboardType: 'default' },
  { field: 'phone', label: 'Teléfono (opcional)', maxLength: 50, keyboardType: 'phone-pad' },
  { field: 'nit', label: 'NIT (opcional)', maxLength: 40, keyboardType: 'default' },
  { field: 'address', label: 'Dirección (opcional)', maxLength: 250, keyboardType: 'default' },
  { field: 'contact', label: 'Persona de contacto (opcional)', maxLength: 120, keyboardType: 'default' },
] as const;

export function SupplierField({ suppliers, value, onChange, scale, error, disabled, detected }: ChoiceProps<CatalogSupplier> & { suppliers: readonly CatalogSupplier[] }) {
  const [open, setOpen] = useState(false);
  const [entry, setEntry] = useState<Omit<CatalogSupplier, 'id'> | null>(null);
  const [nameError, setNameError] = useState<string>();
  const choices = value?.created ? [...suppliers, value.value] : suppliers;

  function close() { setOpen(false); setEntry(null); setNameError(undefined); }

  function select(next: Choice<CatalogSupplier>) {
    onChange(next);
    close();
  }

  function save() {
    const name = entry?.name.trim();
    if (!entry || !name) { setNameError('Escribe el nombre del proveedor.'); return; }
    const existing = suppliers.find(supplier => normalizeCatalogText(supplier.name) === normalizeCatalogText(name));
    if (existing) {
      select({ value: existing, created: value?.created === true && value.value.id === existing.id });
      return;
    }
    select({ value: { id: value?.created ? value.value.id : createCatalogId(), name, phone: entry.phone.trim(), nit: entry.nit.trim(), address: entry.address.trim(), contact: entry.contact.trim() }, created: true });
  }

  return (
    <>
      <ChoiceTrigger label="Proveedor" value={value?.value.name} scale={scale} error={error} onPress={() => setOpen(true)} disabled={disabled} />
      {detected && <DetectedHint scale={scale} />}
      {value?.created && <Button label="Revisar datos del proveedor" scale={scale} tone="secondary" disabled={disabled}
        onPress={() => { setEntry(value.value); setOpen(true); }} />}
      {open && <CatalogDialog title={entry ? 'Nuevo proveedor' : 'Elegir proveedor'} onClose={close} scale={scale}>
        {entry ? (
          <>
            {supplierFields.map(({ field, label, maxLength, keyboardType }) => (
              <CatalogField key={field} label={label} scale={scale} value={entry[field]} onChangeText={next => {
                setEntry({ ...entry, [field]: next });
                if (field === 'name') setNameError(undefined);
              }} maxLength={maxLength} keyboardType={keyboardType} error={field === 'name' ? nameError : undefined} />
            ))}
            <Button label="Elegir proveedor" onPress={save} scale={scale} />
            <Button label="Volver a la lista" onPress={() => { setEntry(null); setNameError(undefined); }} scale={scale} tone="secondary" />
          </>
        ) : <ChoiceSearch items={choices} label="proveedor" scale={scale} onCreate={name => setEntry({ name, phone: '', nit: '', address: '', contact: '' })} onClose={close} onSelect={selected => select({ value: selected, created: value?.created === true && value.value.id === selected.id })} />}
      </CatalogDialog>}
    </>
  );
}

const finishesPreset: Finish[] = [
  { name: 'Negro', color: '#202025' }, { name: 'Blanco', color: '#FFFFFF' }, { name: 'Plateado', color: '#B2B7BF' },
  { name: 'Dorado', color: '#BD9138' }, { name: 'Oro rosa', color: '#BE7972' }, { name: 'Madera clara', color: '#C79F75' },
  { name: 'Madera gris', color: '#827A6D' }, { name: 'Madera café', color: '#775046' },
];
const finishHues = ['Rojo', 'Naranja', 'Amarillo', 'Lima', 'Verde', 'Menta', 'Cian', 'Celeste', 'Azul', 'Violeta', 'Magenta', 'Rosa'];
const tonesPreset = ['Cálida', 'Neutra', 'Fría'];

function ChoiceChip({ label, color, checked, onPress, scale }: { label: string; color?: string; checked: boolean; onPress: () => void; scale: number }) {
  const styles = useReceptionStyles(baseStyles);
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={onPress} style={[styles.chip, checked && styles.checked]}>
      {color && <View style={[styles.swatch, { backgroundColor: color }]} />}
      <Text style={[styles.chipLabel, { fontSize: 15 * scale }]}>{checked ? '✓ ' : ''}{label}</Text>
    </Pressable>
  );
}

function CustomTechnical({ kind, onClose, onSave, scale }: { kind: 'finish' | 'tone'; onClose: () => void; onSave: (name: string, color: string) => void; scale: number }) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const isFinish = kind === 'finish';
  const [name, setName] = useState('');
  const [color, setColor] = useState('');
  const [invalid, setInvalid] = useState(false);
  const validColor = /^#[0-9a-f]{6}$/i.test(color.trim());
  const [hue, saturation] = hexToHsl(validColor ? color : '#5036BB');

  function save() {
    if (!name.trim() || (isFinish && !validColor)) { setInvalid(true); return; }
    onSave(name.trim(), color.trim().toUpperCase());
  }

  return (
    <CatalogDialog title={isFinish ? 'Nuevo acabado' : 'Nuevo tono de luz'} scale={scale} onClose={onClose}>
      <CatalogField label="Nombre" value={name} onChangeText={setName} maxLength={80} scale={scale} error={invalid && !name.trim() ? 'Escribe un nombre.' : undefined} />
      {isFinish && (
        <>
          <Muted scale={scale}>Elige un color</Muted>
          <View style={styles.chips}>{finishesPreset.map(option => (
            <ChoiceChip key={option.name} label={option.name} color={option.color} checked={option.color === color.toUpperCase()} onPress={() => setColor(option.color)} scale={scale} />
          ))}</View>
          <View style={styles.chips}>
            {finishHues.map((label, index) => {
              const hex = hslToHex(index * 30, 0.82, 0.50);
              return <Pressable key={label} accessibilityRole="button" accessibilityLabel={`Elegir color ${label}`}
                accessibilityState={{ selected: hex.toLowerCase() === color.toLowerCase() }}
                onPress={() => setColor(hex.toUpperCase())}
                style={[styles.finishSwatch, { backgroundColor: hex, borderColor: hex.toLowerCase() === color.toLowerCase() ? colors.accent : colors.border }]} />;
            })}
          </View>
          <View style={styles.chips}>
            {[{ label: 'Claro', value: .78 }, { label: 'Medio', value: .50 }, { label: 'Oscuro', value: .25 }].map(tone => {
              const hex = hslToHex(hue, saturation, tone.value).toUpperCase();
              return <ChoiceChip key={tone.label} label={tone.label} color={hex} checked={hex === color.toUpperCase()} onPress={() => setColor(hex)} scale={scale} />;
            })}
          </View>
          <CatalogField label="Código de color" value={color} onChangeText={setColor} autoCapitalize="characters" placeholder="#5036BB" maxLength={7} scale={scale} error={invalid && !validColor ? 'Usa un código de seis caracteres después de #.' : undefined} />
        </>
      )}
      <Button label="Añadir" onPress={save} scale={scale} />
      <Button label="Cancelar" onPress={onClose} scale={scale} tone="secondary" />
    </CatalogDialog>
  );
}

export function TechnicalEditor({ scale, finishes, onFinishes, sizes, onSizes, sizeError, tones, onTones, detected, units, onAddUnit }: {
  scale: number;
  finishes: Finish[];
  onFinishes: (next: Finish[]) => void;
  sizes: SizeDraft[];
  onSizes: (next: SizeDraft[]) => void;
  sizeError?: string;
  tones: string[];
  onTones: (next: string[]) => void;
  detected?: ReadonlySet<string>;
  units: readonly string[];
  onAddUnit(name: string): Promise<void>;
}) {
  const styles = useReceptionStyles(baseStyles);
  const [dialog, setDialog] = useState<'finish' | 'tone' | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const finishOptions = [...finishesPreset, ...finishes.filter(finish => !finishesPreset.some(option => option.name === finish.name && option.color === finish.color))];
  const toneOptions = [...tonesPreset, ...tones.filter(tone => !tonesPreset.includes(tone))];

  function toggleFinish(next: Finish) {
    const match = finishes.find(finish => finish.name === next.name && finish.color === next.color);
    if (match) onFinishes(finishes.filter(finish => finish !== match));
    else if (finishes.length < CATALOG_LIMITS.technicalRows) onFinishes([...finishes, next]);
    else setLimitReached(true);
  }

  function toggleTone(next: string) {
    if (tones.includes(next)) onTones(tones.filter(tone => tone !== next));
    else if (tones.length < CATALOG_LIMITS.technicalRows) onTones([...tones, next]);
    else setLimitReached(true);
  }

  function addCustom(name: string, color: string) {
    if (dialog === 'finish' && !finishes.some(finish => normalizeCatalogText(finish.name) === normalizeCatalogText(name) && finish.color === color)) toggleFinish({ name, color });
    if (dialog === 'tone' && !tones.some(tone => normalizeCatalogText(tone) === normalizeCatalogText(name))) {
      toggleTone(tonesPreset.find(tone => normalizeCatalogText(tone) === normalizeCatalogText(name)) ?? name);
    }
    setDialog(null);
  }

  return (
    <>
      <Muted scale={scale}>Completa las características que correspondan.</Muted>
      <Card>
        <Heading scale={scale}>Acabados</Heading>
        {detected?.has('finishes') && <DetectedHint scale={scale} />}
        <View style={styles.chips}>{finishOptions.map(finish => (
          <ChoiceChip key={`${finish.name}-${finish.color}`} label={finish.name} color={finish.color} checked={finishes.some(item => item.name === finish.name && item.color === finish.color)} onPress={() => toggleFinish(finish)} scale={scale} />
        ))}</View>
        <Button label="Añadir acabado" onPress={() => setDialog('finish')} scale={scale} tone="secondary" disabled={finishes.length >= CATALOG_LIMITS.technicalRows} />
      </Card>
      <Card>
        <Heading scale={scale}>Medidas</Heading>
        {(detected?.has('sizes') || detected?.has('measurements')) && <DetectedHint scale={scale} />}
        {sizes.map((size, index) => (
          <View key={size.key} style={styles.sizeRow}>
            <CatalogField label="Característica (opcional)" scale={scale} value={size.name} placeholder="Ej. Peso, Largo, Capacidad" maxLength={80}
              onChangeText={name => onSizes(sizes.map(row => row.key === size.key ? { ...row, name } : row))} />
            <View style={styles.sizeInputs}>
              <View style={styles.sizeInput}><CatalogField label="Valor" scale={scale} value={size.value} maxLength={12} keyboardType="numbers-and-punctuation"
                onChangeText={value => onSizes(sizes.map(row => row.key === size.key ? { ...row, value } : row))} /></View>
              <View style={styles.sizeInput}><CatalogUnitField label="Unidad" units={units} value={size.unit} scale={scale} onAdd={onAddUnit}
                onChange={unit => onSizes(sizes.map(row => row.key === size.key ? { ...row, unit } : row))} /></View>
            </View>
            <Button label={`Quitar medida ${index + 1}`} onPress={() => onSizes(sizes.filter(row => row.key !== size.key))} scale={scale} tone="secondary" />
          </View>
        ))}
        {sizeError && <Notice message={sizeError} scale={scale} />}
        <Button label="Añadir medida" onPress={() => onSizes([...sizes, { key: createCatalogId(), name: '', value: '', unit: 'cm' }])} scale={scale} tone="secondary" disabled={sizes.length >= CATALOG_LIMITS.technicalRows} />
      </Card>
      <Card>
        <Heading scale={scale}>Tonos de luz</Heading>
        {detected?.has('tones') && <DetectedHint scale={scale} />}
        <View style={styles.chips}>{toneOptions.map(tone => (
          <ChoiceChip key={tone} label={tone} checked={tones.includes(tone)} onPress={() => toggleTone(tone)} scale={scale} />
        ))}</View>
        <Button label="Añadir tono" onPress={() => setDialog('tone')} scale={scale} tone="secondary" disabled={tones.length >= CATALOG_LIMITS.technicalRows} />
      </Card>
      {limitReached && <Notice tone="warning" message="Ya alcanzaste el máximo de 30 opciones por característica." scale={scale} />}
      {dialog && <CustomTechnical kind={dialog} scale={scale} onClose={() => setDialog(null)} onSave={addCustom} />}
    </>
  );
}

const baseStyles = StyleSheet.create({
  choice: { gap: 6 },
  label: { color: colors.muted, fontFamily: fonts.medium },
  trigger: { minHeight: 56, justifyContent: 'space-between', alignItems: 'center', flexDirection: 'row', gap: 10, paddingHorizontal: 15, paddingVertical: 13, borderRadius: shape.input, borderWidth: 1, borderColor: colors.inputBorder, backgroundColor: colors.input },
  triggerValue: { flexShrink: 1, fontFamily: fonts.regular },
  invalid: { borderColor: colors.error },
  errorMessage: { color: colors.error, fontFamily: fonts.regular },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 46, borderRadius: 14, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, paddingVertical: 9, gap: 7, alignItems: 'center', flexDirection: 'row', maxWidth: '100%' },
  checked: { backgroundColor: colors.tint, borderColor: colors.accent },
  chipLabel: { color: colors.text, flexShrink: 1, fontFamily: fonts.medium },
  swatch: { width: 19, height: 19, borderRadius: 10, borderWidth: 1, borderColor: colors.border },
  finishSwatch: { width: 44, height: 44, borderRadius: 12, borderWidth: 2 },
  sizeRow: { gap: 9, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border },
  sizeInputs: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  sizeInput: { flexBasis: 94, flexGrow: 1 },
});
