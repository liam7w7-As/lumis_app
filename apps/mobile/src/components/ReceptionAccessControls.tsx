import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ReceptionModuleAccess } from '../../../api/src/contracts/receptionModule';
import { useTheme } from '../theme/ThemeContext';

const OPTIONS: { key: ReceptionModuleAccess; label: string }[] = [
  { key: 'none', label: 'Sin acceso' },
  { key: 'view', label: 'Consulta' },
  { key: 'design', label: 'Diseño' },
];

export function ReceptionAccessControls({ name, access, enabled, disabled, busy, onChange }: {
  name: string;
  access: ReceptionModuleAccess;
  enabled: boolean;
  disabled: boolean;
  busy: boolean;
  onChange(access: ReceptionModuleAccess): void;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.section}>
      <Text accessibilityLiveRegion="polite" style={[styles.caption, { color: colors.muted }]}>
        {busy ? 'Recepción · Guardando…' : 'Recepción'}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={`Acceso de ${name} a Recepción`} style={styles.options}>
        {OPTIONS.map(option => {
          const selected = access === option.key;
          const inactive = disabled || busy || (!enabled && option.key !== 'none');
          return (
            <Pressable key={option.key} accessibilityRole="radio"
              accessibilityLabel={`${option.label} en Recepción para ${name}`}
              accessibilityState={{ checked: selected, disabled: inactive, busy }}
              disabled={inactive} onPress={() => { if (!selected) onChange(option.key); }}
              style={[styles.option, {
                backgroundColor: selected ? colors.primary : colors.background,
                borderColor: selected ? colors.primary : colors.border,
                opacity: inactive ? 0.6 : 1,
              }]}>
              <Text style={[styles.label, { color: selected ? colors.onPrimary : colors.text }]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 6, marginTop: 6 },
  caption: { fontSize: 12, fontWeight: '600' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  option: { flexGrow: 1, flexBasis: 80, minHeight: 44, paddingVertical: 10, paddingHorizontal: 8,
    borderWidth: 1, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
});
