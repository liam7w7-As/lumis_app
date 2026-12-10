import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import { pickCatalogPhoto } from '../../../recepcion/src/lib/catalogPhoto';
import type { AssistantChatReply, AssistantChatTurn } from '../../../api/src/contracts/assistantChat';
import { useTheme } from '../theme/ThemeContext';
import { ApiError, requestOnline } from '../lib/api';
import { createSupplierCatalogId } from '../supplierCatalog/ids';
import { AppModal } from './AppModal';
import { PrimaryButton } from './PrimaryButton';

export type AssistantPhoto = { base64: string; scanId: string };
export type AssistantAttachment = { kind: 'photo'; photo: AssistantPhoto }
  | { kind: 'pdf' | 'excel'; asset: DocumentPicker.DocumentPickerAsset };

export function AssistantConversation({ visible, token, onClose, onRevoke, onAction, children }: {
  visible: boolean; token: string; onClose(): void; onRevoke(): void;
  onAction(action: AssistantChatReply, attachment: AssistantAttachment): boolean;
  children?: ReactNode;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [turns, setTurns] = useState<AssistantChatTurn[]>([]);
  const [draft, setDraft] = useState('');
  const [reply, setReply] = useState<AssistantChatReply | null>(null);
  const [attachment, setAttachment] = useState<AssistantAttachment | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  const scroll = useRef<ScrollView>(null);
  useEffect(() => () => operation.current?.abort(), []);

  const run = async (label: string, task: (signal: AbortSignal) => Promise<void>) => {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(label);
    setError('');
    try { await task(controller.signal); }
    catch (problem) {
      if (controller.signal.aborted) return;
      if (problem instanceof ApiError && (problem.status === 401 || problem.code === 'ASSISTANT_DISABLED')) onRevoke();
      else setError(problem instanceof Error ? problem.message : 'No se pudo completar la solicitud.');
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted) setBusy('');
    }
  };

  const pick = (source: 'camera' | 'library' | 'document') => {
    Keyboard.dismiss();
    setShowPicker(false);
    void run('Abriendo selector…', async signal => {
      if (source === 'document') {
        const result = await DocumentPicker.getDocumentAsync({
          type: ['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv', 'application/octet-stream'],
          copyToCacheDirectory: Platform.OS !== 'android', multiple: false,
        });
        if (result.canceled || signal.aborted) return;
        const asset = result.assets[0];
        if (/\.pdf$/i.test(asset?.name ?? '')) setAttachment({ kind: 'pdf', asset });
        else if (/\.(xlsx|csv)$/i.test(asset?.name ?? '')) setAttachment({ kind: 'excel', asset });
        else throw new Error('Selecciona un PDF, Excel (.xlsx) o CSV.');
      } else {
        const base64 = await pickCatalogPhoto(source);
        if (base64 && !signal.aborted) setAttachment({ kind: 'photo', photo: { base64, scanId: createSupplierCatalogId() } });
      }
    });
  };

  const send = () => {
    const text = draft.trim();
    if (!text || operation.current) return;
    Keyboard.dismiss();
    void run('Pensando…', async signal => {
      const turn: AssistantChatTurn = { role: 'user', text };
      const history = [...turns, turn].slice(-24);
      setReply(null);
      const result = await requestOnline<AssistantChatReply>('/api/assistant/chat', {
        method: 'POST', token, signal, timeoutMs: 26000,
        body: { turns: history.slice(-9), attachment: attachment?.kind ?? null },
      });
      if (signal.aborted) return;
      setTurns([...history, { role: 'assistant', text: result.data.text }]);
      setReply(result.data);
      setDraft('');
    });
  };

  const ready = !!attachment && (reply?.action === 'product' ? attachment.kind === 'photo'
    : reply?.action === 'catalog' && attachment.kind !== 'photo');

  return <AppModal visible={visible} onRequestClose={() => { if (!operation.current) onClose(); }}>
    <KeyboardAvoidingView style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={[styles.header, { borderColor: colors.border }]}>
        <View style={[styles.mark, { backgroundColor: colors.primary + '18' }]}><Ionicons name="sparkles-outline" size={21} color={colors.primary} /></View>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Asistente Lumis · Beta</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Cerrar asistente" style={styles.icon} disabled={!!busy} onPress={onClose}>
          <Ionicons name="close" size={25} color={colors.text} />
        </Pressable>
      </View>
      <ScrollView ref={scroll} style={styles.thread} contentContainerStyle={styles.messages}
        keyboardShouldPersistTaps="handled" onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}>
        {!turns.length && <View style={[styles.bubble, { backgroundColor: colors.surface }]}>
          <Text style={[styles.message, { color: colors.text }]}>Hola. Escribe qué necesitas. Puedes adjuntar una ficha técnica o un archivo para Mi catálogo.</Text>
        </View>}
        {turns.map((turn, index) => <View key={index} style={[styles.bubble, turn.role === 'user' && styles.mine,
          { backgroundColor: turn.role === 'user' ? colors.primary : colors.surface }]}>
          <Text style={[styles.message, { color: turn.role === 'user' ? colors.onPrimary : colors.text }]}>{turn.text}</Text>
        </View>)}
        {reply?.action && reply.action !== 'none' && <View style={[styles.action, { borderColor: colors.border }]}>
          <Text style={{ color: colors.text }}>{reply.action === 'product' ? 'Registrar producto desde la ficha' : 'Importar a Mi catálogo'}</Text>
          {reply.pricing && <Text style={{ color: colors.muted }}>
            {reply.pricing.mode === 'markup' ? 'Recargo sobre costo' : 'Margen de venta'} · {reply.pricing.percent} %
          </Text>}
          {reply.exportPdf && <Text style={{ color: colors.muted }}>Generar PDF con el logo de la empresa.</Text>}
          {ready ? <PrimaryButton title="Continuar con esta tarea" disabled={!!busy} onPress={() => {
            if (!operation.current && attachment && onAction(reply, attachment)) { setReply(null); setAttachment(null); }
          }} /> : <Text style={{ color: colors.muted }}>{reply.action === 'product' ? 'Adjunta una foto de la ficha.' : 'Adjunta el PDF o Excel del proveedor.'}</Text>}
        </View>}
        {children}
        {busy === 'Pensando…' && <View style={[styles.bubble, styles.mine, { backgroundColor: colors.primary }]}>
          <Text style={[styles.message, { color: colors.onPrimary }]}>{draft.trim()}</Text>
        </View>}
        {!!busy && <View accessibilityLiveRegion="polite" style={styles.row}><ActivityIndicator color={colors.primary} /><Text style={{ color: colors.muted }}>{busy}</Text></View>}
        {!!error && <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text>}
      </ScrollView>
      <View style={[styles.composer, { borderColor: colors.border, backgroundColor: colors.surface }]}>
        {showPicker && <View style={styles.row}>
          {([{ source: 'document', title: 'PDF o Excel' }, { source: 'library', title: 'Galería' }, { source: 'camera', title: 'Cámara' }] as const).map(item =>
            <Pressable key={item.source} accessibilityRole="button" style={styles.icon} onPress={() => pick(item.source)}>
              <Text style={{ color: colors.primary }}>{item.title}</Text>
            </Pressable>)}
        </View>}
        {attachment && <View style={styles.row}>
          <Ionicons name={attachment.kind === 'photo' ? 'image-outline' : 'document-outline'} color={colors.primary} size={20} />
          <Text numberOfLines={1} style={{ flex: 1, color: colors.text }}>{attachment.kind === 'photo' ? 'Foto de la ficha' : attachment.asset.name}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Quitar adjunto" disabled={!!busy} onPress={() => setAttachment(null)} style={styles.icon}>
            <Ionicons name="close" color={colors.muted} size={21} />
          </Pressable>
        </View>}
        <View style={styles.row}>
          <Pressable accessibilityRole="button" accessibilityLabel="Adjuntar archivo o foto" disabled={!!busy} onPress={() => setShowPicker(value => !value)} style={styles.icon}>
            <Ionicons name="attach-outline" size={26} color={colors.primary} />
          </Pressable>
          <TextInput accessibilityLabel="Mensaje al asistente" placeholder="Escribe un mensaje" placeholderTextColor={colors.muted}
            multiline maxLength={1000} editable={!busy} value={draft} onChangeText={setDraft}
            style={[styles.input, { backgroundColor: colors.background, color: colors.text }]} />
          <Pressable accessibilityRole="button" accessibilityLabel="Enviar mensaje" disabled={!!busy || !draft.trim()} onPress={send}
            style={[styles.mark, { backgroundColor: colors.primary, opacity: busy || !draft.trim() ? 0.45 : 1 }]}>
            <Ionicons name="send" size={19} color={colors.onPrimary} />
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  </AppModal>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  mark: { width: 44, height: 44, borderRadius: 15, justifyContent: 'center', alignItems: 'center' },
  title: { flex: 1, fontFamily: 'Poppins-SemiBold', fontSize: 17 },
  thread: { flex: 1 },
  messages: { padding: 16, gap: 12 },
  bubble: { alignSelf: 'flex-start', maxWidth: '90%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
  mine: { alignSelf: 'flex-end' },
  message: { fontFamily: 'Poppins', fontSize: 14, lineHeight: 21 },
  action: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 12, gap: 8 },
  composer: { padding: 10, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  icon: { minWidth: 44, minHeight: 44, paddingHorizontal: 8, justifyContent: 'center', alignItems: 'center' },
  input: { flex: 1, minHeight: 44, maxHeight: 110, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Poppins', fontSize: 14 },
});
