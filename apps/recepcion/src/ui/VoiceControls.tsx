import { useReceptionHost, useReceptionStyles } from './ReceptionHost';
import { useCallback, useEffect, useId, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Animated, Keyboard, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useReceptionVoice } from '../context/ReceptionVoiceProvider';
import { colors, fonts, shape } from './designTokens';
import { Icon, usePressMotion } from './LumisPresentation';
import { VoiceActivity } from '../../../mobile/src/components/VoiceActivity';

export function VoiceSettings({ scale }: { scale: number }) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const voice = useReceptionVoice();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  return <View style={styles.settings}>
    <View style={styles.voiceHeading}><View style={styles.voiceIcon}><Icon name="mic-outline" /></View>
      <Text accessibilityRole="header" style={[styles.title, { fontSize: 18 * scale }]}>Dictado por voz</Text>
    </View>
    <View style={styles.settingRow}>
      <Text style={[styles.title, { fontSize: 17 * scale, flex: 1 }]}>Activar dictado por voz</Text>
      <Switch accessibilityLabel="Activar dictado por voz" value={voice?.enabled ?? false}
        disabled={!voice?.ready || saving}
        onValueChange={value => {
          if (!voice) return;
          setSaving(true);
          setError(undefined);
          void voice.setEnabled(value).catch(() => setError('No se pudo guardar la preferencia de voz.'))
            .finally(() => setSaving(false));
        }} trackColor={{ true: colors.accent, false: colors.inputBorder }} />
    </View>
    <Text style={[styles.message, { fontSize: 14 * scale, color: colors.muted }]}>Selecciona un campo y pulsa el único micrófono de la pantalla. Habla y pulsa Terminar para revisar el texto. Sin reconocimiento local en español, necesitas internet.</Text>
    {!!error && <Text accessibilityLiveRegion="polite" style={styles.message}>{error}</Text>}
  </View>;
}

export function ReadAloudButton({ text, scale = 1 }: { text: string; scale?: number }) {
  const styles = useReceptionStyles(baseStyles);
  const voice = useReceptionVoice();
  const id = useId();
  const motion = usePressMotion();
  const cancel = voice?.cancel;
  useEffect(() => () => { cancel?.(); }, [cancel, text]);
  if (!voice?.enabled || !voice.canRead) return null;
  const reading = voice.reading === id;
  return <Pressable accessibilityRole="button" accessibilityLabel={reading ? 'Detener lectura' : 'Leer pantalla en voz alta'}
    onPress={() => { void voice.read(id, text).catch(() => {}); }} onPressIn={motion.onPressIn} onPressOut={motion.onPressOut} style={styles.controlWrap}>
    <Animated.View style={[styles.control, { transform: [{ scale: motion.scale }] }]}>
      <Icon name={reading ? 'stop-circle-outline' : 'volume-medium-outline'} size={18} />
      <Text style={[styles.label, { fontSize: 13 * scale }]}>{reading ? 'Detener lectura' : 'Leer en voz alta'}</Text>
    </Animated.View>
  </Pressable>;
}

export function VoiceStatus() {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const voice = useReceptionVoice();
  const id = useId(), registerSurface = voice?.registerSurface, enabled = voice?.enabled;
  useFocusEffect(useCallback(() => {
    if (enabled) return registerSurface?.(id);
  }, [enabled, id, registerSurface]));
  if (!voice?.enabled || voice.surface !== id) return null;
  const active = voice.preparing || voice.processing || !!voice.listening;
  return <View style={styles.dock}>
    {active ? <VoiceActivity phase={voice.preparing ? 'preparing' : voice.processing ? 'processing' : 'listening'}
      color={colors.accent} onColor={colors.onAccent} textColor={colors.text} backgroundColor={colors.tint}
      targetLabel={voice.target ? 'Campo: ' + voice.target.label : undefined}
      onStop={() => { void voice.dictateFocused(); }} onCancel={() => { voice.cancel(); voice.dismissMessage(); }} /> :
      <View style={styles.dockRow}>
        <View style={styles.dockWords}>
          <Text style={styles.dockLabel}>Dictado activado</Text>
          <Text numberOfLines={1} accessibilityLiveRegion="polite" style={styles.target}>{!voice.canDictate ? 'Conéctate para dictar' : voice.target?.label || 'Selecciona un campo'}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={voice.target ? 'Dictar en ' + voice.target.label : 'Micrófono de Recepción'}
          accessibilityState={{ disabled: !voice.target || !voice.canDictate }} disabled={!voice.target || !voice.canDictate}
          style={[styles.microphone, { backgroundColor: colors.accent, opacity: voice.target && voice.canDictate ? 1 : .4 }]}
          onPress={() => { Keyboard.dismiss(); void voice.dictateFocused(); }}><Icon name="mic-outline" size={22} color={colors.onAccent} /></Pressable>
      </View>}
    {!!voice.message && <View style={styles.notice}>
      <Text accessibilityLiveRegion="polite" style={[styles.message, { flex: 1 }]}>{voice.message}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Cerrar aviso de voz" onPress={voice.dismissMessage} style={styles.close}>
        <Icon name="close" size={20} color={colors.warning} />
      </Pressable>
    </View>}
  </View>;
}

const baseStyles = StyleSheet.create({
  controlWrap: { alignSelf: 'flex-start' },
  control: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'center', borderRadius: shape.button, paddingHorizontal: 14, paddingVertical: 9, backgroundColor: colors.tint },
  label: { color: colors.accent, fontFamily: fonts.semibold },
  dock: { paddingHorizontal: 12, paddingVertical: 8, gap: 6, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  dockRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  dockWords: { flex: 1, gap: 2 },
  dockLabel: { fontFamily: fonts.medium, color: colors.accent, fontSize: 12 },
  target: { fontFamily: fonts.regular, color: colors.muted, fontSize: 12 },
  microphone: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  notice: { borderRadius: 12, padding: 8, backgroundColor: colors.warningBackground, gap: 8, flexDirection: 'row', alignItems: 'center' },
  message: { color: colors.warning, fontSize: 14, fontFamily: fonts.regular },
  close: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  settings: { backgroundColor: colors.surface, padding: 20, borderRadius: shape.card, gap: 16, borderWidth: 1, borderColor: colors.border },
  voiceIcon: { height: 42, width: 42, borderRadius: 14, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' },
  voiceHeading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  settingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14 },
  title: { color: colors.text, fontFamily: fonts.semibold },
});
