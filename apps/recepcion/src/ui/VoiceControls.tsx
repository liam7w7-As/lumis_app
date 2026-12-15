import { useReceptionHost, useReceptionStyles } from './ReceptionHost';
import { useEffect, useId, useState } from 'react';
import { Animated, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useReceptionVoice } from '../context/ReceptionVoiceProvider';
import { colors, fonts, shape } from './designTokens';
import { Icon, usePressMotion } from './LumisPresentation';

export function VoiceSettings({ scale }: { scale: number }) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const voice = useReceptionVoice();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  return <View style={styles.settings}>
    <View style={styles.voiceHeading}><View style={styles.voiceIcon}><Icon name="mic-outline" /></View>
      <Text accessibilityRole="header" style={[styles.title, { fontSize: 18 * scale }]}>Voz</Text>
    </View>
    <View style={styles.settingRow}>
      <Text style={[styles.title, { fontSize: 17 * scale, flex: 1 }]}>Activar controles de voz</Text>
      <Switch accessibilityLabel="Activar controles de voz" value={voice?.enabled ?? false}
        disabled={!voice?.ready || saving || !(voice.canRead || voice.canDictate)}
        onValueChange={value => {
          if (!voice) return;
          setSaving(true);
          setError(undefined);
          void voice.setEnabled(value).catch(() => setError('No se pudo guardar la preferencia de voz.'))
            .finally(() => setSaving(false));
        }} trackColor={{ true: colors.accent, false: colors.inputBorder }} />
    </View>
    <Text style={[styles.message, { fontSize: 14 * scale, color: colors.muted }]}>{!voice?.canRead && !voice?.canDictate
      ? 'Este dispositivo no tiene servicios de voz en español disponibles.'
      : voice.canDictate ? 'Pulsa Dictar, habla y vuelve a pulsar para terminar. El texto queda en el campo para revisarlo. Sin reconocimiento local de español, el dictado necesita internet.'
        : 'Puedes escuchar las pantallas. El dictado estará disponible en la aplicación instalada si el dispositivo lo admite.'}</Text>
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

export function DictationButton({ id, label, scale, numeric, maxLength, onResult, disabled }: {
  id: string;
  label: string;
  scale: number;
  numeric: boolean;
  maxLength?: number;
  disabled: boolean;
  onResult(text: string): void;
}) {
  const styles = useReceptionStyles(baseStyles);
  const voice = useReceptionVoice();
  const motion = usePressMotion(disabled || !!voice?.processing);
  const cancel = voice?.cancel;
  useEffect(() => () => { cancel?.(); }, [cancel]);
  if (!voice?.enabled || !voice.canDictate || disabled) return null;
  const listening = voice.listening === id;
  return <Pressable accessibilityRole="button" accessibilityLabel={`${listening ? 'Terminar dictado' : 'Dictar'} ${label}`} disabled={voice.processing}
    accessibilityState={{ selected: listening }} style={styles.controlWrap} onPressIn={motion.onPressIn} onPressOut={motion.onPressOut}
    onPress={() => { void voice.dictate({ id, numeric, maxLength, onResult }); }}>
    <Animated.View style={[styles.control, listening && styles.active, { transform: [{ scale: motion.scale }] }]}>
      <Icon name={listening ? 'stop-circle-outline' : 'mic-outline'} size={18} />
      <Text accessibilityLiveRegion="polite" style={[styles.label, { fontSize: 13 * scale }]}>
        {listening ? voice.processing ? 'Transcribiendo…' : 'Escuchando… Terminar' : 'Dictar'}
      </Text>
    </Animated.View>
  </Pressable>;
}

export function VoiceStatus() {
  const styles = useReceptionStyles(baseStyles);
  const voice = useReceptionVoice();
  if (!voice?.enabled || !voice.message && !voice.processing) return null;
  return <View style={styles.notice}>
    <Text accessibilityLiveRegion="polite" style={styles.message}>{voice.processing ? 'Convirtiendo tu voz en texto…' : voice.message}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={voice.processing ? 'Cancelar dictado' : 'Cerrar aviso de voz'} onPress={voice.processing ? voice.cancel : voice.dismissMessage} style={styles.close}>
      <Text style={styles.label}>{voice.processing ? 'Cancelar' : 'Entendido'}</Text>
    </Pressable>
  </View>;
}

const baseStyles = StyleSheet.create({
  controlWrap: { alignSelf: 'flex-start' },
  control: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'center', borderRadius: shape.button, paddingHorizontal: 14, paddingVertical: 9, backgroundColor: colors.tint },
  active: { backgroundColor: '#e2dcff' },
  label: { color: colors.accent, fontFamily: fonts.semibold },
  notice: { borderRadius: 16, padding: 14, backgroundColor: colors.warningBackground, gap: 8 },
  message: { color: colors.warning, fontSize: 14, fontFamily: fonts.regular },
  close: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  settings: { backgroundColor: colors.surface, padding: 20, borderRadius: shape.card, gap: 16, borderWidth: 1, borderColor: colors.border },
  voiceIcon: { height: 42, width: 42, borderRadius: 14, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' },
  voiceHeading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  settingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14 },
  title: { color: colors.text, fontFamily: fonts.semibold },
});
