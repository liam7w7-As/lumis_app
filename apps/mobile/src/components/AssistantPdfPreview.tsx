import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PreparedPdf } from '../lib/pdfFile';
import { useTheme } from '../theme/ThemeContext';
import { AppModal } from './AppModal';
import { PdfViewer } from './PdfViewer';
import { PrimaryButton } from './PrimaryButton';

export function AssistantPdfPreview({ pdf, onClose, onShare }: { pdf: PreparedPdf; onClose(): void; onShare(): Promise<void> }) {
  const { colors } = useTheme(), insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const sharing = useRef(false);
  return <AppModal visible onRequestClose={() => { if (!busy) onClose(); }}>
    <View style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={[styles.header, { borderColor: colors.border }]}>
        <View style={styles.title}><Text style={{ color: colors.text, fontFamily: 'Poppins-SemiBold', fontSize: 17 }}>Vista previa</Text>
          <Text numberOfLines={1} style={{ color: colors.muted, fontFamily: 'Poppins', fontSize: 11 }}>{pdf.fileName}</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel="Cerrar vista previa de ficha" disabled={busy} onPress={onClose} style={styles.close}>
          <Ionicons name="close" size={25} color={colors.text} />
        </Pressable>
      </View>
      <PdfViewer pdf={pdf} onError={setError} />
      <View style={styles.actions}>{!!error && <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text>}
        <PrimaryButton title="Compartir PDF" disabled={busy} onPress={() => {
          if (sharing.current) return;
          sharing.current = true;
          setBusy(true); setError('');
          void onShare().catch(problem => setError(problem instanceof Error ? problem.message : 'No se pudo compartir el archivo.')).finally(() => { sharing.current = false; setBusy(false); });
        }} />
      </View>
    </View>
  </AppModal>;
}
const styles = StyleSheet.create({
  screen: { flex: 1 }, header: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { flex: 1, gap: 3 }, close: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }, actions: { padding: 14, gap: 10 },
});
