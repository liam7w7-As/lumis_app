import type { CatalogPricingRule } from '../../../api/src/contracts/supplierCatalog';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, usePathname } from 'expo-router';
import { useAuth } from '../context/AuthContext';
import { useBusiness, useMoney } from '../context/BusinessContext';
import { useTheme } from '../theme/ThemeContext';
import { requestOnline, ApiError } from '../lib/api';
import { API_URL, IS_NOVALED } from '../lib/backend';
import { prepareAssistantBusinessTask } from '../lib/assistantBusiness';
import { confirmAssistantWrite, shareAssistantPdf } from '../lib/assistantExecution';
import { createAssistantProductSheet } from '../lib/assistantProductSheetExecution';
import { useReceptionCatalog } from '../../../recepcion/src/context/ReceptionCatalogProvider';
import { useSupplierCatalog } from '../supplierCatalog/SupplierCatalogProvider';
import { AssistantConversation, type AssistantAttachment } from './AssistantConversation';
import { SupplierCatalogExport } from '../supplierCatalog/export/SupplierCatalogExport';
import { SupplierCatalogQuickImport } from '../supplierCatalog/ui/SupplierCatalogQuickImport';
import { createSupplierCatalogId } from '../supplierCatalog/ids';
import { PrimaryButton } from './PrimaryButton';
import { AssistantMascot } from './AssistantMascot';
import { loadAssistantHistory, saveAssistantAppearance, type AssistantAppearance } from '../lib/assistantHistory';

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
  const [businessEnabled, setBusinessEnabled] = useState(false);
  const [documentsEnabled, setDocumentsEnabled] = useState(false);
  const [sheetsEnabled, setSheetsEnabled] = useState(false);
  const [workflowsEnabled, setWorkflowsEnabled] = useState(false);
  const [inventoryEnabled, setInventoryEnabled] = useState(false);
  const [importsEnabled, setImportsEnabled] = useState(false);
  const [stateful,setStateful] = useState(false);
  const [historySync, setHistorySync] = useState(false);
  const [appearance, setAppearance] = useState<AssistantAppearance>('mascot');
  const [open, setOpen] = useState(false);
  const [savedCatalog, setSavedCatalog] = useState<string | null>(null);
  const [activity, setActivity] = useState('');
  const [taskAttachment, setTaskAttachment] = useState<AssistantAttachment | null>(null);
  const [compareTo, setCompareTo] = useState<string | null | undefined>();
  const { user } = useAuth();
  const { canManage, snapshot, refresh: refreshSupplier, pendingCount: supplierPending } = useSupplierCatalog();
  const { refresh: refreshReception, pendingCount: receptionPending } = useReceptionCatalog();
  const money = useMoney();
  const { business: company } = useBusiness();
  const [exportPdf, setExportPdf] = useState(false);
  const [pricing, setPricing] = useState<CatalogPricingRule | undefined>();
  const catalogForExport = snapshot.catalogs.find(catalog => catalog.id === savedCatalog);
  const verification = useRef<{ controller: AbortController; result: Promise<boolean> } | null>(null);
  const check = useCallback(() => {
    if (verification.current) return verification.current.result;
    const controller = new AbortController();
    const result = (async () => {
      let allowed: boolean;
      let businessTools = false;
      let documentTools = false;
      let productSheets = false;
      let workflows = false;
      let inventoryTools = false;
      let fileImports = false;
      let historyEnabled = false;
      try {
        const { data } = await requestOnline<{ enabled: boolean; businessTools?: boolean; historySync?: boolean; documentTools?: boolean; productSheets?: boolean; workflows?: boolean; inventoryTools?: boolean; fileImports?: boolean; stateful?: boolean }>(endpoint + '/access?capabilities=1', {
          token, timeoutMs: 6000, signal: controller.signal,
        });
        allowed = data?.enabled === true;
        businessTools = data?.businessTools === true;
        documentTools = data?.documentTools === true;
        productSheets = data?.productSheets === true;
        workflows = data?.workflows === true;
        inventoryTools = data?.inventoryTools === true;
        fileImports = data?.fileImports === true;
        historyEnabled = data?.historySync === true;
        setStateful(data?.stateful === true);
      } catch (error) {
        if (!(error instanceof ApiError) || ![401, 403, 404].includes(error.status)) return false;
        allowed = false;
      }
      if (controller.signal.aborted) return false;
      setEnabled(allowed);
      setBusinessEnabled(allowed && businessTools);
      setDocumentsEnabled(allowed && documentTools);
      setSheetsEnabled(allowed && productSheets);
      setWorkflowsEnabled(allowed && workflows && businessTools && documentTools && productSheets);
      setInventoryEnabled(allowed && inventoryTools && businessTools);
      setImportsEnabled(allowed && fileImports && user?.role === 'admin');
      setHistorySync(allowed && historyEnabled);
      if (!allowed) { setOpen(false); setTaskAttachment(null); setSavedCatalog(null); }
      return allowed;
    })().finally(() => {
      if (verification.current?.controller === controller) verification.current = null;
    });
    verification.current = { controller, result };
    return result;
  }, [token, user?.role]);
  useEffect(() => {
    let active = true;
    void loadAssistantHistory(historyScope).then(saved => {
      if (active) setAppearance(saved.appearance ?? 'mascot');
    }).catch(() => {});
    return () => { active = false; };
  }, [historyScope]);
  const authorize = useCallback(async () => {
    if (!await check()) throw new Error('Conéctate para verificar que tu acceso al asistente sigue activo.');
  }, [check]);
  useEffect(() => {
    const initial = setTimeout(() => { void check(); }, 0);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void check(); });
    const timer = setInterval(() => { if (AppState.currentState === 'active') void check(); }, 30000);
    return () => { clearTimeout(initial); verification.current?.controller.abort(); subscription.remove(); clearInterval(timer); };
  }, [check]);
  const revoke = () => { verification.current?.controller.abort(); setEnabled(false); setOpen(false); setTaskAttachment(null); setSavedCatalog(null); };
  if (!enabled) return null;
  const launcherSide = path === '/quotes' || path === '/pos'
    ? { left: insets.left + 16 }
    : { right: insets.right + 16 };
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel="Abrir Asistente Lumis"
      onPress={() => { void check().then(allowed => { if (allowed) setOpen(true); }); }}
      style={[styles.launcher, launcherSide, { bottom: insets.bottom + (path.startsWith('/recepcion') ? 256 : 16), backgroundColor: appearance === 'mascot' ? colors.surface : colors.primary }]}>
      {appearance === 'mascot' ? <AssistantMascot size={46} /> : <Ionicons name="chatbubble-ellipses-outline" size={23} color={colors.onPrimary} />}
    </Pressable>
    <AssistantConversation visible={open} token={token} historyScope={historyScope} accountName={user?.name} historySync={historySync}
      stateful={stateful} fileImports={importsEnabled} currency={company?.moneda ?? 'Bs.'} onImportExport={catalogId => { setSavedCatalog(catalogId); setExportPdf(true); }} onImportSaved={(source, catalogId) => {
        if (source === 'reception') void refreshReception().catch(() => {});
        if (source === 'supplier_catalog') { void refreshSupplier().catch(() => {}); setSavedCatalog(catalogId); }
      }}
      appearance={appearance} onAppearanceChange={async mode => {
        await saveAssistantAppearance(historyScope, mode);
        setAppearance(mode);
      }}
      onClose={() => setOpen(false)} onRevoke={revoke} onThreadChange={() => { setActivity(''); setSavedCatalog(null); setTaskAttachment(null); }}
      businessTools={businessEnabled ? {
        documentActions: documentsEnabled,
        productSheets: sheetsEnabled,
        workflows: workflowsEnabled,
        createSheet: sheetsEnabled ? (proposal, signal, photo) => createAssistantProductSheet(proposal, token, signal, photo) : undefined,
        inventoryTools: inventoryEnabled,
        prepare: (task, selected, page, signal, sheetPhoto) => {
          if (task.kind === 'edit_inventory' && task.inventory?.edits?.some(edit =>
            edit.source === 'reception' && receptionPending || edit.source === 'supplier_catalog' && supplierPending))
            return Promise.resolve({ message: 'Primero termina de sincronizar los cambios pendientes de ese módulo. Después podré revisar el producto actualizado.' });
          return prepareAssistantBusinessTask(task, {
          sheetPhoto,
          selected, page, admin: user?.role === 'admin', money, catalog: snapshot, createId: createSupplierCatalogId,
          read: target => requestOnline(target, { token, signal }),
          });
        },
        confirm: async (task, id, signal) => {
          const result = await confirmAssistantWrite(task, id, token, signal);
          if (task.kind === 'receive_lot' || task.kind === 'edit_supplier') void refreshReception().catch(() => {});
          if (task.kind === 'edit_inventory') {
            if (task.changes.some(change => change.source === 'reception')) void refreshReception().catch(() => {});
            if (task.changes.some(change => change.source === 'supplier_catalog')) void refreshSupplier().catch(() => {});
          }
          return result;
        },
        open: document => {
          setOpen(false);
          const id = String(document.id);
          if (document.preview && document.kind === 'quote') router.push({ pathname: '/quotes/[id]/preview', params: { id } });
          else if (document.preview && document.kind === 'sale') router.push({ pathname: '/pos/[id]/preview', params: { id } });
          else if (document.kind === 'quote') router.push({ pathname: '/quotes/[id]', params: { id } });
          else if (document.kind === 'delivery') router.push({ pathname: '/pos/[id]/delivery', params: { id, signature: 'asesor' } });
          else router.push({ pathname: '/pos/[id]', params: { id } });
        },
        share: shareAssistantPdf, money,
      } : undefined}
      onAction={(reply, attachment) => {
        if (reply.action !== 'catalog' || attachment.kind === 'photo' || user?.role !== 'admin' || !canManage) {
          setActivity('Tu cuenta o el estado de sincronización no permite guardar este catálogo.');
          return false;
        }
        setExportPdf(reply.exportPdf);
        setPricing(reply.pricing ?? undefined);
        setCompareTo(reply.task?.kind === 'compare_catalog' ? reply.task.query ?? null : undefined);
        setSavedCatalog(null);
        setActivity('');
        setTaskAttachment(attachment);
        return true;
      }}>
      {user?.role === 'admin' && taskAttachment && taskAttachment.kind !== 'photo' && <SupplierCatalogQuickImport assistant inline
        key={taskAttachment.asset.uri} mode={taskAttachment.kind === 'pdf' ? 'scan' : 'file'} attachment={taskAttachment.asset}
        pricing={pricing} exportPdf={exportPdf} compareTo={compareTo} beforeSave={authorize}
        onClose={() => setTaskAttachment(null)}
        onSaved={(_supplierId, catalogId) => {
          setTaskAttachment(null);
          setSavedCatalog(catalogId);
          setActivity('Catálogo guardado. Se sincronizará con tu empresa.');
        }} />}
      {!!activity && <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>{activity}</Text>}
      {!!savedCatalog && <View style={styles.group}>
        {exportPdf && catalogForExport && <SupplierCatalogExport visible automatic inline catalog={catalogForExport}
          items={snapshot.items} authorize={authorize} onClose={() => setExportPdf(false)} />}
        <PrimaryButton title="Abrir catálogo" onPress={() => {
          setOpen(false);
          if (path === '/mi-catalogo') router.setParams({ catalogId: savedCatalog });
          else router.push({ pathname: '/mi-catalogo', params: { catalogId: savedCatalog } });
        }} />
      </View>}
    </AssistantConversation>
  </>;
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, fontFamily: 'Poppins' },
  launcher: { position: 'absolute', width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center', elevation: 5, zIndex: 10 },
  group: { gap: 8 },
});
