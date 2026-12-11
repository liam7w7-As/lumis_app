import type { CatalogPricingRule } from '../../../api/src/contracts/supplierCatalog';
import type { ComponentProps } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Image, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, usePathname } from 'expo-router';
import { pickCatalogPhoto } from '../../../recepcion/src/lib/catalogPhoto';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { requestOnline, ApiError, type Product } from '../lib/api';
import { API_URL, IS_NOVALED } from '../lib/backend';
import { rememberAssistantProduct } from '../offline/runtime';
import { useSupplierCatalog } from '../supplierCatalog/SupplierCatalogProvider';
import { AssistantConversation, type AssistantAttachment, type AssistantPhoto } from './AssistantConversation';
import { SupplierCatalogExport } from '../supplierCatalog/export/SupplierCatalogExport';
import { SupplierCatalogQuickImport } from '../supplierCatalog/ui/SupplierCatalogQuickImport';
import { createSupplierCatalogId } from '../supplierCatalog/ids';
import { FormModal } from './FormModal';
import { PrimaryButton } from './PrimaryButton';

type ProductMatch = { id: number; name: string; price: number };
type Review = { state: 'review'; name: string | null; price: number | null; candidates: ProductMatch[] };
type Result = Review | { state: 'saved'; product: Product };
type AssistantView = 'chat' | 'product' | 'excel' | 'pdf' | 'catalog-pdf';

const endpoint = '/api/assistant';

export function AssistantBetaHost() {
  const { token, user } = useAuth();
  const path = usePathname();
  if (IS_NOVALED || !token || !user || path === '/login' || path === '/') return null;
  const historyScope = JSON.stringify([API_URL, user.businessId, user.id]);
  return <AssistantAccess key={JSON.stringify([historyScope, token])} token={token} historyScope={historyScope} />;
}

function AssistantAccess({ token, historyScope }: { token: string; historyScope: string }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const path = usePathname();
  const [enabled, setEnabled] = useState(false);
  const [view, setView] = useState<AssistantView | null>(null);
  const [savedCatalog, setSavedCatalog] = useState<string | null>(null);
  const [activity, setActivity] = useState('');
  const [taskAttachment, setTaskAttachment] = useState<AssistantAttachment | null>(null);
  const { user } = useAuth();
  const { canManage, snapshot } = useSupplierCatalog();
  const [exportPdf, setExportPdf] = useState(false);
  const [pricing, setPricing] = useState<CatalogPricingRule | undefined>();
  const catalogForExport = snapshot.catalogs.find(catalog => catalog.id === savedCatalog);
  const verification = useRef<{ controller: AbortController; result: Promise<boolean> } | null>(null);
  const check = useCallback(() => {
    if (verification.current) return verification.current.result;
    const controller = new AbortController();
    const result = (async () => {
      let allowed: boolean;
      try {
        const { data } = await requestOnline<{ enabled: boolean }>(endpoint + '/access', {
          token, timeoutMs: 6000, signal: controller.signal,
        });
        allowed = data?.enabled === true;
      } catch (error) {
        if (!(error instanceof ApiError) || ![401, 403, 404].includes(error.status)) return false;
        allowed = false;
      }
      if (controller.signal.aborted) return false;
      setEnabled(allowed);
      if (!allowed) setView(null);
      return allowed;
    })().finally(() => {
      if (verification.current?.controller === controller) verification.current = null;
    });
    verification.current = { controller, result };
    return result;
  }, [token]);
  const authorize = useCallback(async () => {
    if (!await check()) throw new Error('Conéctate para verificar que tu acceso al asistente sigue activo.');
  }, [check]);
  useEffect(() => {
    const initial = setTimeout(() => { void check(); }, 0);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void check(); });
    const timer = setInterval(() => { if (AppState.currentState === 'active') void check(); }, 30000);
    return () => { clearTimeout(initial); verification.current?.controller.abort(); subscription.remove(); clearInterval(timer); };
  }, [check]);
  const revoke = () => { verification.current?.controller.abort(); setEnabled(false); setView(null); };
  if (!enabled) return null;
  const launcherSide = path === '/quotes' || path === '/pos'
    ? { left: insets.left + 16 }
    : { right: insets.right + 16 };
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel="Abrir Asistente Lumis"
      onPress={() => { void check().then(allowed => { if (allowed) setView('chat'); }); }}
      style={[styles.launcher, launcherSide, { bottom: insets.bottom + 16, backgroundColor: colors.primary }]}>
      <Ionicons name="chatbubble-ellipses-outline" size={23} color={colors.onPrimary} />
    </Pressable>
    <AssistantConversation visible={view === 'chat'} token={token} historyScope={historyScope} accountName={user?.name}
      onClose={() => setView(null)} onRevoke={revoke} onThreadChange={() => { setActivity(''); setSavedCatalog(null); }}
      onAction={(reply, attachment) => {
        if (reply.action === 'product' && attachment.kind === 'photo') {
          setTaskAttachment(attachment);
          setActivity('');
          setView('product');
          return true;
        }
        if (reply.action !== 'catalog' || attachment.kind === 'photo' || user?.role !== 'admin' || !canManage) {
          setActivity('Tu cuenta o el estado de sincronización no permite guardar este catálogo.');
          return false;
        }
        setExportPdf(reply.exportPdf);
        setPricing(reply.pricing ?? undefined);
        setSavedCatalog(null);
        setActivity('');
        setTaskAttachment(attachment);
        setView(attachment.kind);
        return true;
      }}>
      {!!activity && <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>{activity}</Text>}
      {!!savedCatalog && <View style={styles.group}>
        {exportPdf && catalogForExport && <PrimaryButton title="Ver PDF" icon="document-text-outline" onPress={() => setView('catalog-pdf')} />}
        <PrimaryButton title="Abrir catálogo" onPress={() => {
          setView(null);
          if (path === '/mi-catalogo') router.setParams({ catalogId: savedCatalog });
          else router.push({ pathname: '/mi-catalogo', params: { catalogId: savedCatalog } });
        }} />
      </View>}
    </AssistantConversation>
    {view === 'catalog-pdf' && user?.role === 'admin' && (catalogForExport
      ? <SupplierCatalogExport visible automatic catalog={catalogForExport} items={snapshot.items} authorize={authorize} onClose={() => setView('chat')} />
      : <FormModal visible title="Catálogo PDF" onClose={() => setView('chat')}>
        <Text style={{ color: colors.muted }}>Esperando los artículos del catálogo…</Text>
      </FormModal>)}
    {view === 'product' && taskAttachment?.kind === 'photo' && <ProductAssistant token={token} initialPhoto={taskAttachment.photo}
      onClose={message => { setTaskAttachment(null); if (message) setActivity(message); setView('chat'); }} onRevoke={revoke} />}
    {(view === 'pdf' || view === 'excel') && user?.role === 'admin' && taskAttachment && taskAttachment.kind !== 'photo' && <SupplierCatalogQuickImport assistant
      mode={view === 'pdf' ? 'scan' : 'file'} attachment={taskAttachment.asset}
      pricing={pricing} exportPdf={exportPdf} beforeSave={authorize}
      onClose={() => { setTaskAttachment(null); setView('chat'); }}
      onSaved={(_supplierId, catalogId) => {
        setTaskAttachment(null);
        setSavedCatalog(catalogId);
        setActivity('Catálogo guardado en este teléfono. Se sincronizará con tu empresa.');
        setView(exportPdf ? 'catalog-pdf' : 'chat');
      }} />}
  </>;
}

function ProductAssistant({ token, initialPhoto, onClose, onRevoke }: { token: string; initialPhoto: AssistantPhoto; onClose(message?: string): void; onRevoke(): void }) {
  const { colors } = useTheme();
  const [photo, setPhoto] = useState(initialPhoto);
  const [read, setRead] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [result, setResult] = useState<{ product: ProductMatch; created: boolean } | null>(null);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [separate, setSeparate] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const busy = useRef(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const run = async (label: string, task: (signal: AbortSignal) => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    const controller = new AbortController();
    active.current = controller;
    setStage(label);
    setError('');
    try { await task(controller.signal); }
    catch (problem) {
      if (controller.signal.aborted) return;
      if (problem instanceof ApiError && (problem.code === 'ASSISTANT_DISABLED' || problem.status === 401)) onRevoke();
      else setError(problem instanceof Error ? problem.message : 'No se pudo completar la tarea.');
    } finally {
      busy.current = false;
      if (!controller.signal.aborted) setStage('');
    }
  };

  const pick = (source: 'camera' | 'library') => void run('Abriendo imagen…', async signal => {
    const base64 = await pickCatalogPhoto(source);
    if (base64 && !signal.aborted) {
      setPhoto({ base64, scanId: createSupplierCatalogId() });
      setRead(false);
    }
  });
  const process = () => {
    if (!photo || busy.current) return;
    const amount = price.trim().replace(',', '.');
    if (review && (!name.trim() || !/^\d{1,10}(?:\.\d{1,2})?$/.test(amount))) {
      setError('Escribe un nombre y un precio de venta válido.');
      return;
    }
    Keyboard.dismiss();
    void run(read ? 'Revisando y registrando…' : 'Leyendo ficha técnica…', async signal => {
      if (!read) {
        await requestOnline(endpoint + '/product-sheet', { method: 'POST', token, body: photo, signal, timeoutMs: 75000 });
        if (signal.aborted) return;
        setRead(true);
        setStage('Buscando productos y guardando…');
      }
      const { data } = await requestOnline<Result>(endpoint + '/products', {
        method: 'POST', token, signal,
        body: { scanId: photo.scanId, ...(review ? { name: name.trim(), price: Number(amount), createSeparate: separate } : {}) },
      });
      if (signal.aborted) return;
      if (data.state === 'review') {
        setName(data.name ?? '');
        setPrice(data.price === null ? '' : String(data.price));
        setSeparate(false);
        setReview(data);
      } else {
        setResult({ product: data.product, created: true });
        void rememberAssistantProduct(token, data.product).catch(() => {});
      }
    });
  };
  const buttonText = review ? 'Registrar producto' : read ? 'Reintentar registro' : 'Leer y registrar ficha';

  return <FormModal visible title="Asistente Lumis · Beta" icon="sparkles-outline" onClose={() => { if (!busy.current) onClose(); }}
    footer={result ? <PrimaryButton title="Volver al chat" onPress={() => onClose(result.created ? 'Producto registrado: ' + result.product.name : 'Producto existente: ' + result.product.name)} /> :
      <PrimaryButton title={buttonText} disabled={!photo || !!stage} onPress={process} />}>
    {result ? <View accessibilityLiveRegion="polite" style={styles.group}>
      <Text style={{ color: colors.text, fontFamily: 'Poppins-SemiBold' }}>
        {result.created ? 'Producto registrado' : 'Producto existente'}
      </Text>
      <Text style={{ color: colors.text }}>{result.product.name}</Text>
      <Text style={{ color: colors.muted }}>{result.created ? 'Disponible en Productos para cotizaciones y ventas.' : 'Puedes buscarlo por nombre al añadir artículos.'}</Text>
    </View> : review ? <>
      <Text style={{ color: colors.text }}>{review.candidates.length ? 'Encontré productos con ese nombre.' : 'Completa los datos que faltan en la ficha.'}</Text>
      {review.candidates.map(product => <Pressable key={product.id} accessibilityRole="button" disabled={!!stage}
        onPress={() => setResult({ product, created: false })} style={[styles.option, { borderColor: colors.border }]}>
        <Text style={{ color: colors.primary }}>{'Usar ' + product.name + ' · #' + product.id}</Text>
      </Pressable>)}
      <AssistantInput label="Nombre del producto" value={name} onChangeText={value => { setName(value); setSeparate(false); }} editable={!stage} maxLength={150} />
      <AssistantInput label="Precio de venta" value={price} onChangeText={setPrice} editable={!stage} keyboardType="decimal-pad" />
      {!!review.candidates.length && name.trim() === review.name && <Pressable accessibilityRole="checkbox" disabled={!!stage}
        accessibilityState={{ checked: separate }} onPress={() => setSeparate(current => !current)} style={styles.row}>
        <Ionicons name={separate ? 'checkbox' : 'square-outline'} color={colors.primary} size={22} />
        <Text style={{ color: colors.text }}>Registrar como producto distinto</Text>
      </Pressable>}
    </> : <>
      {photo && <Image source={{ uri: 'data:image/jpeg;base64,' + photo.base64 }} resizeMode="contain" style={styles.photo} accessibilityLabel="Ficha técnica seleccionada" />}
      <View style={styles.row}>
        <Pressable style={[styles.option, { borderColor: colors.border }]} accessibilityRole="button" onPress={() => pick('camera')} disabled={!!stage}>
          <Text style={{ color: colors.primary }}>Tomar foto</Text>
        </Pressable>
        <Pressable style={[styles.option, { borderColor: colors.border }]} accessibilityRole="button" onPress={() => pick('library')} disabled={!!stage}>
          <Text style={{ color: colors.primary }}>Elegir imagen</Text>
        </Pressable>
      </View>
    </>}
    {!!stage && <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>{stage}</Text>}
    {!!error && <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text>}
  </FormModal>;
}

function AssistantInput({ label, ...props }: ComponentProps<typeof TextInput> & { label: string }) {
  const { colors } = useTheme();
  return <View style={styles.field}>
    <Text style={{ color: colors.muted }}>{label}</Text>
    <TextInput {...props} accessibilityLabel={label} style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
  </View>;
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, fontFamily: 'Poppins' },
  launcher: { position: 'absolute', width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center', elevation: 5, zIndex: 10 },
  photo: { width: '100%', height: 146 },
  group: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  option: { borderWidth: 1, borderRadius: 12, minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
});
