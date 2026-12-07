import { useReceptionHost, useReceptionStyles } from './ReceptionHost';
import type { ReactNode } from 'react';
import { useCallback, useEffect } from 'react';
import { Animated, Image, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, useAnimatedValue, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { usePressMotion } from '../../../mobile/src/hooks/usePressMotion';
import { useReducedMotion } from '../../../mobile/src/context/MotionContext';
import { colors, fonts, layout, shape } from './designTokens';
import { KeyboardFormScroll } from './KeyboardFormScroll';

export type IconName = keyof typeof Ionicons.glyphMap;
export { usePressMotion, useReducedMotion };

export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color?: string }) {
  const { colors } = useReceptionHost();
  return <Ionicons name={name} size={size} color={color ?? colors.accent} accessible={false} importantForAccessibility="no" />;
}

export function IconButton({ icon, label, onPress, disabled, selected = false }: {
  icon: IconName; label: string; onPress(): void; disabled?: boolean; selected?: boolean;
}) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const motion = usePressMotion(disabled);
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
    accessibilityState={{ disabled, selected }} onPress={onPress} onPressIn={motion.onPressIn} onPressOut={motion.onPressOut} hitSlop={4}>
    <Animated.View style={[styles.iconButton, selected && styles.iconSelected, { opacity: disabled ? .5 : 1, transform: [{ scale: motion.scale }] }]}>
      <Icon name={icon} color={selected ? colors.accent : colors.text} />
    </Animated.View>
  </Pressable>;
}

export function BrandMark({ large = false }: { large?: boolean }) {
  const host = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  return <View style={[styles.brand, large && styles.brandLarge]}>
    {host.integrated && !host.logoUri
      ? <Text accessibilityRole="header" numberOfLines={2} style={[styles.companyName, { color: host.colors.text }]}>{host.businessName || 'Lumis'}</Text>
      : <Image source={host.logoUri ? { uri: host.logoUri } : require('../../assets/lumis-logo.png')} resizeMode="contain"
        accessibilityLabel={host.businessName || 'Lumis'} style={large ? styles.logoLarge : styles.logo} />}
    <View style={styles.brandTag}><Text style={styles.brandTagText}>RECEPCIÓN</Text></View>
  </View>;
}

export function StepEntry({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const progress = useAnimatedValue(1);
  useEffect(() => {
    if (reduced) { progress.setValue(1); return; }
    progress.setValue(0);
    const animation = Animated.timing(progress, { toValue: 1, duration: 200, useNativeDriver: Platform.OS !== 'android', isInteraction: false });
    animation.start();
    return () => animation.stop();
  }, [progress, reduced]);
  return <Animated.View style={[style, { opacity: progress, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [7, 0] }) }] }]}>
    {children}
  </Animated.View>;
}

export function LumisDialog({ title, icon = 'options-outline', onClose, children, footer, scale = 1, sheet = false, closeDisabled = false }: {
  title: string; icon?: IconName; onClose(): void; children: ReactNode; footer?: ReactNode;
  scale?: number; sheet?: boolean; closeDisabled?: boolean;
}) {
  const styles = useReceptionStyles(baseStyles);
  const reduced = useReducedMotion();
  const progress = useAnimatedValue(1);
  const animate = useCallback(() => {
    progress.stopAnimation();
    if (reduced) { progress.setValue(1); return; }
    progress.setValue(0);
    Animated.timing(progress, { toValue: 1, duration: 200, useNativeDriver: Platform.OS !== 'android', isInteraction: false }).start();
  }, [progress, reduced]);
  useEffect(() => () => progress.stopAnimation(), [progress]);
  const close = () => { if (!closeDisabled) onClose(); };
  return <Modal visible transparent statusBarTranslucent animationType={reduced ? 'none' : 'fade'} onRequestClose={close} onShow={animate}>
    <SafeAreaView style={styles.modalSafe} edges={sheet ? ['top', 'left', 'right'] : ['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.overlay, sheet && styles.sheetOverlay]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessible={false} />
        <Animated.View accessibilityViewIsModal style={[styles.dialog, sheet && styles.sheet,
          { opacity: progress, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }]}>
          <SafeAreaView edges={sheet ? ['bottom'] : []} style={styles.dialogBody}>
            {sheet && <View style={styles.handle} />}
            <View style={styles.dialogHeader}>
              <View style={styles.dialogIcon}><Icon name={icon} size={23} /></View>
              <Text accessibilityRole="header" style={[styles.dialogTitle, { fontSize: 18 * scale }]}>{title}</Text>
              <IconButton label="Cerrar ventana" icon="close" onPress={close} disabled={closeDisabled} />
            </View>
            <KeyboardFormScroll style={styles.dialogScroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false} contentContainerStyle={styles.dialogContent}>
              {children}
            </KeyboardFormScroll>
            {footer && <View style={styles.dialogFooter}>{footer}</View>}
          </SafeAreaView>
        </Animated.View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  </Modal>;
}

const baseStyles = StyleSheet.create({
  iconButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: colors.background },
  iconSelected: { backgroundColor: colors.tint },
  brand: { alignItems: 'flex-start', gap: 7 },
  brandLarge: { alignItems: 'center', gap: 12 },
  logo: { width: 116, height: 35 },
  logoLarge: { width: 190, height: 58 },
  companyName: { maxWidth: 220, fontSize: 22, fontFamily: fonts.bold },
  brandTag: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3, backgroundColor: colors.tint },
  brandTagText: { color: colors.accent, fontFamily: fonts.semibold, fontSize: 10, letterSpacing: 1.1 },
  modalSafe: { flex: 1, backgroundColor: '#080b1d99' },
  overlay: { flex: 1, justifyContent: 'center', padding: 20 },
  sheetOverlay: { justifyContent: 'flex-end', padding: 0 },
  dialog: { alignSelf: 'center', width: '100%', maxWidth: layout.dialogWidth, maxHeight: '100%', borderRadius: shape.modal,
    backgroundColor: colors.surface, elevation: 12, shadowColor: colors.text, shadowOffset: { width: 0, height: 8 }, shadowOpacity: .14, shadowRadius: 24 },
  sheet: { maxWidth: layout.sheetWidth, maxHeight: '94%', borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  dialogBody: { padding: 22, flexShrink: 1 },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.inputBorder, marginTop: -9, marginBottom: 17 },
  dialogHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 20 },
  dialogIcon: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.tint },
  dialogTitle: { color: colors.text, fontFamily: fonts.bold, flex: 1, minWidth: 0 },
  dialogScroll: { flexShrink: 1 },
  dialogContent: { gap: 16, paddingBottom: 4 },
  dialogFooter: { gap: 12, paddingTop: 16, marginTop: 16, borderTopWidth: 1, borderTopColor: colors.border },
});
