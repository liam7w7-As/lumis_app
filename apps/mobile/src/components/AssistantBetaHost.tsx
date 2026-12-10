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
import { IS_NOVALED } from '../lib/backend';
import { rememberAssistantProduct } from '../offline/runtime';
import { useSupplierCatalog } from '../supplierCatalog/SupplierCatalogProvider';
import { catalogInstructionExample, readCatalogInstruction } from '../supplierCatalog/import/assistantTask';
import { SupplierCatalogExport } from '../supplierCatalog/export/SupplierCatalogExport';
import { SupplierCatalogQuickImport } from '../supplierCatalog/ui/SupplierCatalogQuickImport';
import { createSupplierCatalogId } from '../supplierCatalog/ids';
import { FormModal } from './FormModal';
import { PrimaryButton } from './PrimaryButton';

type ProductMatch = { id: number; name: string; price: number };
type Review = { state: 'review'; name: string | null; price: number | null; candidates: ProductMatch[] };
type Result = Review | { state: 'saved'; product: Product };
type AssistantView = 'menu' | 'product' | 'excel' | 'pdf' | 'catalog-task' | 'catalog-pdf';
type Photo = { base64: string; scanId: string };

const endpoint = '/api/assistant';
const defaultInstruction = 'Agrega este producto desde la ficha técnica';
const addRequest = /^(?:por favor[ ,]+)?(?:agrega|agregar|añade|añadir|registra|registrar|crea|crear|guarda|guardar)(?: este| el| un)? producto(?: (?:desde|con|de) (?:esta|la|su) ficha(?: técnica)?)?[.!]?$/iu;

export function AssistantBetaHost() {
  const { token, user } = useAuth();
  const path = usePathname();
  if (IS_NOVALED || !token || !user || path === '/login' || path === '/') return null;
  return <AssistantAccess key={JSON.stringify([user.businessId, user.id, token])} token={token} />;
}

function AssistantAccess({ token }: { token: string }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const path = usePathname();
  const [enabled, setEnabled] = useState(false);
  const [view, setView] = useState<AssistantView | null>(null);
  const [savedCatalog, setSavedCatalog] = useState<string | null>(null);
  const [menuError, setMenuError] = useState('');
  const { user } = useAuth();
  const { canManage, snapshot } = useSupplierCatalog();
  const [catalogInstruction, setCatalogInstruction] = useState(catalogInstructionExample);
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
  const startImport = (format: 'pdf' | 'excel', automatic: boolean) => {
    if (!canManage) {
      setMenuError('Mi catálogo no está listo para guardar. Revisa el acceso y la sincronización de tu empresa.');
      return;
    }
    try {
      setPricing(automatic ? readCatalogInstruction(catalogInstruction) : undefined);
      Keyboard.dismiss();
      setMenuError('');
      setView(format);
    } catch (problem) {
      setMenuError(problem instanceof Error ? problem.message : 'Revisa la instrucción.');
    }
  };
  if (!enabled) return null;
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel="Abrir Asistente Lumis"
      onPress={() => { void check().then(allowed => { if (allowed) { setMenuError(''); setSavedCatalog(null); setPricing(undefined); setView('menu'); } }); }}
      style={[styles.launcher, { right: insets.right + 16, bottom: insets.bottom + 16, backgroundColor: colors.primary }]}>
      <Ionicons name="sparkles-outline" size={23} color={colors.onPrimary} />
    </Pressable>
    {view === 'menu' && <FormModal title="Asistente Lumis · Beta" visible icon="sparkles-outline" onClose={() => setView(null)}>
      {savedCatalog ? <>
        <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>Catálogo guardado en este teléfono. Se sincronizará con tu empresa.</Text>
        {pricing && catalogForExport && <PrimaryButton title="Volver al PDF" icon="document-text-outline" onPress={() => setView('catalog-pdf')} />}
        <PrimaryButton title="Abrir catálogo" onPress={() => {
          setView(null);
          if (path === '/mi-catalogo') router.setParams({ catalogId: savedCatalog });
          else router.push({ pathname: '/mi-catalogo', params: { catalogId: savedCatalog } });
        }} />
      </> : <>
        <PrimaryButton title="Registrar producto desde ficha" icon="camera-outline" onPress={() => setView('product')} />
        {user?.role === 'admin' && <>
          <Text style={{ color: colors.muted }}>Mi catálogo</Text>
          <PrimaryButton title="Preparar catálogo con precios y PDF" icon="sparkles-outline" onPress={() => { setMenuError(''); setView('catalog-task'); }} />
          <View style={styles.row}>
            {([{ id: 'pdf', label: 'Importar PDF' }, { id: 'excel', label: 'Importar Excel' }] as const).map(action =>
              <Pressable key={action.id} accessibilityRole="button" style={[styles.option, { borderColor: colors.border }]}
                onPress={() => startImport(action.id, false)}>
                <Text style={{ color: colors.primary }}>{action.label}</Text>
              </Pressable>)}
          </View>
        </>}
        {!!menuError && <Text accessibilityRole="alert" style={{ color: colors.error }}>{menuError}</Text>}
      </>}
    </FormModal>}
    {view === 'catalog-task' && user?.role === 'admin' && <FormModal title="Preparar catálogo" visible icon="sparkles-outline"
      onClose={() => { setMenuError(''); setView('menu'); }}>
      <AssistantInput label="¿Cómo quieres preparar el catálogo?" value={catalogInstruction}
        onChangeText={setCatalogInstruction} maxLength={240} multiline />
      <View style={styles.row}>
        <PrimaryButton title="Elegir PDF" onPress={() => startImport('pdf', true)} />
        <PrimaryButton title="Elegir Excel" onPress={() => startImport('excel', true)} />
      </View>
      {!!menuError && <Text accessibilityRole="alert" style={{ color: colors.error }}>{menuError}</Text>}
    </FormModal>}
    {view === 'catalog-pdf' && user?.role === 'admin' && (catalogForExport
      ? <SupplierCatalogExport visible automatic catalog={catalogForExport} items={snapshot.items} authorize={authorize} onClose={() => setView('menu')} />
      : <FormModal visible title="Catálogo PDF" onClose={() => setView('menu')}>
        <Text style={{ color: colors.muted }}>Esperando los artículos del catálogo…</Text>
      </FormModal>)}
    {view === 'product' && <ProductAssistant token={token} onClose={() => setView('menu')} onRevoke={revoke} />}
    {(view === 'pdf' || view === 'excel') && user?.role === 'admin' && <SupplierCatalogQuickImport assistant
      mode={view === 'pdf' ? 'scan' : 'file'}
      pricing={pricing} beforeSave={authorize}
      onClose={() => setView(pricing ? 'catalog-task' : 'menu')}
      onSaved={(_supplierId, catalogId) => { setSavedCatalog(catalogId); setView(pricing ? 'catalog-pdf' : 'menu'); }} />}
  </>;
}

function ProductAssistant({ token, onClose, onRevoke }: { token: string; onClose(): void; onRevoke(): void }) {
  const { colors } = useTheme();
  const [instruction, setInstruction] = useState(defaultInstruction);
  const [photo, setPhoto] = useState<Photo | null>(null);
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
    if (!review && !addRequest.test(instruction.trim())) {
      setError('Para esta prueba, escribe «Agrega este producto» y adjunta una ficha.');
      return;
    }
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
  const buttonText = review ? 'Registrar producto' : read ? 'Reintentar registro' : 'Enviar al asistente';

  return <FormModal visible title="Asistente Lumis · Beta" icon="sparkles-outline" onClose={() => { if (!busy.current) onClose(); }}
    footer={result ? <PrimaryButton title="Listo" onPress={onClose} /> :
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
      <AssistantInput label="¿Qué quieres hacer?" value={instruction} onChangeText={setInstruction} editable={!stage} maxLength={180} />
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
