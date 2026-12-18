import { assistantPhotoList, storeAssistantPhotos, storedAssistantPhotos, restoreAssistantPhotos, type AssistantPhotoGroup } from '../lib/assistantPhotos';
import { ASSISTANT_PHOTO_LIMIT, mergeAssistantProductFields, type AssistantProductDraft, type AssistantProductFields } from '../../../api/src/contracts/assistantState';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Image, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { pickCatalogPhotos } from '../../../recepcion/src/lib/catalogPhoto';
import { assistantFirstName, type AssistantChatReply, type AssistantTask } from '../../../api/src/contracts/assistantChat';
import { useTheme } from '../theme/ThemeContext';
import { ApiError, requestOnline, type Product } from '../lib/api';
import { rememberAssistantProduct, refreshAssistantRecords, offlineSnapshot, subscribeOffline } from '../offline/runtime';
import {
  ASSISTANT_CONTEXT_LIMIT, loadAssistantHistory, saveAssistantHistory, updateAssistantThread,
  setPendingAssistantWrite, setAssistantWorkflow, type AssistantHistory, type ConversationTurn, type PendingAssistantWrite,
  assistantConversationMemory, assistantBusinessMemory, syncAssistantHistory,
  type AssistantAppearance,
} from '../lib/assistantHistory';
import type { AssistantBusinessResult, AssistantDocument, AssistantReference, AssistantWrite } from '../lib/assistantBusiness';
import type { AssistantCompletion } from '../lib/assistantExecution';
import type { PreparedPdf } from '../lib/pdfFile';
import { createSupplierCatalogId } from '../supplierCatalog/ids';
import { AppModal } from './AppModal';
import { PrimaryButton } from './PrimaryButton';
import { AssistantMascot } from './AssistantMascot';
import { AssistantPdfPreview } from './AssistantPdfPreview';
import type { ProductSheetCandidate, ProductSheetProposal } from '../../../api/src/contracts/assistantProductSheet';
import type { SheetPhotoContext } from '../lib/assistantProductSheet';
import type { AssistantWorkflowArtifact } from '../../../api/src/contracts/assistantWorkflow';
import { createAssistantWorkflow, advanceAssistantWorkflow, resolveAssistantWorkflowStep, assistantWorkflowLabel } from '../lib/assistantWorkflow';
import { assistantInventoryLabels, type AssistantInventoryReference, type AssistantInventorySource } from '../../../api/src/contracts/assistantInventory';
import type { AssistantImportReview as ImportReview, AssistantImportDraft } from '../../../api/src/contracts/assistantImport';
import { AssistantImportReader, type AssistantImportLocalFile } from '../assistantImport/AssistantImportReader';
import { AssistantImportReview } from '../assistantImport/AssistantImportReview';
import { selectCatalogPdf } from '../supplierCatalog/scan/media';
import { useVoiceDictation } from '../../../recepcion/src/lib/useVoiceDictation';
import { feedback } from '../lib/feedback';
import { AssistantImportActivity } from '../assistantImport/AssistantImportActivity';
import { importFailureNotice, importProblem, type ImportActivity, type ImportNotice, type ImportReadingFailure, type ImportReadingProgress } from '../assistantImport/status';
import { VoiceActivity } from './VoiceActivity';
export type AssistantPhoto = AssistantPhotoGroup;
export type AssistantAttachment = { kind: 'photo'; photo: AssistantPhoto }
  | { kind: 'pdf' | 'excel'; asset: DocumentPicker.DocumentPickerAsset };
const attachmentLabel = (attachment: AssistantAttachment) => attachment.kind === 'photo' ? `${assistantPhotoList(attachment.photo).length} fotos adjuntas` : attachment.asset.name;
type ProductReview = { fields?: AssistantProductFields; state: 'review'; name: string | null; price: number | null; candidates: { id: number; name: string; price: number }[] };
type ProductResult = ProductReview | { state: 'saved'; product: Product };

export type AssistantBusinessTools = {
  inventoryTools?: boolean;
  documentActions?: boolean;
  productSheets?: boolean;
  workflows?: boolean;
  prepare(task: AssistantTask, selected: AssistantReference[], page: number, signal: AbortSignal, photo?: SheetPhotoContext): Promise<AssistantBusinessResult>;
  createSheet?(proposal: ProductSheetProposal, signal: AbortSignal, photo?: string): Promise<AssistantCompletion>;
  confirm(task: AssistantWrite, id: string, signal: AbortSignal): Promise<AssistantCompletion>;
  open(document: AssistantDocument): void;
  share(pdf: PreparedPdf): Promise<void>;
  money(value: number): string;
};
export function AssistantConversation({ visible, token, historyScope, accountName, onClose, onRevoke, onThreadChange, onAction, businessTools, historySync = false, fileImports = false, stateful = false, onImportSaved, onImportExport, currency = 'Bs.',
  appearance = 'mascot', onAppearanceChange, children }: {
  visible: boolean; token: string; historyScope: string; accountName?: string; onClose(): void; onRevoke(): void; onThreadChange(): void;
  onAction(action: AssistantChatReply, attachment: AssistantAttachment): boolean;
  businessTools?: AssistantBusinessTools;
  stateful?: boolean;
  historySync?: boolean;
  fileImports?: boolean;
  currency?: string;
  onImportSaved?(source: AssistantInventorySource, catalogId: string | null): void;
  onImportExport?(catalogId: string): void;
  appearance?: AssistantAppearance;
  onAppearanceChange?(appearance: AssistantAppearance): Promise<void>;
  children?: ReactNode;
}) {
  const { colors } = useTheme();
  const { online } = useSyncExternalStore(subscribeOffline, offlineSnapshot, offlineSnapshot);
  const insets = useSafeAreaInsets();
  const [history, setHistory] = useState<AssistantHistory | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [syncFailed, setSyncFailed] = useState(false);
  const [draft, setDraft] = useState('');
  const [reply, setReply] = useState<AssistantChatReply | null>(null);
  const [business, setBusiness] = useState<{ task: AssistantTask; result: AssistantBusinessResult; page: number } | null>(null);
  const [businessCompletion, setBusinessCompletion] = useState<AssistantCompletion | null>(null);
  const [previewPdf, setPreviewPdf] = useState<PreparedPdf | null>(null);
  const [selection, setSelection] = useState<AssistantReference[]>([]);
  const [inventorySelection, setInventorySelection] = useState<AssistantInventoryReference[]>([]);
  const [productReview, setProductReview] = useState<ProductReview | null>(null);
  const [productName, setProductName] = useState('');
  const [productPrice, setProductPrice] = useState('');
  const [existingProduct, setExistingProduct] = useState<number | null>(null);
  const [attachment, setAttachment] = useState<AssistantAttachment | null>(null);
  const [sentAttachment, setSentAttachment] = useState<{ turn: ConversationTurn; value: AssistantAttachment; used: boolean;
    sheetProduct?: Pick<ProductSheetCandidate, 'source' | 'id'> } | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [importReview, setImportReview] = useState<ImportReview | null>(null);
  const [importReading, setImportReading] = useState<{ file: AssistantImportLocalFile; run: string } | null>(null);
  const [importProgress, setImportProgress] = useState('');
  const [importActivity, setImportActivity] = useState<ImportActivity | null>(null);
  const [importMinimized, setImportMinimized] = useState(false);
  const [importStats, setImportStats] = useState<ImportReadingProgress | null>(null);
  const [importNotice, setImportNotice] = useState<(ImportNotice & { id: string | null }) | null>(null);
  const [importSaveUncertain, setImportSaveUncertain] = useState<string | null>(null);
  const latestHistory = useRef(history);
  useEffect(() => { latestHistory.current = history; }, [history]);
  const voice = useVoiceDictation({ active: visible && !showHistory && !busy && !importReading, scope: historyScope + ':' + (history?.activeId ?? 'new'), online,
    transcribe: async (base64, format, signal) => (await requestOnline<{ text: string }>('/api/voice/transcribe', {
      method: 'POST', token, signal, timeoutMs: 45000, body: { source: 'assistant', base64, format },
    })).data.text });
  const operation = useRef<AbortController | null>(null);
  const scroll = useRef<ScrollView>(null);
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'background' || !importReading) return;
      setImportReading(null); setImportActivity(null); setImportMinimized(false); setImportProgress('Lectura en pausa.');
      setImportNotice({ id: importReading.file.id, kind: 'info', title: 'La lectura está en pausa',
        message: 'Se pausó al cambiar de aplicación. El avance confirmado se conserva. Pulsa «Continuar lectura» para seguir.' });
    });
    return () => subscription.remove();
  }, [importReading]);
  useEffect(() => {
    if (!visible || history || loadFailed) return;
    let current = true;
    void loadAssistantHistory(historyScope).then(
      saved => { if (current) {
        setHistory(saved);
        const draft = saved.threads.find(t=>t.id===saved.activeId)?.memory?.productDraft;
        if (draft && draft.status !== 'saved') { setProductName(draft.fields.name ?? ''); setProductPrice(draft.fields.price==null?'':String(draft.fields.price)); }

        setSelection(saved.threads.find(thread => thread.id === saved.activeId)?.memory?.selectedProducts ?? []);
        setInventorySelection(saved.threads.find(thread => thread.id === saved.activeId)?.memory?.selectedInventory ?? []);
      } },
      () => { if (current) setLoadFailed(true); },
    );
    return () => { current = false; };
  }, [visible, history, historyScope, loadFailed]);
  useEffect(() => {
    if (!visible || !historySync || !history || busy || importReading || saveFailed) return;
    const controller = new AbortController();
    let syncing = false;
    const sync = async () => {
      if (syncing || operation.current || controller.signal.aborted) return;
      syncing = true;
      try {
        const saved = await syncAssistantHistory(historyScope, {
          list: async () => (await requestOnline<{ threads: import('../../../api/src/contracts/assistantHistory').AssistantRemoteThread[] }>(
            '/api/assistant/history', { token, signal: controller.signal, timeoutMs: 10000 })).data,
          save: async body => (await requestOnline<import('../../../api/src/contracts/assistantHistory').AssistantHistoryResponse>(
            '/api/assistant/history', { method: 'PUT', token, body, signal: controller.signal, timeoutMs: 10000 })).data,
        }, controller.signal);
        if (controller.signal.aborted) return;
        setHistory(previous => JSON.stringify(previous) === JSON.stringify(saved) ? previous : saved);
        setSelection(saved.threads.find(thread => thread.id === saved.activeId)?.memory?.selectedProducts ?? []);
        setInventorySelection(saved.threads.find(thread => thread.id === saved.activeId)?.memory?.selectedInventory ?? []);
        setSyncFailed(false);
      } catch (problem) {
        if (controller.signal.aborted) return;
        if (problem instanceof ApiError && (problem.status === 401 || problem.code === 'ASSISTANT_DISABLED')) onRevoke();
        else setSyncFailed(true);
      } finally { syncing = false; }
    };
    const initial = setTimeout(() => { void sync(); }, 750);
    const timer = setInterval(() => { void sync(); }, 30000);
    return () => { controller.abort(); clearTimeout(initial); clearInterval(timer); };
    // onRevoke belongs to the account-bound host; replacing its callback must not cancel every sync.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, historySync, history, historyScope, token, busy, importReading, saveFailed]);

  const activeThread = history?.threads.find(thread => thread.id === history.activeId);
  const productDraft = stateful ? activeThread?.memory?.productDraft : undefined;
  useEffect(() => {
    const stored = activeThread?.photos;
    if (!visible || !stored || sentAttachment?.value.kind === 'photo' && sentAttachment.value.photo.scanId === stored.scanId || attachment) return;
    let current = true;
    void restoreAssistantPhotos(stored).then(photo => {
      if (current) setSentAttachment({ turn:activeThread!.turns.find(t=>t.photos?.length) ?? {role:'user',text:'Fotos adjuntas'}, value:{kind:'photo',photo},used:!!stored.used });
    }, problem => { if (current) setError(problem instanceof Error ? problem.message : 'Vuelve a adjuntar las fotos.'); });
    return () => { current=false; };
  }, [visible,activeThread,attachment,sentAttachment]);
  const activeImportId = fileImports ? activeThread?.memory?.importId : undefined;
  const activeImport = importReview?.id === activeImportId ? importReview : null;
  useEffect(() => {
    if (!visible || !activeImportId) return;
    const controller = new AbortController();
    void requestOnline<ImportReview>('/api/assistant/imports/' + activeImportId, { token, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) { setImportReview(data); if (data.saved) setImportSaveUncertain(null); } })
      .catch(problem => {
        if (controller.signal.aborted) return;
        const notice = importFailureNotice(problem, 'checking');
        setImportNotice({ id: activeImportId, ...notice });
        feedback[notice.kind](notice.title, notice.message);
      });
    return () => controller.abort();
  }, [visible, activeImportId, token]);
  const pendingBusiness = activeThread?.pendingBusiness;
  const workflow = businessTools?.workflows ? activeThread?.workflow : undefined;
  const taskCard = pendingBusiness?.result ?? business?.result;
  const turns = activeThread?.turns ?? [];
  const persist = (next: AssistantHistory) => {
    latestHistory.current = next;
    setHistory(next);
    void saveAssistantHistory(historyScope, next).then(() => setSaveFailed(false), () => setSaveFailed(true));
  };
  const selectThread = (id: string | null) => {
    if (!history || operation.current) return;
    setShowHistory(false);
    if (id !== null && id === history.activeId) return;
    Keyboard.dismiss();
    setImportReading(null); setImportReview(null); setImportProgress('');
    setImportActivity(null); setImportStats(null); setImportNotice(null); setImportSaveUncertain(null); setImportMinimized(false);
    setDraft('');
    setReply(null);
    setBusiness(null);
    setBusinessCompletion(null);
    setPreviewPdf(null);
    setSelection(history.threads.find(thread => thread.id === id)?.memory?.selectedProducts ?? []);
    setInventorySelection(history.threads.find(thread => thread.id === id)?.memory?.selectedInventory ?? []);
    setProductReview(null);
    const draft = history.threads.find(t=>t.id===id)?.memory?.productDraft;
    setProductName(draft?.fields.name ?? ''); setProductPrice(draft?.fields.price==null?'':String(draft.fields.price));
    setAttachment(null);
    setSentAttachment(null);
    setShowPicker(false);
    setError('');
    onThreadChange();
    persist({ ...history, activeId: id });
  };

  const run = async (label: string, task: (signal: AbortSignal) => Promise<void>, onFailure?: (problem: unknown) => void) => {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(label);
    setError('');
    try { await task(controller.signal); }
    catch (problem) {
      if (controller.signal.aborted) return;
      if (problem instanceof ApiError && problem.status === 409 && activeImportId) {
        try { await reloadImport(activeImportId, controller.signal); } catch { /* Retain the original conflict message. */ }
      }
      if (problem instanceof ApiError && (problem.status === 401 || problem.code === 'ASSISTANT_DISABLED')) {
        setImportActivity(null); setImportReading(null); onRevoke();
      }
      else if (onFailure) onFailure(problem);
      else setError(problem instanceof Error ? problem.message : 'No se pudo completar la solicitud.');
      const current = latestHistory.current, thread = current?.threads.find(t=>t.id===current.activeId);
      if (current && thread && stateful) {
        const message = (problem instanceof Error ? problem.message : 'No se pudo completar la solicitud.').slice(0,350);
        const pending = thread.memory?.productDraft;
        const uncertain = pending?.status === 'saving' && (!(problem instanceof ApiError) || problem.status === 0 || problem.status >= 500 || ['TIMEOUT','NETWORK_ERROR'].includes(problem.code ?? ''));
        persist(updateAssistantThread(current,thread.id,thread.turns,{ lastExecution:{action:label,status:uncertain?'outcome_unknown':'failed',message,...(problem instanceof ApiError && problem.code ? {code:problem.code}: {})},
          ...(pending && pending.status !== 'saved' ? {productDraft:{...pending,status:uncertain?'outcome_unknown':'failed',message}} : {}) }));
      }
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted) setBusy('');
    }
  };

  const reloadImport = async (id: string, signal: AbortSignal, page = 1) => {
    const { data } = await requestOnline<ImportReview>('/api/assistant/imports/' + id + '?page=' + page, { token, signal, timeoutMs: 15000 });
    if (!signal.aborted) setImportReview(data);
    return data;
  };
  const showImportProblem = (problem: unknown, stage: 'preparing' | 'reading' | 'checking' | 'saving', stats = importStats ?? undefined, uncertain = false) => {
    const notice = importFailureNotice(problem, stage, stats, uncertain);
    setImportActivity(null); setImportMinimized(false); setError('');
    setImportNotice({ id: stage === 'preparing' ? null : activeImportId ?? null, ...notice });
    setImportProgress(stage === 'reading' ? 'Lectura interrumpida.' : '');
    feedback[notice.kind](notice.title, notice.message);
  };
  const pauseImport = (message = 'Pausaste la lectura. El avance confirmado se conserva. Puedes continuar cuando quieras.') => {
    setImportReading(null); setImportActivity(null); setImportMinimized(false); setImportProgress('Lectura en pausa.');
    setImportNotice({ id: activeImportId ?? null, kind: 'info', title: 'Lectura en pausa', message });
  };
  const refreshImportReview = () => {
    if (!activeImportId) return;
    setImportMinimized(false);
    setImportActivity({ id: activeImportId, fileName: activeImport?.sourceName ?? 'Archivo importado', stage: 'checking', message: 'Recuperando los resultados del servidor…' });
    void run('Actualizando revisión…', async signal => {
      const reviewed = await reloadImport(activeImportId, signal);
      if (signal.aborted) return;
      setImportActivity(null); setImportNotice(null);
      if (reviewed.saved) setImportSaveUncertain(null);
    }, problem => showImportProblem(problem, 'checking'));
  };
  const updateImportStatus = (progress: ImportReadingProgress) => {
    setImportStats(progress);
    const page = progress.unit === 'batches' ? 'bloque' : 'página';
    const message = progress.stage === 'opening' ? 'Abriendo el archivo para comenzar la lectura…'
      : progress.stage === 'uploading' ? `Recibiendo los productos de esta ${page === 'página' ? 'página' : 'parte'}…`
      : progress.stage === 'checking' || progress.stage === 'complete' ? 'La lectura terminó. Estamos preparando los resultados…'
      : progress.page ? `Leyendo ${page} ${progress.page}${progress.pageCount ? ' de ' + progress.pageCount : ''}…` : 'Preparando la siguiente parte…';
    setImportProgress(message);
    setImportActivity(current => current ? { ...current, stage: progress.stage === 'checking' || progress.stage === 'complete' ? 'checking' : 'reading', message, progress } : current);
  };
  const beginFileImport = (mode: 'catalog' | 'purchase', selectedAsset?: DocumentPicker.DocumentPickerAsset, selectedAssets?: DocumentPicker.DocumentPickerAsset[]) => {
    if (productDraft && ['saving','outcome_unknown'].includes(productDraft.status)) { setError('Primero verifica el registro del producto pendiente.'); return; }
    if (!fileImports || !history || busy || importReading) return;
    Keyboard.dismiss(); voice.cancel(); setShowPicker(false); setShowHistory(false);
    let createdDraft = false;
    void run('Abriendo archivo…', async signal => {
      let asset = selectedAsset;
      if (!asset) {
        const picked = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv', 'image/*', 'application/octet-stream'], copyToCacheDirectory: true, multiple: false });
        if (picked.canceled || signal.aborted) return;
        asset = picked.assets[0];
      }
      if (!asset || !/\.(pdf|xlsx|csv|jpe?g|png|webp|heic|heif)$/i.test(asset.name)) throw Error('Elige un PDF, Excel (.xlsx), CSV o imagen.');
      setImportStats(null); setImportNotice(null); setImportSaveUncertain(null); setImportMinimized(false);
      setImportActivity({ id: null, fileName: asset.name, stage: 'preparing', message: 'Preparando una copia del archivo para analizarlo…' });
      const id = createSupplierCatalogId();
      if (/\.pdf$/i.test(asset.name)) {
        const saved = await selectCatalogPdf(signal, asset);
        if (!saved) return;
        asset = { ...asset, uri: saved.uri };
      } else {
        const file = new File(asset.uri), max = /\.(xlsx|csv)$/i.test(asset.name) ? 5000000 : 20000000;
        if (file.size > max) throw Error('El archivo supera ' + max / 1000000 + ' MB. Elige una copia más pequeña.');
        const folder = new Directory(Paths.document, 'assistant-import-files'); folder.create({ idempotent: true, intermediates: true });
        const copy = new File(folder, id + '.' + asset.name.split('.').pop()!.toLowerCase());
        await file.copy(copy); asset = { ...asset, uri: copy.uri };
      }
      if (signal.aborted) return;
      const { data: created } = await requestOnline<AssistantImportDraft>('/api/assistant/imports', { method: 'POST', token, signal,
        body: { id, mode, sourceName: asset.name.slice(0, 255), currency } });
      createdDraft = true;
      if (signal.aborted) return;
      const current = latestHistory.current!;
      const currentThread = current.threads.find(item => item.id === current.activeId);
      const threadId = currentThread?.memory?.importId || currentThread?.pendingBusiness ? createSupplierCatalogId() : currentThread?.id ?? createSupplierCatalogId();
      const local: AssistantImportLocalFile = { id, asset, ...(selectedAssets ? { assets:selectedAssets } : {}) };
      let next = updateAssistantThread(current, threadId, [...(threadId === currentThread?.id ? currentThread.turns : []),
        { role: 'user', text: mode === 'catalog' ? 'Leer este archivo para Mi catálogo.' : 'Analizar esta compra y preparar sus productos.', attachmentLabel: asset.name.slice(0, 255) },
        { role: 'assistant', text: 'Voy a leer el archivo. Después revisaremos los productos y los datos que falten antes de guardarlos.' }], {
          importId: created.id, taskStatus: 'review', lastTask: undefined, lastResult: undefined, lastInventory: undefined, selectedProducts: [], selectedInventory: [] });
      next = setAssistantWorkflow(next, threadId);
      next = { ...next, threads: next.threads.map(thread => thread.id === threadId ? { ...thread, importLocal: local, importOperationId: createSupplierCatalogId() } : thread) };
      await saveAssistantHistory(historyScope, next);
      if (signal.aborted) return;
      latestHistory.current = next; setHistory(next); setAttachment(null); setSentAttachment(null); setReply(null); setBusiness(null); setDraft('');
      setSelection([]); setInventorySelection([]); onThreadChange();
      setImportActivity({ id, fileName: asset.name, stage: 'checking', message: 'Archivo preparado. Iniciando la lectura…' });
      const reviewed = await reloadImport(id, signal);
      if (!signal.aborted && !reviewed.complete) {
        setImportProgress('Preparando lectura…'); setImportActivity({ id, fileName: asset.name, stage: 'reading', message: 'Abriendo el archivo para comenzar…' });
        setImportReading({ file: local, run: createSupplierCatalogId() });
      }
    }, problem => showImportProblem(problem, createdDraft ? 'checking' : 'preparing'));
  };
  const finishImportReading = (failure?: ImportReadingFailure | string, notes: string[] = []) => {
    setImportReading(null);
    if (!activeImportId) return;
    if (failure) {
      showImportProblem(typeof failure === 'string' ? failure : failure.cause, 'reading', typeof failure === 'string' ? importStats ?? undefined : failure.progress);
      // Updating the counts must never erase the original reason for interruption.
      void run('Recuperando el avance confirmado…', signal => reloadImport(activeImportId, signal).then(() => {}), () => {});
      return;
    }
    setImportActivity(current => current ? { ...current, stage: 'checking', message: 'Lectura terminada. Preparando los resultados…' } : current);
    void run('Revisando lo leído…', async signal => {
      const reviewed = await reloadImport(activeImportId, signal);
      if (signal.aborted) return;
      if (!reviewed.complete && !reviewed.saved) throw Error('No se pudo confirmar que la lectura terminó.');
      setImportActivity(null); setImportMinimized(false);
      setImportProgress(reviewed.total ? `Lectura completada · ${reviewed.total} productos para revisar.` : 'Lectura terminada sin productos identificados.');
      setImportNotice(notes.length ? { id: reviewed.id, kind: 'info', title: 'Observaciones de la lectura', message: notes.slice(0, 3).join(' · ') } : null);
      const current = latestHistory.current;
      if (!current?.activeId) return;
      const thread = current.threads.find(item => item.id === current.activeId)!;
      const message = !reviewed.total ? 'La lectura terminó, pero no identificamos productos. Puedes elegir otro archivo o una copia más legible.'
        : `Lectura terminada: ${reviewed.total} productos y ${reviewed.photos} fotos. ` + (!reviewed.settings.destination
          ? '¿Los registramos en Artículos, Mi catálogo o Recepción?' : !reviewed.settings.supplierName && reviewed.settings.destination !== 'articles'
            ? '¿Cuál es el proveedor?' : 'Revisa los datos. Puedes pedirme ajustes de precios, corregir filas o resolver repetidos aquí mismo.');
      persist(updateAssistantThread(current, thread.id, [...thread.turns, { role: 'assistant', text:
        message }]));
      if (reviewed.total) feedback.info('Lectura completada', `Encontramos ${reviewed.total} ${reviewed.total === 1 ? 'producto' : 'productos'} y ${reviewed.photos} fotos. ${notes.length ? 'Hay observaciones para revisar. ' : ''}Todavía no se guardaron en tus listados: revisa los datos en el chat y confirma cuando estén listos.`, [{ text: 'Revisar productos' }]);
      else feedback.warning('Lectura terminada sin productos', 'No identificamos productos en este archivo. Revisa que sus páginas sean legibles o elige otro archivo. No se registró ningún producto.', [{ text: 'Volver al chat' }]);
    }, problem => showImportProblem(problem, 'checking'));
  };
  const confirmImport = () => {
    if (!activeImport || (!activeImport.ready && importSaveUncertain !== activeImport.id) || !history || !activeThread || busy || importReading) return;
    const id = activeImport.id, operationId = activeThread.importOperationId ?? createSupplierCatalogId();
    let accepted = false, attempted = false;
    setImportMinimized(false); setImportNotice(null);
    setImportActivity({ id, fileName: activeImport.sourceName, stage: 'saving', message: importSaveUncertain === id ? 'Verificando el resultado del mismo envío…' : 'Confirmando los productos y sus datos…' });
    void run('Guardando productos…', async signal => {
      const queued = { ...history, threads: history.threads.map(thread => thread.id === activeThread.id ? { ...thread, importOperationId: operationId } : thread) };
      await saveAssistantHistory(historyScope, queued);
      latestHistory.current = queued; setHistory(queued);
      attempted = true;
      await requestOnline('/api/assistant/imports/' + id + '/confirm', { method: 'POST', token, signal, timeoutMs: 60000,
        body: { revision: activeImport.revision, operationId } });
      accepted = true;
      if (signal.aborted) return;
      const reviewed = await reloadImport(id, signal);
      const saved = reviewed.saved;
      if (signal.aborted) return;
      if (!saved) throw Error('El servidor aún no confirmó el resultado del guardado.');
      setImportActivity(null); setImportMinimized(false); setImportSaveUncertain(null); setImportNotice(null); setImportProgress('');
      const current = latestHistory.current!, thread = current.threads.find(item => item.id === activeThread.id)!;
      persist(updateAssistantThread(current, thread.id, [...thread.turns, { role: 'assistant', text:
        `Guardado confirmado: ${saved.created} productos nuevos, ${saved.updated} actualizados y ${saved.kept} conservados${saved.lots ? ', con ' + saved.lots + ' lotes recibidos' : ''}.` }], { taskStatus: 'completed' }));
      if (reviewed.settings.destination) onImportSaved?.(reviewed.settings.destination, saved.catalogId);
      void refreshAssistantRecords(token).catch(() => {});
      feedback.success('Productos guardados', `${saved.created} nuevos, ${saved.updated} actualizados y ${saved.kept} conservados${saved.lots ? ', con ' + saved.lots + ' lotes recibidos' : ''}. El servidor confirmó el registro.`);
    }, problem => {
      const { status, code } = importProblem(problem);
      const uncertain = attempted && (accepted || status === 0 || status === undefined || (status ?? 0) >= 500 || code === 'TIMEOUT' || code === 'NETWORK_ERROR');
      setImportSaveUncertain(uncertain ? id : null);
      showImportProblem(problem, 'saving', undefined, uncertain);
    });
  };

  const pick = (source: 'camera' | 'library' | 'document') => {
    Keyboard.dismiss();
    setShowPicker(false);
    void run('Abriendo selector…', async signal => {
      if (source === 'document') {
        const result = await DocumentPicker.getDocumentAsync({
          type: ['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv', 'application/octet-stream'],
          copyToCacheDirectory: true, multiple: false,
        });
        if (result.canceled || signal.aborted) return;
        const asset = result.assets[0];
        if (/\.pdf$/i.test(asset?.name ?? '')) setAttachment({ kind: 'pdf', asset });
        else if (/\.(xlsx|csv)$/i.test(asset?.name ?? '')) setAttachment({ kind: 'excel', asset });
        else throw new Error('Selecciona un PDF, Excel (.xlsx) o CSV.');
      } else {
        const current = attachment?.kind === 'photo' ? assistantPhotoList(attachment.photo)
          : stateful && productDraft && productDraft.status !== 'saved' && sentAttachment?.value.kind === 'photo' && !sentAttachment.used ? assistantPhotoList(sentAttachment.value.photo) : [];
        if (current.length >= ASSISTANT_PHOTO_LIMIT) throw Error('Puedes adjuntar hasta seis fotos por envío. Quita una para añadir otra.');
        const photos = await pickCatalogPhotos(source, stateful ? ASSISTANT_PHOTO_LIMIT-current.length : 1);
        if (photos.length && !signal.aborted) {
          const added = await storeAssistantPhotos(photos);
          const combined = [...current,...assistantPhotoList(added)];
          setAttachment({ kind:'photo',photo:{scanId:createSupplierCatalogId(),base64:combined[0].base64,photos:combined} });
        }
      }
    });
  };

  const contextAttachment = attachment ?? (sentAttachment?.used ? null : sentAttachment?.value);
  const productUncertain = productDraft?.status === 'saving' || productDraft?.status === 'outcome_unknown';
  const canSend = !!history && !pendingBusiness && !productUncertain && !importReading && importSaveUncertain !== activeImportId && !voice.preparing && !voice.processing && !voice.listening && (!!draft.trim() || !!attachment);
  const firstName = assistantFirstName(accountName);
  const showProductReview = (data: ProductReview) => {
    setProductReview(data);
    const match = data.candidates[0];
    setExistingProduct(match?.id ?? null);
    setProductName(data.name ?? '');
    setProductPrice(data.price === null ? '' : String(data.price));
  };
  const prepareWorkflowStep = async (saved: AssistantHistory, id: string, signal: AbortSignal) => {
    const thread = saved.threads.find(item => item.id === id);
    const flow = thread?.workflow;
    if (!thread || !flow?.steps.length || !businessTools?.workflows) return;
    const task = flow.completed ? resolveAssistantWorkflowStep(flow.steps[0], flow.artifacts) : thread.memory?.lastTask;
    if (!task) throw Error('Para retomar el registro, vuelve a adjuntar la foto y pide los pasos pendientes.');
    setBusy('Preparando paso ' + (flow.completed + 1) + ' de ' + flow.total + '…');
    const prepared = await businessTools.prepare(task, [], 1, signal,
      contextAttachment?.kind === 'photo' ? {} : sentAttachment?.value.kind === 'photo' ? sentAttachment.sheetProduct : undefined);
    if (signal.aborted) return;
    setBusiness({ task, result: prepared, page: 1 });
    persist(updateAssistantThread(saved, id, thread.turns, { lastTask: task, taskStatus: 'review' }));
  };
  const completeWorkflowStep = async (saved: AssistantHistory, id: string, signal: AbortSignal, artifact?: AssistantWorkflowArtifact) => {
    const flow = saved.threads.find(item => item.id === id)?.workflow;
    if (!flow || !businessTools?.workflows) return;
    const next = setAssistantWorkflow(saved, id, advanceAssistantWorkflow(flow, artifact));
    // Save the confirmed outcome before reading the next step. A failed read must
    // never put the previous write back into the confirmation queue.
    setHistory(next);
    try { await saveAssistantHistory(historyScope, next); }
    catch (problem) { setSaveFailed(true); throw problem; }
    setSaveFailed(false);
    await prepareWorkflowStep(next, id, signal);
  };
  const finishProduct = async (thread: AssistantHistory, id: string, messages: ConversationTurn[], message: string, product: { id: number; name: string }, signal: AbortSignal) => {
    const completed = updateAssistantThread(thread, id, [...messages, { role: 'assistant', text: message }], {
      ...(stateful ? { lastExecution:{action:'create_product',status:'saved' as const,message},productDraft:{...(thread.threads.find(t=>t.id===id)?.memory?.productDraft ?? {id:createSupplierCatalogId(),fields:{},receiptRead:false}),status:'saved' as const,productId:product.id,message} } : {}),
      lastTask: { kind: 'product_sheet', reference: product.id, query: product.name, sheet: { source: 'products' } }, taskStatus: 'completed',
    });
    const done = {...completed,threads:completed.threads.map(t=>t.id===id && t.photos ? {...t,photos:{...t.photos,used:true}}:t)};
    persist(done);
    setProductReview(null);
    setReply(null);
    setSentAttachment(current => current ? { ...current, used: true, sheetProduct: { source: 'products', id: String(product.id) } } : null);
    await completeWorkflowStep(done, id, signal, { kind: 'product', id: product.id });
  };
  const prepareProduct = async (photo: AssistantPhoto | undefined, signal: AbortSignal, thread: AssistantHistory, id: string, messages: ConversationTurn[], fields?: AssistantProductFields, photoIndex?: number) => {
    const previous = thread.threads.find(t=>t.id===id)?.memory?.productDraft;
    let pending: AssistantProductDraft = previous && previous.status !== 'saved' ? {...previous,fields:mergeAssistantProductFields(previous.fields,fields)}
      : {id:createSupplierCatalogId(),fields:fields ?? {},receiptRead:false,status:'collecting'};
    if (photoIndex) pending = {...pending,photoIndex};
    if (photo && pending.scanId !== photo.scanId) pending = {...pending,id:createSupplierCatalogId(),scanId:photo.scanId,receiptRead:false};
    if (pending.status === 'saving' || pending.status === 'outcome_unknown') {
      setProductReview({state:'review',name:pending.fields.name ?? null,price:pending.fields.price ?? null,candidates:[],fields:pending.fields});
      setProductName(pending.fields.name ?? ''); setProductPrice(pending.fields.price==null?'':String(pending.fields.price));
      setError('El resultado del registro está pendiente de verificar. Pulsa Verificar registro para revisar el mismo envío.'); return;
    }
    if (stateful) persist(updateAssistantThread(thread,id,messages,{productDraft:pending}));
    if (photo && !pending.receiptRead) {
      setBusy('Leyendo fotos del producto…');
      await requestOnline('/api/assistant/product-sheet', { method:'POST',token,signal,timeoutMs:75000,
        body:{scanId:photo.scanId,base64:photo.base64,...(stateful ? {additionalPhotos:assistantPhotoList(photo).slice(1).map(p=>p.base64)} : {})} });
      pending = {...pending,receiptRead:true};
      if (stateful) persist(updateAssistantThread(latestHistory.current!,id,messages,{productDraft:pending}));
    }
    if (signal.aborted) return;
    const {data} = await requestOnline<ProductResult>('/api/assistant/products', {method:'POST',token,signal,
      body:{...(pending.receiptRead && pending.scanId ? {scanId:pending.scanId}:!stateful && photo?{scanId:photo.scanId}:{}),...(stateful?{operationId:pending.id,...pending.fields}:{}),preview:true} });
    if (signal.aborted) return;
    if (data.state === 'review') {
      showProductReview(data);
      pending = {...pending,fields:data.fields ?? mergeAssistantProductFields(pending.fields,{name:data.name,price:data.price}),status:'review'};
      if (stateful) persist(updateAssistantThread(latestHistory.current!,id,messages,{productDraft:pending,lastExecution:{action:'create_product',status:pending.fields.name && pending.fields.price!=null?'ready':'needs_input',message:pending.fields.name && pending.fields.price!=null?'Producto listo para revisar y confirmar.':'Falta el nombre o el precio de venta. Puedes escribirlos aquí.'}}));
    } else {
      await finishProduct(latestHistory.current ?? thread,id,messages,'Producto registrado: '+data.product.name,data.product,signal);
      void rememberAssistantProduct(token,data.product).catch(()=>{});
    }
  };
  const confirmProduct = () => {
    if (!history || !activeThread || (!productReview && !productDraft) || (!stateful && contextAttachment?.kind !== 'photo')) return;
    const matched = productReview?.candidates.find(candidate => candidate.id === existingProduct);
    if (matched) {
      void run('Preparando producto…', signal => finishProduct(history, activeThread.id, turns, 'Ya está en Productos: ' + matched.name + '.', matched, signal));
      return;
    }
    const amount = productPrice.trim().replace(',', '.');
    if (!productName.trim() || !/^\d{1,10}(?:\.\d{1,2})?$/.test(amount)) {
      setError('Completa el nombre y el precio de venta.');
      return;
    }
    Keyboard.dismiss();
    void run('Registrando producto…', async signal => {
      const uncertain = productDraft?.status === 'outcome_unknown' || productDraft?.status === 'saving';
      const frozen = productDraft ? uncertain ? productDraft : { ...productDraft,fields:{...productDraft.fields,name:productName.trim(),price:Number(amount)},createSeparate:!!productReview?.candidates.length && existingProduct === null,status:'saving' as const } : undefined;
      const queued = stateful && frozen ? updateAssistantThread(history,activeThread.id,turns,{productDraft:frozen}) : history;
      await saveAssistantHistory(historyScope,queued); latestHistory.current=queued; setHistory(queued);
      const { data } = await requestOnline<ProductResult>('/api/assistant/products', {
        method: 'POST', token, signal,
        body: { ...(stateful ? frozen?.receiptRead && frozen.scanId ? {scanId:frozen.scanId}:{} : contextAttachment?.kind === 'photo'?{scanId:contextAttachment.photo.scanId}:{}),
          ...(stateful && frozen ? {operationId:frozen.id,...frozen.fields}:{name:productName.trim(),price:Number(amount)}),
          ...(stateful && contextAttachment?.kind === 'photo' ? {photoBase64:assistantPhotoList(contextAttachment.photo)[(frozen?.photoIndex ?? 1)-1]?.base64}:{}),
          createSeparate: stateful ? !!frozen?.createSeparate : !!productReview?.candidates.length && existingProduct === null },
      });
      if (signal.aborted) return;
      if (data.state === 'review') showProductReview(data);
      else {
        await finishProduct(latestHistory.current ?? history, activeThread.id, turns, 'Producto registrado: ' + data.product.name, data.product, signal);
        void rememberAssistantProduct(token, data.product).catch(() => {});
      }
    });
  };
  const confirmBusiness = () => {
    if (!businessTools || !history || !activeThread || !taskCard?.write || operation.current) return;
    const write = taskCard.write;
    const accepted: PendingAssistantWrite = pendingBusiness ?? {
      id: write.kind === 'receive_lot' || write.kind === 'edit_supplier' ? write.operation.id : createSupplierCatalogId(),
      result: { ...taskCard, write },
    };
    Keyboard.dismiss();
    void run('Confirmando…', async signal => {
      const queued = setPendingAssistantWrite(history, activeThread.id, accepted);
      await saveAssistantHistory(historyScope, queued);
      if (signal.aborted) return;
      setHistory(queued);
      let result: AssistantCompletion;
      try {
        result = await businessTools.confirm(write, accepted.id, signal);
      } catch (problem) {
        if (!signal.aborted && problem instanceof ApiError && [400, 403, 404, 409, 422].includes(problem.status) &&
          !(pendingBusiness && problem.status === 403) &&
          !['OFFLINE_OUTCOME_UNKNOWN', 'OFFLINE_OPERATION_PENDING', 'OFFLINE_DOCUMENT_BUSY'].includes(problem.code ?? '')) {
          persist(setPendingAssistantWrite(queued, activeThread.id));
          setBusiness(null);
        }
        throw problem;
      }
      if (signal.aborted) return;
      const document = result.documents?.[0];
      const completed = updateAssistantThread(setPendingAssistantWrite(queued, activeThread.id), activeThread.id,
        [...turns, { role: 'assistant', text: result.message }], {
          taskStatus: 'completed', lastResult: undefined, lastInventory: undefined,
          ...(stateful ? {lastExecution:{action:write.kind,status:'saved' as const,message:result.message.slice(0,350)}}:{}),
          selectedInventory: write.kind === 'edit_inventory' ? [] : inventorySelection,
          selectedProducts: write.kind === 'change_prices' ? [] : selection,
          ...(activeThread.memory?.lastTask && document ? {
            lastTask: ['draft_quote', 'draft_sale', 'edit_quote', 'edit_sale', 'convert_quote'].includes(activeThread.memory.lastTask.kind)
              ? { kind: document.kind === 'quote' ? 'edit_quote' : 'edit_sale', reference: document.id }
              : { ...activeThread.memory.lastTask, reference: document.id },
          } : {}),
        });
      persist(completed);
      setBusinessCompletion(result);
      setBusiness(null);
      if (write.kind === 'change_prices') setSelection([]);
      if (write.kind === 'edit_inventory') {
        setInventorySelection([]);
        if (write.changes.some(change => change.patch.useAttachedCover)) setSentAttachment(current => current ? { ...current, used: true } : current);
      }
      await completeWorkflowStep(completed, activeThread.id, signal, document
        ? { kind: document.kind === 'quote' ? 'quote' : 'sale', id: document.id } : undefined);
    });
  };
  const goToBusinessPage = (page: number) => {
    if (!businessTools || !business || page < 1 || pendingBusiness) return;
    void run('Consultando…', async signal => {
      const result = await businessTools.prepare(business.task, selection, page, signal);
      if (!signal.aborted) {
        setBusiness({ ...business, result, page });
        if (history && activeThread) persist(updateAssistantThread(history, activeThread.id, turns, assistantBusinessMemory(business.task, result)));
      }
    });
  };
  const generateSheet = () => {
    const sheet = taskCard?.sheet;
    if (!history || !activeThread || !sheet || !businessTools?.createSheet) return;
    const candidate = contextAttachment?.kind === 'photo' ? contextAttachment : sentAttachment?.value.kind === 'photo' &&
      sentAttachment.sheetProduct?.source === sheet.product.source && sentAttachment.sheetProduct.id === sheet.product.id ? sentAttachment.value : null;
    const photo = sheet.photo === 'attached' && candidate ? assistantPhotoList(candidate.photo)[(activeThread.memory?.selectedPhotoIndex ?? 1)-1]?.base64 : undefined;
    Keyboard.dismiss();
    void run('Generando ficha comercial…', async signal => {
      const result = await businessTools.createSheet!(sheet, signal, photo);
      if (signal.aborted) return;
      const completed = updateAssistantThread(history, activeThread.id, [...turns, { role: 'assistant', text: result.message }], {
        taskStatus: 'completed', lastTask: { kind: 'product_sheet', query: sheet.product.name,
          ...(sheet.product.source === 'products' ? { reference: Number(sheet.product.id) } : {}), sheet: {
            source: sheet.product.source, ...(sheet.product.source === 'reception' ? { receptionId: sheet.product.id } : {}),
            photo: sheet.photo, includePrice: sheet.includePrice, price: sheet.price, note: sheet.note,
          } },
      });
      persist(completed);
      if (sheet.photo === 'attached') setSentAttachment(current => current ? { ...current, used: true,
        sheetProduct: { source: sheet.product.source, id: sheet.product.id } } : current);
      setBusinessCompletion(result); setBusiness(null);
      await completeWorkflowStep(completed, activeThread.id, signal,
        sheet.product.source === 'products' ? { kind: 'product', id: Number(sheet.product.id) } : undefined);
    });
  };
  const send = () => {
    const text = draft.trim();
    if (!history || !canSend || operation.current) return;
    Keyboard.dismiss();
    void run('Pensando…', async signal => {
      const turn: ConversationTurn = {
        role: 'user', text: text || (attachment?.kind === 'photo' ? 'Te envío esta foto.' : 'Te envío este archivo.'),
        ...(attachment ? { attachmentLabel: attachmentLabel(attachment),...(attachment.kind === 'photo' ? {photos:assistantPhotoList(attachment.photo).map(({id,uri})=>({id,uri}))}: {}) } : {}),
      };
      const messages = [...turns, turn];
      setReply(null);
      setBusinessCompletion(null);
      if (business && !business.result.write && !business.result.sheet) setBusiness(null);
      const result = await requestOnline<AssistantChatReply>('/api/assistant/chat', {
        method: 'POST', token, signal, timeoutMs: businessTools?.documentActions || businessTools?.inventoryTools ? 68000 : contextAttachment?.kind === 'photo' ? 42000 : 26000,
        body: {
          turns: messages.slice(-ASSISTANT_CONTEXT_LIMIT).map(message => ({
            role: message.role, text: (message.text + (message.context ? '\n' + message.context : '')).slice(0, 1000),
          })),
          attachment: contextAttachment?.kind ?? null,
          ...(stateful ? {stateful:true}:{}),
          ...((historySync || stateful) ? { memory: assistantConversationMemory(activeThread, messages) } : {}),
          ...(businessTools ? { businessTools: true, selectedProducts: selection.map(row => ({ ...row, name: row.name.slice(0, 150) })) } : {}),
          ...(businessTools?.inventoryTools ? { inventoryTools: true, selectedInventory: inventorySelection,
            inventoryPhotoAvailable: contextAttachment?.kind === 'photo' || sentAttachment?.value.kind === 'photo' } : {}),
          ...(fileImports ? { fileImports: true, ...(activeImportId ? { importId: activeImportId } : {}) } : {}),
          ...(businessTools?.documentActions ? { documentTools: true } : {}),
          ...(businessTools?.productSheets ? { productSheets: true,
            ...(attachment?.kind !== 'photo' && sentAttachment?.sheetProduct ? { availableSheetPhoto: sentAttachment.sheetProduct } : {}),
          } : {}),
          ...(businessTools?.workflows ? { workflows: true, ...(workflow && workflow.completed < workflow.total ? { workflowContext: workflow } : {}) } : {}),
          ...(contextAttachment?.kind === 'photo' ? stateful ? {photos:assistantPhotoList(contextAttachment.photo).map(p=>p.base64)} : {photoBase64:contextAttachment.photo.base64} : {}),
        },
      });
      if (signal.aborted) return;
      const id = activeThread?.id ?? createSupplierCatalogId();
      const transcript = [...messages, { role: 'assistant' as const, text: result.data.text }];
      let nextHistory = updateAssistantThread(history, id, transcript, result.data.cancelTask
        ? { lastTask: undefined, lastResult: undefined, lastInventory: undefined, taskStatus: 'cancelled',productDraft:undefined,lastExecution:undefined, selectedProducts: [], selectedInventory: [] }
        : result.data.task ? { lastTask: result.data.task, lastResult: undefined, lastInventory: undefined, taskStatus: 'review', selectedProducts: selection } : undefined);
      if (result.data.cancelTask || result.data.task || result.data.action !== 'none') {
        setBusiness(null); setProductReview(null);
        nextHistory = setAssistantWorkflow(nextHistory, id, businessTools?.workflows && !result.data.cancelTask ? createAssistantWorkflow(result.data.nextSteps) : undefined);
        if (result.data.action !== 'none') {
          setSelection([]);
          setInventorySelection([]);
          nextHistory = updateAssistantThread(nextHistory, id, transcript, { lastTask: undefined, lastResult: undefined, lastInventory: undefined, selectedProducts: [], selectedInventory: [], taskStatus: 'review' });
        }
      }
      if (result.data.photoIndex) nextHistory = updateAssistantThread(nextHistory,id,transcript,{selectedPhotoIndex:result.data.photoIndex});
      if (attachment?.kind === 'photo') nextHistory = {...nextHistory,threads:nextHistory.threads.map(t=>t.id===id?{...t,photos:storedAssistantPhotos(attachment.photo)}:t)};
      persist(nextHistory);
      setReply(result.data);
      if (result.data.cancelTask) { setBusiness(null); setSelection([]); setInventorySelection([]); }
      if (attachment) { setSentAttachment({ turn, value: attachment, used: false }); setAttachment(null); }
      setDraft('');
      if (result.data.fileImport && activeImport && !activeImport.saved) {
        setBusy('Actualizando la revisión…');
        try {
          await requestOnline('/api/assistant/imports/' + activeImport.id, { method: 'PATCH', token, signal,
            body: { revision: activeImport.revision, intent: result.data.fileImport } });
          await reloadImport(activeImport.id, signal, activeImport.page);
          if (!signal.aborted) { setImportNotice(null); setImportProgress(''); }
        } catch (problem) {
          if (signal.aborted) return;
          if (problem instanceof ApiError && (problem.status === 401 || problem.code === 'ASSISTANT_DISABLED')) throw problem;
          showImportProblem(problem, 'checking');
        }
        return;
      }
      if (result.data.exportPdf && activeImport?.saved?.catalogId) onImportExport?.(activeImport.saved.catalogId);
      if (result.data.action === 'product' && (stateful || contextAttachment?.kind === 'photo')) {
        setBusiness(null);
        await prepareProduct(contextAttachment?.kind === 'photo' ? contextAttachment.photo : undefined, signal, nextHistory, id, transcript, result.data.product, result.data.photoIndex);
      }
      if (result.data.action === 'catalog' && fileImports && contextAttachment?.kind === 'photo') {
        const assets = assistantPhotoList(contextAttachment.photo).map((p,i)=>({uri:p.uri,name:'Foto-'+(i+1)+'.jpg',mimeType:'image/jpeg',lastModified:Date.now()}));
        const words = text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
        const mode = /\bmi catalogo\b/.test(words) && !/\b(?:articulos|recepcion)\b/.test(words) ? 'catalog' : 'purchase';
        setTimeout(()=>beginFileImport(mode,assets[0],assets),0); return;
      }
      if (result.data.action === 'catalog' && fileImports && contextAttachment && contextAttachment.kind !== 'photo') {
        setTimeout(() => beginFileImport('catalog', contextAttachment.asset), 0);
        return;
      }
      if (result.data.action === 'catalog' && !fileImports && contextAttachment && contextAttachment.kind !== 'photo' && onAction(result.data, contextAttachment)) {
        setBusiness(null);
        setReply(null);
        setSentAttachment(current => current ? { ...current, used: true } : null);
      }
      if (businessTools && result.data.action === 'none' && result.data.task) {
        const task = result.data.task;
        setBusy('Consultando…');
        const selectedPhoto = contextAttachment?.kind === 'photo' ? assistantPhotoList(contextAttachment.photo)[(result.data.photoIndex ?? 1)-1] : undefined;
        const inventoryPhoto = task.kind === 'edit_inventory'
          ? contextAttachment?.kind === 'photo' ? selectedPhoto?.base64 : sentAttachment?.value.kind === 'photo' ? sentAttachment.value.photo.base64 : undefined
          : undefined;
        const prepared = await businessTools.prepare(task, selection, 1, signal,
          inventoryPhoto ? { base64: inventoryPhoto } : contextAttachment?.kind === 'photo' ? {base64:selectedPhoto?.base64} : sentAttachment?.value.kind === 'photo' ? sentAttachment.sheetProduct : undefined);
        if (signal.aborted) return;
        setBusiness({ task, result: prepared, page: 1 });
        const context = [prepared.message, ...(prepared.products?.slice(0, 6).map(row => `#${row.id} ${row.name}`) ?? []),
          ...(businessTools.documentActions ? prepared.lines?.slice(0, 6) ?? [] : [])].join(' · ').slice(0, 350);
        persist(updateAssistantThread(nextHistory, id, [...messages, { role: 'assistant', text: result.data.text, context }], {...assistantBusinessMemory(task,prepared),...(stateful ? {lastExecution:{action:task.kind,status:prepared.write || prepared.sheet?'ready' as const:'needs_input' as const,message:prepared.message.slice(0,350)}}:{})}));
      }
    });
  };

  const ready = !attachment && !!contextAttachment && (reply?.action === 'product' ? contextAttachment.kind === 'photo'
    : reply?.action === 'catalog' && contextAttachment.kind !== 'photo');
  const cancelWorkflow = () => {
    if (!history || !activeThread || pendingBusiness || operation.current) return;
    persist(setAssistantWorkflow(updateAssistantThread(history, activeThread.id,
      [...turns, { role: 'assistant', text: 'Pasos pendientes cancelados. Lo que ya confirmaste se conserva.' }], { taskStatus: 'cancelled' }), activeThread.id));
    setBusiness(null); setProductReview(null); setReply(null); setError('');
  };

  const closeConversation = () => {
    if (importReading) pauseImport('Se pausó al cerrar el chat. El avance confirmado se conserva. Puedes continuar al volver.');
    setImportActivity(null); voice.cancel(); onClose();
  };
  const startCatalogImport = () => beginFileImport('catalog');
  const startPurchaseImport = () => beginFileImport('purchase');
  const currentActivity = importActivity && (importActivity.id === null || importActivity.id === activeImportId) ? importActivity : null;
  const showActivity = !!currentActivity && !importMinimized && visible;
  return <AppModal visible={visible} onRequestClose={() => { if (showActivity) setImportMinimized(true); else if (!operation.current) closeConversation(); }}>
    <KeyboardAvoidingView style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom }]}
      accessibilityElementsHidden={showActivity} importantForAccessibility={showActivity ? 'no-hide-descendants' : 'auto'}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={[styles.header, { borderColor: colors.border }]}>
        <View style={styles.row}>
        <View style={[styles.mark, { backgroundColor: colors.primary + '18' }]}>{appearance === 'mascot' ? <AssistantMascot size={44} />
          : <Ionicons name="sparkles-outline" size={21} color={colors.primary} />}</View>
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: colors.text }]}>Asistente Lumis · Beta</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Cerrar asistente" style={styles.icon} disabled={!!busy} onPress={closeConversation}>
          <Ionicons name="close" size={25} color={colors.text} />
        </Pressable>
        </View>
        <View style={styles.row}>
          {fileImports && <>
            <Pressable accessibilityRole="button" accessibilityLabel="Mi catálogo: subir archivo" disabled={!!busy || !!importReading || !history}
              onPress={startCatalogImport} style={[styles.quickAction, { backgroundColor: colors.primary + '12' }]}>
              <Ionicons name="albums-outline" size={18} color={colors.primary} /><Text style={[styles.label, { color: colors.primary }]}>Mi catálogo</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Compras: subir archivo" disabled={!!busy || !!importReading || !history}
              onPress={startPurchaseImport} style={[styles.quickAction, { backgroundColor: colors.primary + '12' }]}>
              <Ionicons name="bag-handle-outline" size={18} color={colors.primary} /><Text style={[styles.label, { color: colors.primary }]}>Compras</Text>
            </Pressable>
          </>}
          <Pressable accessibilityRole="button" accessibilityLabel="Historial de chats" accessibilityState={{ expanded: showHistory }}
            style={styles.icon} disabled={!!busy || !!importReading || !history} onPress={() => { Keyboard.dismiss(); setShowPicker(false); setShowHistory(value => !value); }}>
            <Ionicons name="time-outline" size={23} color={showHistory ? colors.primary : colors.text} />
          </Pressable>
        </View>
      </View>
      {showHistory && history ? <ScrollView style={styles.thread} contentContainerStyle={styles.messages} keyboardShouldPersistTaps="handled">
        <PrimaryButton title="Nuevo chat" onPress={() => selectThread(null)} />
        {onAppearanceChange && <View style={[styles.action, { borderColor: colors.border }]}>
          <Text style={[styles.label, { color: colors.text }]}>Apariencia del asistente</Text>
          <View style={styles.row}>{(['mascot', 'icon'] as const).map(mode => <Pressable key={mode} accessibilityRole="radio"
            accessibilityLabel={mode === 'mascot' ? 'Usar mascota' : 'Usar icono clásico'} accessibilityState={{ checked: appearance === mode }}
            style={[styles.appearanceChoice, { borderColor: appearance === mode ? colors.primary : colors.border,
              backgroundColor: appearance === mode ? colors.primary + '12' : colors.surface }]} disabled={!!busy}
            onPress={() => { void run('Guardando apariencia…', async () => {
              await onAppearanceChange(mode);
              // Keep the latest preference when this conversation next saves or syncs.
              setHistory(previous => previous ? { ...previous, appearance: mode } : previous);
            }); }}>
            {mode === 'mascot' ? <AssistantMascot size={30} /> : <Ionicons name="chatbubble-ellipses-outline" size={24} color={colors.primary} />}
            <Text style={{ color: colors.text }}>{mode === 'mascot' ? 'Mascota' : 'Icono clásico'}</Text>
          </Pressable>)}</View>
        </View>}
        {historySync && <View style={styles.row}>
          <Ionicons name={syncFailed ? 'cloud-offline-outline' : 'cloud-outline'} size={18} color={colors.muted} />
          <Text style={{ color: colors.muted, flex: 1 }}>{syncFailed
            ? 'Guardado en este teléfono. Reintentaremos la sincronización al recuperar la conexión.'
            : 'Historial de tu cuenta. Las fotos se conservan en este teléfono; en otro dispositivo debes adjuntarlas de nuevo.'}</Text>
        </View>}
        {history.threads.length ? history.threads.map(thread => <Pressable key={thread.id} accessibilityRole="button"
          accessibilityState={{ selected: thread.id === history.activeId }} onPress={() => selectThread(thread.id)}
          style={[styles.historyItem, { backgroundColor: colors.surface }]}>
          <Ionicons name="chatbubble-outline" size={20} color={thread.id === history.activeId ? colors.primary : colors.muted} />
          <Text numberOfLines={2} style={[styles.historyTitle, { color: colors.text }]}>{thread.title}</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>) : <Text style={{ color: colors.muted }}>Todavía no hay chats guardados.</Text>}
      </ScrollView> : null}
      <View style={showHistory ? styles.hidden : styles.thread}>
      <ScrollView ref={scroll} style={styles.thread} contentContainerStyle={styles.messages}
        onLayout={() => scroll.current?.scrollToEnd({ animated: false })}
        keyboardShouldPersistTaps="handled" onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}>
        {!history && (loadFailed ? <PrimaryButton title="Reintentar cargar el historial" onPress={() => setLoadFailed(false)} />
          : <ActivityIndicator accessibilityLabel="Cargando historial" color={colors.primary} />)}
        {!!history && !turns.length && <View style={[styles.bubble, { backgroundColor: colors.surface }]}>
          <Text style={[styles.message, { color: colors.text }]}>{firstName ? 'Hola, ' + firstName + '.' : 'Hola.'} {businessTools
            ? businessTools.documentActions ? 'Puedes crear y editar cotizaciones y ventas escribiendo, buscar productos o adjuntar una ficha técnica.'
              : 'Puedes buscar productos, preparar una cotización o adjuntar una ficha técnica.'
            : 'Escribe qué necesitas. Puedes adjuntar una ficha técnica o un archivo para Mi catálogo.'}</Text>
        </View>}
        {turns.map((turn, index) => <View key={index} style={[styles.bubble, turn.role === 'user' && styles.mine,
          { backgroundColor: turn.role === 'user' ? colors.primary : colors.surface }]}>
          {!!turn.photos?.length && <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{height:145,flexGrow:0}}>
            {turn.photos.map((photo,index)=><Image key={photo.id} source={{uri:photo.uri}} accessibilityLabel={'Foto enviada '+(index+1)} resizeMode="contain" style={styles.sentPhoto} />)}
          </ScrollView>}
          {turn.attachmentLabel && <Text style={[styles.label, { color: colors.onPrimary }]}>{turn.attachmentLabel}</Text>}
          <Text style={[styles.message, { color: turn.role === 'user' ? colors.onPrimary : colors.text }]}>{turn.text}</Text>
        </View>)}
        {(reply?.action === 'product' || !reply && productDraft && productDraft.status !== 'saved') && <View style={[styles.action, { borderColor: colors.border }]}>
          {!ready && !stateful ? <Text style={{ color: colors.muted }}>Adjunta y envía una foto del producto o su ficha.</Text> : productReview ? <>
            <Text style={[styles.label, { color: colors.text }]}>Producto en revisión</Text>
            {productReview.candidates.map(candidate => <Pressable key={candidate.id} accessibilityRole="radio"
              accessibilityState={{ checked: existingProduct === candidate.id }} style={styles.icon} disabled={!!busy}
              onPress={() => setExistingProduct(candidate.id)}><Text style={{ color: colors.primary }}>
                {existingProduct === candidate.id ? '✓ ' : ''}Usar {candidate.name} · #{candidate.id}
              </Text></Pressable>)}
            {!!productReview.candidates.length && <Pressable accessibilityRole="radio" accessibilityState={{ checked: existingProduct === null }}
              style={styles.icon} disabled={!!busy} onPress={() => setExistingProduct(null)}>
              <Text style={{ color: colors.primary }}>{existingProduct === null ? '✓ ' : ''}Registrar otro producto</Text>
            </Pressable>}
            {existingProduct === null && <>
              <Text style={{ color: colors.muted }}>Nombre del producto</Text>
              <TextInput accessibilityLabel="Nombre del producto" value={productName} onChangeText={setProductName}
                maxLength={150} editable={!busy && productDraft?.status !== 'outcome_unknown' && productDraft?.status !== 'saving'} style={[styles.input, styles.reviewInput, { backgroundColor: colors.surface, color: colors.text }]} />
              <Text style={{ color: colors.muted }}>Precio de venta</Text>
              <TextInput accessibilityLabel="Precio de venta" value={productPrice} onChangeText={setProductPrice}
                keyboardType="decimal-pad" editable={!busy && productDraft?.status !== 'outcome_unknown' && productDraft?.status !== 'saving'} style={[styles.input, styles.reviewInput, { backgroundColor: colors.surface, color: colors.text }]} />
            </>}
            {productDraft?.fields.description && <Text style={{color:colors.muted}}>{productDraft.fields.description}</Text>}
            <PrimaryButton title={productDraft?.status === 'outcome_unknown' ? 'Verificar registro' : 'Confirmar'} disabled={!!busy || !productName.trim() || productPrice === ''} onPress={confirmProduct} />
          </> : !busy && history && activeThread && (contextAttachment?.kind === 'photo' || stateful && productDraft) && <PrimaryButton title="Retomar producto"
            onPress={() => { void run('Leyendo ficha técnica…', signal => prepareProduct(contextAttachment?.kind === 'photo' ? contextAttachment.photo : undefined, signal, history, activeThread.id, turns)); }} />}
        </View>}
        {reply?.action === 'catalog' && <View style={[styles.action, { borderColor: colors.border }]}>
          <Text style={{ color: colors.text }}>Importar a Mi catálogo</Text>
          {reply.pricing && <Text style={{ color: colors.muted }}>
            {reply.pricing.mode === 'markup' ? 'Recargo sobre costo' : 'Margen de venta'} · {reply.pricing.percent} %
          </Text>}
          {reply.exportPdf && <Text style={{ color: colors.muted }}>Generar PDF con el logo de la empresa.</Text>}
          {!ready && <Text style={{ color: colors.muted }}>Adjunta y envía el PDF o Excel del proveedor.</Text>}
        </View>}
        {workflow && <View accessibilityLabel="Progreso de tarea encadenada" style={[styles.action, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <View style={styles.row}><Ionicons name={workflow.completed === workflow.total ? 'checkmark-circle-outline' : 'git-branch-outline'} size={20} color={colors.primary} />
            <Text style={[styles.label, { color: colors.text }]}>{workflow.completed === workflow.total ? 'Tarea completada' : `Paso ${workflow.completed + 1} de ${workflow.total}`}</Text>
          </View>
          {!!workflow.steps.length && <>
            <Text style={{ color: colors.muted, fontFamily: 'Poppins', fontSize: 12 }}>
              {workflow.completed ? 'Ahora y después: ' : 'Después de confirmar: '}{workflow.steps.map(step => assistantWorkflowLabel(step.task)).join(' → ')}
            </Text>
            {!taskCard && !productReview && !pendingBusiness && history && activeThread && <PrimaryButton title="Continuar tarea" disabled={!!busy || saveFailed}
              onPress={() => { void run('Retomando tarea…', signal => prepareWorkflowStep(history, activeThread.id, signal)); }} />}
            <Pressable accessibilityRole="button" accessibilityLabel="Cancelar pasos pendientes" disabled={!!busy || !!pendingBusiness}
              onPress={cancelWorkflow} style={styles.workflowCancel}><Text style={{ color: colors.muted, fontFamily: 'Poppins', fontSize: 12 }}>Cancelar pasos pendientes</Text></Pressable>
          </>}
        </View>}
        {taskCard && businessTools && <View style={[styles.action, { borderColor: colors.border }]}>
          <Text style={[styles.label, { color: colors.text }]}>{taskCard.message}</Text>
          {(taskCard.coverPreviews ?? (taskCard.coverPreview ? [taskCard.coverPreview] : [])).map((preview, index) => <View key={index} accessibilityLabel="Revisión de portada de Recepción" style={{ gap: 6 }}>
            <Text style={[styles.label, { color: colors.text }]}>{preview.name}</Text>
            <View style={styles.row}>{(['before', 'after'] as const).map(side => <View key={side} style={{ flex: 1, gap: 6 }}>
              <Text style={{ color: colors.muted }}>{side === 'before' ? 'Portada actual' : 'Nueva portada'}</Text>
              {preview[side] ? <Image source={{ uri: preview[side] }} accessibilityLabel={(side === 'before' ? 'Portada actual de ' : 'Nueva portada de ') + preview.name}
                resizeMode="contain" style={{ height: 128, width: '100%', borderRadius: 12, backgroundColor: colors.surface }} />
                : <Text style={{ color: colors.muted }}>Sin foto</Text>}
            </View>)}</View>
          </View>)}
          {taskCard.lines?.map((line, index) => <Text key={index} style={{ color: colors.text }}>{line}</Text>)}
          {taskCard.inventoryProducts?.map(row => {
            const selected = inventorySelection.some(item => item.source === row.source && item.id === row.id);
            return <Pressable key={row.source + ':' + row.id} accessibilityRole="checkbox" accessibilityState={{ checked: selected }}
              accessibilityLabel={`${assistantInventoryLabels[row.source]} · ${row.name}${row.containerName ? ' · ' + row.containerName : ''}`}
              disabled={!!busy || (!selected && inventorySelection.length >= 16)} style={[styles.businessRow, { borderColor: colors.border }]}
              onPress={() => {
                const next = selected ? inventorySelection.filter(item => item.source !== row.source || item.id !== row.id)
                  : [...inventorySelection, { source: row.source, id: row.id, name: row.name }];
                setInventorySelection(next);
                if (history && activeThread) persist(updateAssistantThread(history, activeThread.id, turns, { selectedInventory: next }));
              }}>
              <Ionicons name={selected ? 'checkbox' : 'square-outline'} color={colors.primary} size={22} />
              <View style={styles.businessText}>
                <Text style={{ color: colors.primary }}>{assistantInventoryLabels[row.source]}{row.containerName ? ' · ' + row.containerName : ''}</Text>
                <Text style={[styles.label, { color: colors.text }]}>{row.name}</Text>
                <Text style={{ color: colors.muted }}>{row.salePrice === null ? 'Sin precio de venta visible' : 'Venta: ' + row.currency + ' ' + row.salePrice.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / {row.unit}</Text>
                {typeof row.supplierPrice === 'number' && <Text style={{ color: colors.muted }}>Proveedor: {row.currency} {row.supplierPrice.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</Text>}
                {!!row.photoCount && <Text style={{ color: colors.muted }}>{row.photoCount} fotos guardadas</Text>}
              </View>
            </Pressable>;
          })}
          {taskCard.products?.map(row => {
            const selected = selection.some(item => item.id === row.id);
            const detail = [row.codigoInterno, row.description, row.marca, row.procedencia].filter(Boolean).join(' · ');
            return <Pressable key={row.id} accessibilityRole="checkbox" accessibilityState={{ checked: selected }}
              disabled={!!busy || (!selected && selection.length >= 16)}
              style={[styles.businessRow, { borderColor: colors.border }]} onPress={() => {
                const next = selected ? selection.filter(item => item.id !== row.id)
                  : selection.length < 16 ? [...selection, { id: row.id, name: row.name }] : selection;
                setSelection(next);
                if (history && activeThread) persist(updateAssistantThread(history, activeThread.id, turns, { selectedProducts: next }));
              }}>
              <Ionicons name={selected ? 'checkbox' : 'square-outline'} color={colors.primary} size={22} />
              <View style={styles.businessText}>
                <Text style={[styles.label, { color: colors.text }]}>{row.name} · #{row.id}</Text>
                {!!detail && <Text numberOfLines={3} style={{ color: colors.muted }}>{detail}</Text>}
                <Text style={{ color: colors.text }}>{businessTools.money(row.price)} / {row.unit}</Text>
              </View>
            </Pressable>;
          })}
          {taskCard.products?.length && selection.length ? <Text style={{ color: colors.muted }}>{selection.length} seleccionados · escribe los nuevos precios.</Text> : null}
          {taskCard.documents?.map(row => <Pressable key={row.kind + row.id} style={styles.businessLink} accessibilityRole="button"
            disabled={!!busy} onPress={() => businessTools.open(row)}><Text style={{ color: colors.primary }}>{row.label}</Text></Pressable>)}
          {business && business.page > 1 && <PrimaryButton title="Página anterior" onPress={() => goToBusinessPage(business.page - 1)} disabled={!!busy} />}
          {business && taskCard.more && <PrimaryButton title="Página siguiente" onPress={() => goToBusinessPage(business.page + 1)} disabled={!!busy} />}
          {pendingBusiness && <Text style={{ color: colors.muted }}>Esta confirmación sigue pendiente. Puedes retomarla aquí.</Text>}
          {taskCard.write && <PrimaryButton title={pendingBusiness ? 'Retomar confirmación' : 'Confirmar'} onPress={confirmBusiness} disabled={!!busy} />}
          {taskCard.sheet && businessTools.createSheet && <>
            {taskCard.sheet.includePrice && <Text style={[styles.label, { color: colors.primary }]}>{businessTools.money(taskCard.sheet.price ?? 0)}</Text>}
            <PrimaryButton title="Confirmar ficha" onPress={generateSheet} disabled={!!busy} />
          </>}
        </View>}
        {businessCompletion && businessTools && <View style={styles.action}>
          {businessCompletion.pdf && !businessCompletion.documents?.some(document => document.preview) &&
            <PrimaryButton title="Ver PDF" disabled={!!busy} onPress={() => setPreviewPdf(businessCompletion.pdf!)} />}
          {businessCompletion.pdf && <PrimaryButton title="Compartir PDF" disabled={!!busy} onPress={() => {
            const pdf = businessCompletion.pdf!;
            void run('Abriendo opciones para compartir…', () => businessTools.share(pdf));
          }} />}
          {businessCompletion.documents?.map(document => <PrimaryButton key={document.kind + document.id + (document.preview ? ':pdf' : '')} title={document.label} disabled={!!busy}
            onPress={() => businessTools.open(document)} />)}
        </View>}
        {activeImport && <AssistantImportReview review={activeImport} token={token} busy={!!busy} reading={!!importReading} progress={importProgress}
          activity={currentActivity} notice={importNotice?.id === activeImportId ? importNotice : null} progressInfo={importStats}
          saveUncertain={importSaveUncertain === activeImport.id} onShowProgress={() => setImportMinimized(false)} onRefresh={refreshImportReview}
          onNewFile={() => beginFileImport(activeImport.mode)}
          onPage={page => { void run('Cargando productos…', signal => reloadImport(activeImport.id, signal, page).then(() => {})); }}
          onConfirm={confirmImport} onPrompt={text => setDraft(text)}
          onRead={() => {
            if (activeThread?.importLocal?.id !== activeImport.id) {
              feedback.info('Necesitas la copia del archivo', 'Lo leído se conserva. Para continuar con las páginas restantes, abre esta lectura en el teléfono donde elegiste el archivo original.'); return;
            }
            const file = activeThread.importLocal;
            setImportMinimized(false); setImportNotice(null);
            setImportActivity({ id: activeImport.id, fileName: activeImport.sourceName, stage: 'checking', message: 'Recuperando el avance antes de continuar…' });
            void run('Recuperando progreso…', async signal => {
              const reviewed = await reloadImport(activeImport.id, signal);
              if (signal.aborted) return;
              if (!reviewed.complete) {
                setImportProgress('Retomando lectura…'); setImportActivity({ id: activeImport.id, fileName: activeImport.sourceName, stage: 'reading', message: 'Retomando desde el último avance confirmado…' });
                setImportReading({ file, run: createSupplierCatalogId() });
              } else { setImportActivity(null); feedback.info('La lectura ya terminó', 'Recuperamos el resultado del archivo. Puedes revisar los productos en el chat.'); }
            }, problem => showImportProblem(problem, 'checking'));
          }} onPause={() => pauseImport()}
          onExport={onImportExport && activeImport.saved?.catalogId ? () => onImportExport(activeImport.saved!.catalogId!) : undefined} />}
        {activeImportId && !activeImport && !busy && <View style={[styles.action, { borderColor: colors.border }]}>
          <Text style={[styles.label, { color: colors.text }]}>{importNotice?.id === activeImportId ? importNotice.title : 'Recuperando la revisión…'}</Text>
          {importNotice?.id === activeImportId ? <>
            <Text style={[styles.message, { color: colors.muted }]}>{importNotice.message}</Text>
            <PrimaryButton title="Actualizar revisión" onPress={refreshImportReview} />
          </> : <ActivityIndicator color={colors.primary} accessibilityLabel="Recuperando revisión del archivo" />}
        </View>}
        {children}
        {busy === 'Pensando…' && <View style={[styles.bubble, styles.mine, { backgroundColor: colors.primary }]}>
          <Text style={[styles.message, { color: colors.onPrimary }]}>{draft.trim() || (attachment ? attachmentLabel(attachment) : '')}</Text>
        </View>}
        {!!busy && <View accessibilityLiveRegion="polite" style={styles.row}><ActivityIndicator color={colors.primary} /><Text style={{ color: colors.muted }}>{busy}</Text></View>}
        {!!error && <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text>}
        {saveFailed && history && <>
          <Text accessibilityRole="alert" style={{ color: colors.error }}>No se pudo guardar el historial en este teléfono.</Text>
          <PrimaryButton title="Reintentar guardar" onPress={() => persist(history)} />
        </>}
      </ScrollView>
      <View style={[styles.composer, { borderColor: colors.border, backgroundColor: colors.surface }]}>
        {(voice.preparing || voice.processing || voice.listening) && <VoiceActivity
          phase={voice.preparing ? 'preparing' : voice.processing ? 'processing' : 'listening'}
          color={colors.primary} onColor={colors.onPrimary} textColor={colors.text} backgroundColor={colors.background}
          onStop={() => { void voice.dictate({ id:'chat',maxLength:1000,onResult:text=>setDraft(previous=>[previous.trim(),text].filter(Boolean).join(' ').slice(0,1000)) }); }}
          onCancel={() => { voice.cancel(); voice.dismissMessage(); }} />}
        {!!voice.message && <View style={styles.row}>
          <Text accessibilityLiveRegion="polite" style={{ flex: 1, color: colors.error }}>{voice.message}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Cerrar aviso de dictado" style={styles.icon} onPress={voice.dismissMessage}><Ionicons name="close" size={20} color={colors.muted} /></Pressable>
        </View>}
        {showPicker && <View style={styles.row}>
          {([{ source: 'document', title: 'PDF o Excel' }, { source: 'library', title: 'Galería' }, { source: 'camera', title: 'Cámara' }] as const).map(item =>
            <Pressable key={item.source} accessibilityRole="button" style={styles.icon} onPress={() => pick(item.source)}>
              <Text style={{ color: colors.primary }}>{item.title}</Text>
            </Pressable>)}
        </View>}
        {attachment?.kind === 'photo' ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{height:92,flexGrow:0}}>
          {assistantPhotoList(attachment.photo).map((photo,index)=><View key={photo.id} style={{alignItems:'center',marginRight:8}}>
            <Image source={{uri:photo.uri}} accessibilityLabel={'Foto '+(index+1)+' lista para enviar'} style={[styles.thumbnail,{width:60,height:60}]} />
            <Pressable accessibilityRole="button" accessibilityLabel={'Quitar foto '+(index+1)} disabled={!!busy} style={{minHeight:32,padding:6}} onPress={()=>{
              const remaining=assistantPhotoList(attachment.photo).filter(p=>p.id!==photo.id);
              setAttachment(remaining.length?{kind:'photo',photo:{scanId:createSupplierCatalogId(),base64:remaining[0].base64,photos:remaining}}:null);
            }}><Text style={{color:colors.primary}}>Quitar {index+1}</Text></Pressable>
          </View>)}
        </ScrollView> : attachment && <View style={styles.row}>
          <Ionicons name="document-outline" color={colors.primary} size={20}/>
          <Text numberOfLines={1} style={{flex:1,color:colors.text}}>{attachmentLabel(attachment)}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Quitar adjunto" disabled={!!busy} onPress={()=>setAttachment(null)} style={styles.icon}><Ionicons name="close" color={colors.muted} size={21}/></Pressable>
        </View>}
        <View style={styles.row}>
          <Pressable accessibilityRole="button" accessibilityLabel="Adjuntar archivo o foto" disabled={!!busy || !!importReading || !history || !!pendingBusiness || productUncertain} onPress={() => setShowPicker(value => !value)} style={styles.icon}>
            <Ionicons name="attach-outline" size={26} color={colors.primary} />
          </Pressable>
          <TextInput accessibilityLabel="Mensaje al asistente" placeholder="Escribe un mensaje" placeholderTextColor={colors.muted}
            multiline maxLength={1000} editable={!busy && !productUncertain && !importReading && importSaveUncertain !== activeImportId && !!history && !pendingBusiness} value={draft} onChangeText={text => { voice.cancel(); setDraft(text); }}
            style={[styles.input, { backgroundColor: colors.background, color: colors.text }]} />
          <Pressable accessibilityRole="button" accessibilityLabel={voice.listening ? 'Terminar dictado del mensaje' : 'Dictar mensaje'}
            accessibilityState={{ selected: !!voice.listening }}
            disabled={!!busy || productUncertain || !!importReading || importSaveUncertain === activeImportId || !!pendingBusiness || !history || voice.preparing || voice.processing}
            style={[styles.icon, { borderRadius:14,backgroundColor:voice.listening?colors.primary:undefined,opacity:voice.preparing || voice.processing ? .5 : 1 }]}
            onPress={() => { Keyboard.dismiss(); void voice.dictate({ id: 'chat', maxLength: 1000, onResult: text => setDraft(previous => [previous.trim(), text].filter(Boolean).join(' ').slice(0, 1000)) }); }}>
            <Ionicons name={voice.listening ? 'stop-circle-outline' : 'mic-outline'} size={23} color={voice.listening ? colors.onPrimary : colors.primary} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Enviar mensaje" disabled={!!busy || !canSend} onPress={send}
            style={[styles.mark, { backgroundColor: colors.primary, opacity: busy || !canSend ? 0.45 : 1 }]}>
            <Ionicons name="send" size={19} color={colors.onPrimary} />
          </Pressable>
        </View>
      </View>
      </View>
    </KeyboardAvoidingView>
    {showActivity && currentActivity && <AssistantImportActivity activity={currentActivity} onMinimize={() => setImportMinimized(true)}
      onPause={importReading ? () => pauseImport() : undefined} />}
    {visible && importReading && activeImport && <AssistantImportReader key={importReading.run} token={token} local={importReading.file} review={activeImport}
      onProgress={setImportProgress} onStatus={updateImportStatus} onFinished={notes => finishImportReading(undefined, notes)}
      onInterrupted={failure => finishImportReading(failure)} onError={problem => finishImportReading(problem)} />}
    {previewPdf && businessTools && <AssistantPdfPreview key={previewPdf.uri} pdf={previewPdf} onClose={() => setPreviewPdf(null)}
      onShare={() => businessTools.share(previewPdf)} />}
  </AppModal>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { padding: 12, gap: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  quickAction: { flex: 1, flexDirection: 'row', gap: 7, minHeight: 44, paddingHorizontal: 10, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  mark: { width: 44, height: 44, borderRadius: 15, justifyContent: 'center', alignItems: 'center' },
  title: { flex: 1, fontFamily: 'Poppins-SemiBold', fontSize: 17 },
  thread: { flex: 1 },
  hidden: { display: 'none' },
  messages: { padding: 16, gap: 12 },
  bubble: { alignSelf: 'flex-start', maxWidth: '90%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
  mine: { alignSelf: 'flex-end' },
  message: { fontFamily: 'Poppins', fontSize: 14, lineHeight: 21 },
  thumbnail: { width: 44, height: 44, borderRadius: 8 },
  sentPhoto: { width: 190, height: 138, borderRadius: 10, marginBottom: 7 },
  label: { fontFamily: 'Poppins-SemiBold', fontSize: 12 },
  action: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 12, gap: 8 },
  composer: { padding: 10, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  historyItem: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, minHeight: 52 },
  historyTitle: { flex: 1, fontFamily: 'Poppins', fontSize: 14 },
  appearanceChoice: { flex: 1, minHeight: 60, borderWidth: 1, borderRadius: 14, padding: 10, alignItems: 'center', justifyContent: 'center', gap: 6 },
  icon: { minWidth: 44, minHeight: 44, paddingHorizontal: 8, justifyContent: 'center', alignItems: 'center' },
  input: { flex: 1, minHeight: 44, maxHeight: 110, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Poppins', fontSize: 14 },
  reviewInput: { flex: 0 },
  businessRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 8, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth },
  businessText: { flex: 1, gap: 3 },
  businessLink: { minHeight: 44, justifyContent: 'center' },
  workflowCancel: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
});
