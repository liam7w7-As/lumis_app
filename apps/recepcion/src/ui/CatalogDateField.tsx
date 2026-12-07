import { useReceptionStyles } from './ReceptionHost';
import { useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  CATALOG_MAX_YEAR, CATALOG_MIN_YEAR, catalogCalendarMonth, catalogDayToDisplay,
  localCatalogDay, parseCatalogDay, shiftCatalogMonth,
} from '../lib/catalogDate';
import { Icon, LumisDialog } from './LumisPresentation';
import { Button } from './ReceptionScreens';
import { colors, fonts, shape } from './designTokens';

const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const weekdays = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const weekdayShort = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
type PickerView = 'days' | 'months' | 'years' | 'decades';

function describeDay(iso: string) {
  const parts = parseCatalogDay(iso);
  return parts ? `${parts.day} de ${months[parts.month].toLocaleLowerCase('es')} de ${parts.year}` : '';
}

export interface CatalogDateFieldProps {
  label: string;
  value: string;
  onChange: (iso: string) => void;
  scale: number;
  disabled?: boolean;
  error?: string;
  optionalClear?: boolean;
}

export function CatalogDateField({ label, value, onChange, scale, disabled, error, optionalClear = false }: CatalogDateFieldProps) {
  const styles = useReceptionStyles(baseStyles);
  const [open, setOpen] = useState(false);
  const display = catalogDayToDisplay(value);

  function select(iso: string) {
    if (!disabled) onChange(iso);
    setOpen(false);
  }

  return <View style={styles.fieldGroup}>
    <Text style={[styles.label, { fontSize: 14 * scale }]}>{label}</Text>
    <View style={styles.fieldRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}. ${display || 'Sin fecha'}`}
        accessibilityHint="Abre el calendario para seleccionar día, mes y año."
        accessibilityState={{ disabled, expanded: open }} disabled={disabled}
        onPress={() => { Keyboard.dismiss(); setOpen(true); }}
        style={({ pressed }) => [styles.field, !!error && styles.invalid, disabled && styles.disabled, pressed && styles.pressed]}>
        <Text style={[styles.fieldText, { fontSize: 16 * scale }, !display && styles.placeholder]}>{display || 'Seleccionar fecha'}</Text>
        <Icon name="calendar-outline" size={22} />
      </Pressable>
      {optionalClear && !!display && <Pressable accessibilityRole="button" accessibilityLabel={`Quitar ${label.toLocaleLowerCase('es')}`}
        accessibilityState={{ disabled }} disabled={disabled} onPress={() => select('')}
        style={({ pressed }) => [styles.clear, disabled && styles.disabled, pressed && styles.pressed]}>
        <Icon name="close" size={22} />
      </Pressable>}
    </View>
    {!!error && <Text accessibilityLiveRegion="polite" style={[styles.error, { fontSize: 15 * scale }]}>{error}</Text>}
    {open && <CatalogDatePicker label={label} value={value} scale={scale} optionalClear={optionalClear}
      onSelect={select} onClose={() => setOpen(false)} />}
  </View>;
}

function CatalogDatePicker({ label, value, scale, optionalClear, onSelect, onClose }: {
  label: string;
  value: string;
  scale: number;
  optionalClear: boolean;
  onSelect: (iso: string) => void;
  onClose: () => void;
}) {
  const styles = useReceptionStyles(baseStyles);
  const today = localCatalogDay();
  const initial = parseCatalogDay(value) ?? parseCatalogDay(today)!;
  const [selected, setSelected] = useState(() => parseCatalogDay(value) ? value : today);
  const [visible, setVisible] = useState({ year: initial.year, month: initial.month });
  const [view, setView] = useState<PickerView>('days');
  const decade = Math.floor(visible.year / 10) * 10;
  const century = Math.floor(visible.year / 100) * 100;
  const pageStart = view === 'years' ? decade : century;
  const pageSize = view === 'years' ? 10 : 100;
  const pageTitle = view === 'days' ? `${months[visible.month]} de ${visible.year}`
    : view === 'months' ? `${visible.year}` : `${pageStart} – ${pageStart + pageSize - 1}`;
  const cells = catalogCalendarMonth(visible.year, visible.month);
  const rows = Array.from({ length: cells.length / 7 }, (_, index) => cells.slice(index * 7, index * 7 + 7));
  const font = { fontSize: 16 * scale };

  function canMove(direction: number) {
    if (view === 'days') return !!shiftCatalogMonth(visible.year, visible.month, direction);
    const step = view === 'months' ? 1 : pageSize;
    const next = (view === 'months' ? visible.year : pageStart) + step * direction;
    return next >= CATALOG_MIN_YEAR && next <= CATALOG_MAX_YEAR;
  }

  function move(direction: number) {
    if (!canMove(direction)) return;
    if (view === 'days') setVisible(shiftCatalogMonth(visible.year, visible.month, direction)!);
    else setVisible(current => ({ ...current, year: current.year + (view === 'months' ? 1 : pageSize) * direction }));
  }

  function selectToday() {
    const parts = parseCatalogDay(today)!;
    setSelected(today);
    setVisible({ year: parts.year, month: parts.month });
    setView('days');
  }

  const previousLabel = view === 'days' ? 'Mes anterior' : view === 'months' ? 'Año anterior' : view === 'years' ? 'Década anterior' : 'Siglo anterior';
  const nextLabel = view === 'days' ? 'Mes siguiente' : view === 'months' ? 'Año siguiente' : view === 'years' ? 'Década siguiente' : 'Siglo siguiente';

  return <LumisDialog title={label} icon="calendar-outline" sheet scale={scale} onClose={onClose} footer={<>
    <Button label={`Usar ${catalogDayToDisplay(selected)}`} onPress={() => onSelect(selected)} scale={scale} />
    <View style={styles.actions}>
      {optionalClear && <View style={styles.flex}><Button label="Quitar fecha" onPress={() => onSelect('')} scale={scale} tone="secondary" /></View>}
      <View style={styles.flex}><Button label="Cancelar" onPress={onClose} scale={scale} tone="secondary" /></View>
    </View>
  </>}>
    <Text accessibilityLiveRegion="polite" style={[styles.selection, { fontSize: 18 * scale }]}>{describeDay(selected)}</Text>
    <View style={styles.navigation}>
      <Pressable accessibilityRole="button" accessibilityLabel={previousLabel} accessibilityState={{ disabled: !canMove(-1) }}
        disabled={!canMove(-1)} onPress={() => move(-1)} style={({ pressed }) => [styles.arrow, !canMove(-1) && styles.disabled, pressed && styles.pressed]}>
        <Icon name="chevron-back" />
      </Pressable>
      <View style={styles.navigationTitle}>
        {view === 'days' ? <View style={styles.monthYear}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Mes: ${months[visible.month]}. Elegir mes`}
            onPress={() => setView('months')} style={({ pressed }) => [styles.navigationChoice, pressed && styles.pressed]}>
            <Text style={[styles.choiceText, font]}>{months[visible.month]}</Text><Icon name="chevron-down" size={14} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={`Año: ${visible.year}. Elegir año`}
            onPress={() => setView('years')} style={({ pressed }) => [styles.navigationChoice, pressed && styles.pressed]}>
            <Text style={[styles.choiceText, font]}>{visible.year}</Text><Icon name="chevron-down" size={14} />
          </Pressable>
        </View> : view === 'decades' ? <Text accessibilityRole="header" style={[styles.range, font]}>{pageTitle}</Text>
          : <Pressable accessibilityRole="button" accessibilityLabel={`${pageTitle}. ${view === 'years' ? 'Elegir otra década' : 'Elegir año'}`}
            onPress={() => setView(view === 'years' ? 'decades' : 'years')}
            style={({ pressed }) => [styles.navigationChoice, pressed && styles.pressed]}>
            <Text style={[styles.choiceText, font]}>{pageTitle}</Text><Icon name="chevron-down" size={14} />
          </Pressable>}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={nextLabel} accessibilityState={{ disabled: !canMove(1) }}
        disabled={!canMove(1)} onPress={() => move(1)} style={({ pressed }) => [styles.arrow, !canMove(1) && styles.disabled, pressed && styles.pressed]}>
        <Icon name="chevron-forward" />
      </Pressable>
    </View>
    {view === 'days' ? <View style={styles.calendar}>
      <Text accessibilityLiveRegion="polite" style={styles.monthAnnouncement}>{pageTitle}</Text>
      <View style={styles.week}>
        {weekdays.map((day, index) => <Text key={day} accessibilityLabel={day} style={[styles.weekday, { fontSize: 13 * scale }]}>{weekdayShort[index]}</Text>)}
      </View>
      {rows.map((week, index) => <View key={index} style={styles.week}>
        {week.map((iso, dayIndex) => iso ? <Pressable key={iso} accessibilityRole="button"
          accessibilityLabel={`${describeDay(iso)}${iso === today ? ', hoy' : ''}`} accessibilityState={{ selected: selected === iso }}
          onPress={() => setSelected(iso)} style={({ pressed }) => [styles.day, { minHeight: 48 * scale },
          iso === today && styles.today, selected === iso && styles.selected, pressed && styles.pressed]}>
          <Text style={[styles.dayText, font, selected === iso && styles.selectedText]}>{Number(iso.slice(-2))}</Text>
        </Pressable> : <View key={`empty-${dayIndex}`} style={styles.day} />)}
      </View>)}
    </View> : <View style={styles.choices}>
      {view === 'months' ? months.map((month, index) => <PickerChoice key={month} label={month} selected={visible.month === index} scale={scale}
        onPress={() => { setVisible(current => ({ ...current, month: index })); setView('days'); }} />)
        : Array.from({ length: 10 }, (_, index) => {
          const year = pageStart + index * (view === 'decades' ? 10 : 1);
          return <PickerChoice key={year} label={view === 'decades' ? `${year} – ${year + 9}` : `${year}`} scale={scale}
            selected={view === 'decades' ? decade === year : visible.year === year}
            onPress={() => { setVisible(current => ({ ...current, year })); setView(view === 'decades' ? 'years' : 'days'); }} />;
        })}
    </View>}
    <Button label="Hoy" onPress={selectToday} scale={scale} tone="quiet" />
    {view !== 'days' && <Button label="Volver al calendario" onPress={() => setView('days')} scale={scale} tone="quiet" />}
  </LumisDialog>;
}

function PickerChoice({ label, selected, scale, onPress }: { label: string; selected: boolean; scale: number; onPress: () => void }) {
  const styles = useReceptionStyles(baseStyles);
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
    style={({ pressed }) => [styles.pickerChoice, selected && styles.choiceSelected, pressed && styles.pressed]}>
    <Text style={[styles.choiceText, { fontSize: 16 * scale }]}>{label}</Text>
  </Pressable>;
}

const baseStyles = StyleSheet.create({
  flex: { flex: 1 },
  fieldGroup: { gap: 7 },
  label: { color: colors.text, fontFamily: fonts.medium },
  fieldRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  field: {
    flex: 1, minHeight: 54, minWidth: 0, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: shape.input,
    backgroundColor: colors.input, paddingHorizontal: 13, paddingVertical: 13, flexDirection: 'row', alignItems: 'center', gap: 9
  },
  fieldText: { flex: 1, color: colors.text, fontFamily: fonts.regular },
  placeholder: { color: colors.placeholder },
  invalid: { borderColor: colors.error },
  error: { color: colors.error, fontFamily: fonts.regular },
  clear: { minWidth: 44, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: .45 },
  pressed: { opacity: .7 },
  selection: { color: colors.text, fontFamily: fonts.semibold, textAlign: 'center' },
  navigation: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  arrow: { minHeight: 48, width: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 14, backgroundColor: colors.background },
  navigationTitle: { flex: 1, alignItems: 'center', minWidth: 0 },
  monthYear: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 10 },
  navigationChoice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 2 },
  choiceText: { color: colors.accent, fontFamily: fonts.medium, textAlign: 'center', flexShrink: 1 },
  range: { color: colors.text, fontFamily: fonts.semibold, textAlign: 'center' },
  calendar: { gap: 5 },
  monthAnnouncement: { height: 0, width: 0, overflow: 'hidden' },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', color: colors.muted, fontFamily: fonts.medium, paddingVertical: 5 },
  day: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: 'transparent' },
  today: { borderColor: colors.accent },
  selected: { backgroundColor: colors.accent },
  dayText: { color: colors.text, fontFamily: fonts.medium },
  selectedText: { color: colors.surface },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pickerChoice: {
    flexBasis: '45%', flexGrow: 1, minHeight: 52, borderRadius: 12, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 12
  },
  choiceSelected: { backgroundColor: colors.tint, borderColor: colors.accent },
  actions: { flexDirection: 'row', gap: 9 },
});
