import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { router } from 'expo-router';
import { useReceptionCatalog } from '../../../recepcion/src/context/ReceptionCatalogProvider';
import { useReceptionModule } from '../receptionModule/ReceptionModuleProvider';
import { useSupplierCatalog } from '../supplierCatalog/SupplierCatalogProvider';
import { combineSyncStatus, retrySyncModules, type ModuleSyncStatus } from '../offline/moduleStatus';
import { feedback } from '../lib/feedback';
import { IS_NOVALED } from '../lib/backend';
import { parseClientEmail } from '../lib/clientEmail';
import { canRepairClientEmail } from '../offline/clientEmailRepair';
import { offlineOperations, offlineSnapshot, repairOfflineClientEmail, resolveOfflineConflict, retryOffline, subscribeOffline } from '../offline/runtime';
import type { Operation, Status } from '../offline/types';
import { AnimatedInput } from './AnimatedInput';
import { FormModal } from './FormModal';
import { PrimaryButton } from './PrimaryButton';

const entityNames: Record<string, string> = {
  clients: 'cliente', products: 'producto', quotes: 'cotización', sales: 'venta',
  branches: 'sucursal', agents: 'vendedor', business: 'datos de la empresa',
};

function operationLabel(op: Operation) {
  const kind = op.path.split('/')[2];
  const verb = op.method === 'DELETE' ? 'Eliminar' : op.method === 'POST' ? 'Registrar' : 'Actualizar';
  const name = typeof op.body?.name === 'string' && op.body.name.trim();
  return `${verb} ${entityNames[kind] ?? 'cambio'}${name ? ' · ' + name : ''}`;
}

function reviewConflict(id: string) {
  feedback.alert('Resolver cambio de documento', 'Otro equipo modificó este documento. ¿Quieres aplicar tus cambios pendientes sobre la versión actual del servidor? Se conservarán las demás operaciones pendientes.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Aplicar mis cambios', onPress: () => { void resolveOfflineConflict(id).catch(error => feedback.error('No se pudo resolver', String(error))); } },
  ]);
}

export function OfflineStatus() {
  const commercial = useSyncExternalStore(subscribeOffline, offlineSnapshot, offlineSnapshot);
  const { user, token } = useAuth();
  const receptionModule = useReceptionModule();
  const reception = useReceptionCatalog();
  const supplier = useSupplierCatalog();
  const modules: ModuleSyncStatus[] = [
    { key: 'reception', label: 'Recepción', enabled: !IS_NOVALED && !!receptionModule.session,
      pendingCount: reception.pendingCount, syncing: reception.syncing, error: reception.error, lastSyncAt: reception.lastSyncAt },
    { key: 'catalog', label: 'Mi catálogo', enabled: !IS_NOVALED,
      pendingCount: supplier.pendingCount, syncing: supplier.syncing, error: supplier.error, lastSyncAt: supplier.lastSyncAt },
  ];
  const status = combineSyncStatus(commercial, modules);
  if (!user || (status.online && !status.pending && !status.preparing && !status.message)) return null;
  const retry = () => retrySyncModules([
    retryOffline,
    ...(!IS_NOVALED ? [supplier.refresh] : []),
    ...(!IS_NOVALED && receptionModule.session ? [async () => { await receptionModule.refresh(); await reception.refresh(); }] : []),
  ]);
  return <SyncNotice key={`${user.businessId}:${user.id}:${user.role}:${token}`} status={status} commercial={commercial} modules={modules} onRetry={retry} />;
}

function SyncNotice({ status, commercial, modules, onRetry }: { status: Status; commercial: Status; modules: readonly ModuleSyncStatus[]; onRetry(): Promise<void> }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [correction, setCorrection] = useState<{ id: string; name: string; email: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [validation, setValidation] = useState<string | null>(null);
  const savingRef = useRef(false);
  const retryingRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const operations = open ? offlineOperations() : [];
  const needsEmail = !IS_NOVALED && operations.some(canRepairClientEmail);
  const animating = status.online && status.syncing && !status.errors;
  const title = status.errors ? 'Revisa los cambios pendientes' : !status.online ? 'Sin conexión'
    : status.preparing ? 'Preparando datos sin conexión' : status.syncing ? 'Sincronizando' : 'Cambios pendientes';
  const color = status.errors ? colors.error : colors.primary;
  const pendingLabel = status.pending === 1 ? '1 cambio pendiente' : `${status.pending} cambios pendientes`;

  const close = () => {
    if (savingRef.current) return;
    setCorrection(null);
    setValidation(null);
    setOpen(false);
  };

  const startCorrection = (op: Operation) => {
    setValidation(null);
    setCorrection({ id: op.id, name: op.body?.name ?? 'Cliente', email: op.body?.email ?? '' });
  };

  const saveCorrection = async () => {
    if (!correction || savingRef.current) return;
    const email = parseClientEmail(correction.email);
    if (!email.ok) { setValidation(email.message); return; }
    savingRef.current = true;
    setSaving(true);
    setValidation(null);
    Keyboard.dismiss();
    try {
      await repairOfflineClientEmail(correction.id, email.value ?? '');
      if (alive.current) setCorrection(null);
    } catch (error) {
      if (alive.current) setValidation(error instanceof Error ? error.message : 'No se pudo corregir el correo.');
    } finally {
      savingRef.current = false;
      if (alive.current) setSaving(false);
    }
  };

  const retry = async () => {
    if (retryingRef.current) return;
    retryingRef.current = true; setRetrying(true);
    try { await onRetry(); }
    catch (error) { if (alive.current) feedback.error('No se pudo sincronizar', error instanceof Error ? error.message : 'Inténtalo nuevamente.'); }
    finally { retryingRef.current = false; if (alive.current) setRetrying(false); }
  };

  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}. ${pendingLabel}. Ver sincronización`}
      onPress={() => setOpen(true)} style={[styles.floating, { bottom: insets.bottom + 80, backgroundColor: colors.surface, borderColor: color }]}>
      {animating ? <ActivityIndicator size="small" color={color} /> : <Ionicons
        name={status.errors ? 'alert-circle-outline' : status.online ? 'cloud-upload-outline' : 'cloud-offline-outline'} size={23} color={color} />}
      {!!status.pending && <View style={[styles.count, { backgroundColor: color }]}>
        <Text style={[styles.countText, { color: colors.onPrimary }]}>{status.pending}</Text>
      </View>}
    </Pressable>

    <FormModal visible={open} title={correction ? 'Corregir correo' : 'Sincronización'} icon={correction ? 'mail-outline' : 'cloud-outline'}
      onClose={close} footer={correction ? <PrimaryButton title="Guardar corrección" onPress={() => void saveCorrection()} loading={saving} />
        : <PrimaryButton title="Sincronizar ahora" onPress={() => { void retry(); }} loading={retrying || animating} />}>
      {correction ? <>
        <Text style={[styles.heading, { color: colors.text }]}>{correction.name}</Text>
        <Text style={[styles.text, { color: colors.muted }]}>Corrige el correo o déjalo vacío para registrar al cliente sin correo.</Text>
        <AnimatedInput icon="mail-outline" placeholder="Correo opcional" keyboardType="email-address" value={correction.email}
          onChangeText={email => { setCorrection({ ...correction, email }); setValidation(null); }} />
        {!!validation && <Text accessibilityLiveRegion="polite" style={[styles.text, { color: colors.error }]}>{validation}</Text>}
      </> : <>
        <Text style={[styles.heading, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.text, { color: colors.muted }]}>{commercial.readyAt ? `Cotizaciones y ventas · ${new Date(commercial.readyAt).toLocaleString()}`
          : 'Mantén la app abierta y conectada hasta completar la primera descarga.'}</Text>
        {needsEmail ? <Text style={[styles.text, { color: colors.error }]}>Corrige el correo del cliente para que continúe la sincronización.</Text>
          : !!commercial.message && <Text style={[styles.text, { color: colors.error }]}>{commercial.message}</Text>}
        <Text style={[styles.text, { color: colors.text }]}>{pendingLabel} de sincronizar.</Text>
        {operations.map(op => <View key={op.id} style={[styles.row, { borderBottomColor: colors.border }]}>
          <Text style={[styles.text, { color: colors.text }]}>{operationLabel(op)}</Text>
          {!IS_NOVALED && canRepairClientEmail(op) ? <Pressable accessibilityRole="button" onPress={() => startCorrection(op)}>
            <Text style={[styles.link, { color: colors.primary }]}>Corregir correo</Text>
          </Pressable> : !!op.error && <Text style={[styles.text, { color: colors.error }]}>{op.error}</Text>}
          {op.code === 'OFFLINE_DOCUMENT_CONFLICT' && <Pressable accessibilityRole="button" onPress={() => reviewConflict(op.id)}>
            <Text style={[styles.link, { color: colors.primary }]}>Revisar conflicto</Text>
          </Pressable>}
        </View>)}
        {modules.filter(module => module.enabled && (module.pendingCount || module.syncing || module.error)).map(module => <View key={module.key} style={[styles.row, { borderBottomColor: colors.border }]}>
          <Text style={[styles.text, { color: colors.text }]}>{module.label} · {module.pendingCount} {module.pendingCount === 1 ? 'cambio pendiente' : 'cambios pendientes'}</Text>
          {!!module.error && <Text style={[styles.text, { color: colors.error }]}>{module.error}</Text>}
          {module.lastSyncAt !== null && <Text style={[styles.text, { color: colors.muted }]}>Última sincronización · {new Date(module.lastSyncAt).toLocaleString()}</Text>}
          <Pressable accessibilityRole="button" onPress={() => { close(); router.push(module.key === 'reception' ? '/recepcion' : '/mi-catalogo'); }}>
            <Text style={[styles.link, { color: colors.primary }]}>Abrir {module.label}</Text>
          </Pressable>
        </View>)}
      </>}
    </FormModal>
  </>;
}

const styles = StyleSheet.create({
  floating: {
    position: 'absolute', left: 14, zIndex: 100, width: 42, height: 42, borderRadius: 21,
    borderWidth: 1, alignItems: 'center', justifyContent: 'center', elevation: 3,
  },
  count: { position: 'absolute', right: -4, top: -5, borderRadius: 10, paddingHorizontal: 5 },
  countText: { fontSize: 10 },
  heading: { fontFamily: 'Poppins-SemiBold', fontSize: 17 },
  text: { fontFamily: 'Poppins' },
  link: { fontFamily: 'Poppins-SemiBold', paddingVertical: 10 },
  row: { paddingBottom: 10, gap: 4, borderBottomWidth: 1 },
});
