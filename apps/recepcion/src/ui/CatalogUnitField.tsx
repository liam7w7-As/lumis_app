import { useReceptionHost, useReceptionStyles } from './ReceptionHost';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { catalogUnitKey, cleanCatalogUnit, validCatalogUnit } from '../lib/catalogUnits';
import { CatalogDialog, CatalogField, Muted } from './catalogUi';
import { Button, colors, describeError, Notice } from './ReceptionScreens';
import { Icon } from './LumisPresentation';
import { fonts, shape } from './designTokens';

export function CatalogUnitField({ units, value, onChange, onAdd, scale, error, disabled, label = 'Unidad de medida' }: {
  units: readonly string[]; value: string; onChange(value: string): void; onAdd?(name: string): Promise<void>;
  scale: number; error?: string; disabled?: boolean; label?: string;
}) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const choices = [...new Map([...units, value].filter(Boolean).map(unit => [catalogUnitKey(unit), unit])).values()];
  const filtered = choices.filter(unit => catalogUnitKey(unit).includes(catalogUnitKey(query)));
  function close() { if (!busy.current) { setOpen(false); setAdding(false); setQuery(''); setMessage(null); } }
  function select(unit: string) { onChange(unit); close(); }
  async function save() {
    if (busy.current || !onAdd) return;
    const next = cleanCatalogUnit(name);
    if (!validCatalogUnit(next)) { setMessage('Escribe una unidad de hasta 20 caracteres, sin saltos de línea.'); return; }
    const existing = choices.find(unit => catalogUnitKey(unit) === catalogUnitKey(next));
    if (existing) { select(existing); return; }
    busy.current = true; setSaving(true); setMessage(null);
    try { await onAdd(next); onChange(next); setOpen(false); setAdding(false); setQuery(''); }
    catch (cause) { setMessage(describeError(cause, 'No se pudo guardar la unidad en este teléfono.')); }
    finally { busy.current = false; setSaving(false); }
  }
  return <View style={styles.group}>
    <Text style={[styles.label, { fontSize: 14 * scale }]}>{label}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}. ${value || 'Seleccionar'}`} accessibilityState={{ disabled: !!disabled }} disabled={disabled}
      onPress={() => setOpen(true)} style={[styles.trigger, error && styles.invalid, disabled && styles.disabled]}>
      <Text style={[styles.value, { fontSize: 16 * scale }]}>{value || 'Seleccionar'}</Text>
      {!disabled && <Icon name="chevron-down" size={18} color={colors.muted} />}
    </Pressable>
    {!!error && <Text accessibilityLiveRegion="polite" style={[styles.error, { fontSize: 14 * scale }]}>{error}</Text>}
    {open && <CatalogDialog title={adding ? 'Nueva unidad de medida' : 'Unidad de medida'} onClose={close} scale={scale}>
      {adding ? <>
        <CatalogField label="Nombre de la unidad" value={name} onChangeText={value => { setName(value); setMessage(null); }} maxLength={20} scale={scale} editable={!saving} placeholder="Ej. Docena, Litro, Tonelada" />
        {message && <Notice message={message} scale={scale} />}
        <Button label="Guardar unidad" onPress={() => void save()} busy={saving} scale={scale} />
        <Button label="Volver a la lista" onPress={() => { setAdding(false); setMessage(null); }} disabled={saving} tone="secondary" scale={scale} />
      </> : <>
        <CatalogField label="Buscar unidad" value={query} onChangeText={setQuery} maxLength={20} scale={scale} />
        {onAdd && <Button label="Añadir unidad" icon="add-outline" scale={scale} onPress={() => { setName(query.trim()); setAdding(true); }} />}
        {filtered.slice(0, 50).map(unit => <Button key={catalogUnitKey(unit)} label={unit} onPress={() => select(unit)} scale={scale}
          tone={catalogUnitKey(unit) === catalogUnitKey(value) ? 'secondary' : 'quiet'}
          icon={catalogUnitKey(unit) === catalogUnitKey(value) ? 'checkmark-circle' : undefined} />)}
        {!filtered.length && <Muted scale={scale}>No hay unidades con ese nombre.</Muted>}
        {filtered.length > 50 && <Muted scale={scale}>Escribe más letras para encontrar la unidad.</Muted>}
        <Button label="Cancelar" scale={scale} tone="secondary" onPress={close} />
      </>}
    </CatalogDialog>}
  </View>;
}

const baseStyles = StyleSheet.create({
  group: { gap: 6 }, label: { color: colors.muted, fontFamily: fonts.medium },
  trigger: { minHeight: 56, borderRadius: shape.input, borderWidth: 1, borderColor: colors.inputBorder, backgroundColor: colors.input, paddingHorizontal: 15, paddingVertical: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  value: { color: colors.text, fontFamily: fonts.regular, flexShrink: 1 },
  invalid: { borderColor: colors.error }, disabled: { backgroundColor: colors.background },
  error: { color: colors.error, fontFamily: fonts.regular },
});
