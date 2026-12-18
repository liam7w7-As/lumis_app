import { useReceptionHost, useReceptionStyles } from './ReceptionHost';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, Text, View } from 'react-native';
import type { TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { CatalogProduct } from '../lib/catalogTypes';
import { DEFAULT_CATALOG_UNIT, productMeasurements } from '../lib/catalogUnits';
import { colors, Field } from './ReceptionScreens';
import { VoiceStatus } from './VoiceControls';
import { fonts, layout, shape } from './designTokens';
import { Icon, LumisDialog, StepEntry } from './LumisPresentation';
import { KeyboardFormScroll } from './KeyboardFormScroll';

export { normalizeCatalogText } from '../lib/catalogFilters';

type PhotoVariant = 'thumbnail' | 'detail';
export type RenderCatalogPhoto = (product: CatalogProduct, variant: PhotoVariant, index?: number) => ReactNode;

const money = new Intl.NumberFormat('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const units = new Intl.NumberFormat('es-BO', { maximumFractionDigits: 3 });
export const formatAmount = (value: number) => `Bs. ${money.format(value)}`;
export const formatQuantity = (value: number) => units.format(value);

export function Card({ children }: { children: ReactNode }) {
  const styles = useReceptionStyles(baseStyles);
  return <View style={styles.card}>{children}</View>;
}

export function Heading({ children, scale }: { children: ReactNode; scale: number }) {
  const styles = useReceptionStyles(baseStyles);
  return <Text accessibilityRole="header" style={[styles.heading, { fontSize: 19 * scale }]}>{children}</Text>;
}

export function Muted({ children, scale, live }: { children: ReactNode; scale: number; live?: boolean }) {
  const styles = useReceptionStyles(baseStyles);
  return <Text accessibilityLiveRegion={live ? 'polite' : undefined} style={[styles.muted, { fontSize: 15 * scale }]}>{children}</Text>;
}

export function CatalogField({ error, detected, ...props }: TextInputProps & { label: string; scale: number; error?: string; detected?: boolean }) {
  const styles = useReceptionStyles(baseStyles);
  return (
    <View style={styles.fieldGroup}>
      <Field {...props} style={[props.style, error ? styles.invalid : undefined]} />
      {detected && <DetectedHint scale={props.scale} />}
      {!!error && <Text accessibilityLiveRegion="polite" style={[styles.error, { fontSize: 15 * props.scale }]}>{error}</Text>}
    </View>
  );
}

export function DetectedHint({ scale }: { scale: number }) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  return <View style={styles.detected}><Icon name="sparkles-outline" size={12} />
    <Text style={{ color: colors.accent, fontSize: 11 * scale, fontFamily: fonts.medium }}>Leído de la ficha</Text>
  </View>;
}

export function ProductPhotoBox({ children, variant }: { children: ReactNode; variant: PhotoVariant }) {
  const styles = useReceptionStyles(baseStyles);
  return <View style={[styles.photo, variant === 'thumbnail' ? styles.thumbnail : styles.photoDetail]}>{children}</View>;
}

export function TechnicalSummary({ product, scale }: { product: CatalogProduct; scale: number }) {
  const styles = useReceptionStyles(baseStyles);
  const measurements = productMeasurements(product);
  const powers = [...new Set(product.sizes.flatMap(size => size.powerW === null ? [] : [size.powerW]))].sort((left, right) => left - right);
  const summary = [
    product.finishes.length > 0 && `${product.finishes.length} ${product.finishes.length === 1 ? 'acabado' : 'acabados'}`,
    powers.length > 0 && `${powers.map(formatQuantity).join(' / ')} W`,
    product.tones.length > 0 && `${product.tones.length} ${product.tones.length === 1 ? 'tono' : 'tonos'}`,
  ].filter(Boolean).join(' · ');

  return (
    <Card>
      <Heading scale={scale}>Ficha del producto</Heading>
      <Muted scale={scale}>Unidad: {product.unit?.trim() || DEFAULT_CATALOG_UNIT}</Muted>
      {!!product.subtitle && <Text style={[styles.heading, { fontSize: 18 * scale }]}>{product.subtitle}</Text>}
      {!!product.description && <Muted scale={scale}>{product.description}</Muted>}
      {!!summary && <Muted scale={scale}>{summary}</Muted>}
      {product.finishes.length > 0 && (
        <View style={styles.group}>
          <Heading scale={scale}>Acabados</Heading>
          <View style={styles.pills}>{product.finishes.map(finish => (
            <View key={`${finish.name}-${finish.color}`} style={styles.pill}>
              <View style={[styles.swatch, { backgroundColor: finish.color }]} />
              <Muted scale={scale}>{finish.name}</Muted>
            </View>
          ))}</View>
        </View>
      )}
      {measurements.length > 0 && (
        <View style={styles.group}>
          <Heading scale={scale}>Medidas</Heading>
          {measurements.map(({ name, value, unit }, index) => (
            <Muted key={index} scale={scale}>{name}: {formatQuantity(value)} {unit}</Muted>
          ))}
        </View>
      )}
      {product.tones.length > 0 && (
        <View style={styles.group}>
          <Heading scale={scale}>Tonos de luz</Heading>
          <Muted scale={scale}>{product.tones.join(' · ')}</Muted>
        </View>
      )}
      {!(product.subtitle || product.description || summary || measurements.length) && <Muted scale={scale}>Sin características registradas.</Muted>}
    </Card>
  );
}

export function FormFrame({ children, footer }: { children: ReactNode; footer: ReactNode }) {
  const styles = useReceptionStyles(baseStyles);
  return (
    <SafeAreaView style={styles.formSafe}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <KeyboardFormScroll contentContainerStyle={styles.formScroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}>
          <StepEntry style={styles.formWidth}>{children}</StepEntry>
        </KeyboardFormScroll>
        <VoiceStatus />
        <View style={styles.footer}><View style={styles.footerWidth}>{footer}</View></View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function CatalogDialog({ title, onClose, children, scale, icon }: { title: string; onClose: () => void; children: ReactNode; scale: number; icon?: React.ComponentProps<typeof LumisDialog>['icon'] }) {
  return <LumisDialog title={title} scale={scale} onClose={onClose} footer={<VoiceStatus />}
    icon={icon ?? (title.includes('proveedor') ? 'storefront-outline' : title.includes('categoría') ? 'grid-outline' : title.includes('Salir') ? 'exit-outline' : 'create-outline')}>
    {children}
  </LumisDialog>;
}

const baseStyles = StyleSheet.create({
  flex: { flex: 1 },
  muted: { color: colors.muted, fontFamily: fonts.regular },
  heading: { color: colors.text, fontFamily: fonts.semibold },
  card: { backgroundColor: colors.surface, padding: 20, gap: 16, borderRadius: shape.card, borderWidth: 1, borderColor: colors.border },
  fieldGroup: { gap: 4 },
  invalid: { borderColor: colors.error },
  error: { color: colors.error, fontFamily: fonts.regular },
  detected: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingTop: 2 },
  group: { gap: 8 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { borderRadius: 12, backgroundColor: colors.background, paddingVertical: 6, paddingHorizontal: 9, flexDirection: 'row', alignItems: 'center', gap: 7, maxWidth: '100%' },
  swatch: { width: 19, height: 19, borderRadius: 10, borderWidth: 1, borderColor: colors.border },
  photo: { backgroundColor: colors.tint, overflow: 'hidden', borderWidth: 1, borderColor: colors.border },
  thumbnail: { width: 74, height: 82, borderRadius: 14 },
  photoDetail: { width: '100%', aspectRatio: 1.45, borderRadius: shape.card },
  formSafe: { flex: 1, backgroundColor: colors.background },
  formScroll: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 28 },
  formWidth: { alignSelf: 'center', width: '100%', maxWidth: layout.contentWidth, gap: 16 },
  footer: { backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border, paddingHorizontal: 20, paddingVertical: 14 },
  footerWidth: { alignSelf: 'center', width: '100%', maxWidth: layout.contentWidth, flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
});
