import { useEffect, useState } from 'react';
import { ActivityIndicator, Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useReducedMotion } from '../context/MotionContext';

export type VoicePhase = 'preparing' | 'listening' | 'processing';

export function VoiceActivity({ phase, color, textColor, backgroundColor, onColor = '#ffffff', targetLabel, onStop, onCancel }: {
  phase: VoicePhase; color: string; textColor: string; backgroundColor: string; onColor?: string; targetLabel?: string;
  onStop(): void; onCancel(): void;
}) {
  const reduced = useReducedMotion();
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced || phase !== 'listening') { pulse.setValue(0); return; }
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 550, useNativeDriver: Platform.OS !== 'android', isInteraction: false }),
      Animated.timing(pulse, { toValue: 0, duration: 550, useNativeDriver: Platform.OS !== 'android', isInteraction: false }),
    ]));
    animation.start();
    return () => { animation.stop(); pulse.stopAnimation(); };
  }, [pulse, reduced, phase]);
  const title = phase === 'preparing' ? 'Activando micrófono…' : phase === 'processing' ? 'Transcribiendo tu voz…' : 'Escuchando…';
  return <View accessibilityLabel={'Estado del dictado: ' + title} style={[styles.panel, { backgroundColor }]}>
    <View style={styles.statusRow}>
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={styles.visual}>
        {phase !== 'listening' ? <ActivityIndicator color={color} /> : <>
          <Ionicons name="mic" size={21} color={color} />
          {[8, 17, 24, 14, 9].map((height, index) => <Animated.View key={index} style={{ width: 4, height, borderRadius: 3, backgroundColor: color,
            opacity: pulse.interpolate({ inputRange: [0,1], outputRange: [.45,1] }),
            transform: [{ scaleY: pulse.interpolate({ inputRange: [0,1], outputRange: index % 2 ? [1,.45] : [.45,1] }) }] }} />)}
        </>}
      </View>
      <View style={styles.words}>
        <Text accessibilityLiveRegion="polite" style={[styles.title, { color: textColor }]}>{title}</Text>
        <Text numberOfLines={2} style={[styles.hint, { color: textColor }]}>{targetLabel || (phase === 'listening' ? 'Habla y pulsa Terminar. Podrás revisar el texto.' : 'Puedes cancelar en cualquier momento.')}</Text>
      </View>
    </View>
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel="Cancelar dictado" onPress={onCancel} style={styles.button}>
        <Text style={[styles.buttonText, { color: textColor }]}>Cancelar</Text>
      </Pressable>
      {phase === 'listening' && <Pressable accessibilityRole="button" accessibilityLabel="Terminar dictado" onPress={onStop} style={[styles.button, { backgroundColor: color }]}>
        <Text style={[styles.buttonText, { color: onColor }]}>Terminar</Text>
      </Pressable>}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  panel: { borderRadius: 16, padding: 12, gap: 6 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  visual: { width: 72, height: 34, flexDirection: 'row', gap: 3, alignItems: 'center', justifyContent: 'center' },
  words: { flex: 1, gap: 3 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 14 },
  hint: { fontFamily: 'Poppins', fontSize: 12, opacity: .8 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  button: { minHeight: 44, minWidth: 76, borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center' },
  buttonText: { fontFamily: 'Poppins-SemiBold', fontSize: 13 },
});
