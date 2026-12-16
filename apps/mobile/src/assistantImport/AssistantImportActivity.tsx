import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../theme/ThemeContext';
import { PrimaryButton } from '../components/PrimaryButton';
import type { ImportActivity } from './status';

/** Lives inside the chat's AppModal, so opening it never backgrounds or pauses the PDF worker. */
export function AssistantImportActivity({ activity, onMinimize, onPause }: {
  activity: ImportActivity; onMinimize(): void; onPause?(): void;
}) {
  const { colors } = useTheme();
  const progress = activity.progress;
  const percent = progress?.pageCount ? Math.min(100, Math.floor(progress.completedPages / progress.pageCount * 100)) : null;
  const title = activity.stage === 'preparing' ? 'Preparando el archivo' : activity.stage === 'saving' ? 'Guardando productos'
    : activity.stage === 'checking' ? 'Preparando la revisión' : 'Analizando el archivo';
  return <View style={styles.overlay} accessibilityViewIsModal>
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.top}><View style={[styles.symbol, { backgroundColor: colors.primary + '14' }]}>
        <ActivityIndicator size="large" color={colors.primary} accessibilityLabel={title} />
      </View><Pressable accessibilityRole="button" accessibilityLabel="Minimizar progreso" onPress={onMinimize} style={styles.close}>
        <Ionicons name="chevron-down-outline" size={24} color={colors.muted} />
      </Pressable></View>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{title}</Text>
      <Text numberOfLines={2} style={[styles.file, { color: colors.muted }]}>{activity.fileName}</Text>
      <Text accessibilityLiveRegion="polite" style={[styles.message, { color: colors.text }]}>{activity.message}</Text>
      {percent !== null && <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: percent }}
        accessibilityLabel="Páginas procesadas" style={[styles.track, { backgroundColor: colors.primary + '15' }]}>
        <View style={[styles.bar, { backgroundColor: colors.primary, width: `${percent}%` }]} />
      </View>}
      {progress && <Text style={[styles.file, { color: colors.muted }]}>
        {progress.pageCount ? `${progress.completedPages} de ${progress.pageCount} ${progress.unit === 'batches' ? 'partes procesadas' : 'páginas procesadas'} · ` : ''}{progress.total} productos recibidos
      </Text>}
      <Text style={[styles.message, { color: colors.muted }]}>{activity.stage === 'saving'
        ? 'Estamos confirmando el guardado. Espera el mensaje con el resultado.'
        : 'Te avisaremos cuando termine. Después podrás revisar los productos antes de guardarlos.'}</Text>
      <PrimaryButton title="Ver progreso en el chat" onPress={onMinimize} />
      {onPause && <Pressable accessibilityRole="button" accessibilityLabel="Pausar lectura del archivo" onPress={onPause} style={styles.pause}>
        <Text style={[styles.file, { color: colors.primary }]}>Pausar lectura</Text>
      </Pressable>}
    </View>
  </View>;
}
const styles = StyleSheet.create({
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#090b1d80', justifyContent: 'center', padding: 22, zIndex: 5 },
  card: { borderRadius: 26, borderWidth: StyleSheet.hairlineWidth, padding: 24, gap: 14, width: '100%', maxWidth: 480, alignSelf: 'center' },
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }, symbol: { width: 64, height: 64, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  close: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 21 }, message: { fontFamily: 'Poppins', fontSize: 14, lineHeight: 22 },
  file: { fontFamily: 'Poppins', fontSize: 12, lineHeight: 19 }, track: { height: 7, borderRadius: 4, overflow: 'hidden' }, bar: { height: '100%', borderRadius: 4 },
  pause: { minHeight: 44, justifyContent: 'center', alignItems: 'center' },
});
