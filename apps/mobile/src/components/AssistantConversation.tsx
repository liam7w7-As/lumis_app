import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Image, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import { pickCatalogPhoto } from '../../../recepcion/src/lib/catalogPhoto';
import { assistantFirstName, type AssistantChatReply, type AssistantTask } from '../../../api/src/contracts/assistantChat';
import { useTheme } from '../theme/ThemeContext';
import { ApiError, requestOnline, type Product } from '../lib/api';
import { rememberAssistantProduct } from '../offline/runtime';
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
import { assistantInventoryLabels, type AssistantInventoryReference } from '../../../api/src/contracts/assistantInventory';

export type AssistantPhoto = { base64: string; scanId: string };
export type AssistantAttachment = { kind: 'photo'; photo: AssistantPhoto }
  | { kind: 'pdf' | 'excel'; asset: DocumentPicker.DocumentPickerAsset };

const attachmentLabel = (attachment: AssistantAttachment) => attachment.kind === 'photo' ? 'Foto del producto' : attachment.asset.name;
const photoUri = (attachment: Extract<AssistantAttachment, { kind: 'photo' }>) => 'data:image/jpeg;base64,' + attachment.photo.base64;
type ProductReview = { state: 'review'; name: string | null; price: number | null; candidates: { id: number; name: string; price: number }[] };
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

export function AssistantConversation({ visible, token, historyScope, accountName, onClose, onRevoke, onThreadChange, onAction, businessTools, historySync = false,
  appearance = 'mascot', onAppearanceChange, children }: {
  visible: boolean; token: string; historyScope: string; accountName?: string; onClose(): void; onRevoke(): void; onThreadChange(): void;
  onAction(action: AssistantChatReply, attachment: AssistantAttachment): boolean;
  businessTools?: AssistantBusinessTools;
  historySync?: boolean;
  appearance?: AssistantAppearance;
  onAppearanceChange?(appearance: AssistantAppearance): Promise<void>;
  children?: ReactNode;
}) {
  const { colors } = useTheme();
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
  const operation = useRef<AbortController | null>(null);
  const scroll = useRef<ScrollView>(null);
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => {
    if (!visible || history || loadFailed) return;
    let current = true;
    void loadAssistantHistory(historyScope).then(
      saved => { if (current) {
        setHistory(saved);
        setSelection(saved.threads.find(thread => thread.id === saved.activeId)?.memory?.selectedProducts ?? []);
        setInventorySelection(saved.threads.find(thread => thread.id === saved.activeId)?.memory?.selectedInventory ?? []);
      } },
      () => { if (current) setLoadFailed(true); },
    );
    return () => { current = false; };
  }, [visible, history, historyScope, loadFailed]);
  useEffect(() => {
    if (!visible || !historySync || !history || busy || saveFailed) return;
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
  }, [visible, historySync, history, historyScope, token, busy, saveFailed]);

  const activeThread = history?.threads.find(thread => thread.id === history.activeId);
  const pendingBusiness = activeThread?.pendingBusiness;
  const workflow = businessTools?.workflows ? activeThread?.workflow : undefined;
  const taskCard = pendingBusiness?.result ?? business?.result;
  const turns = activeThread?.turns ?? [];
  const persist = (next: AssistantHistory) => {
    setHistory(next);
    void saveAssistantHistory(historyScope, next).then(() => setSaveFailed(false), () => setSaveFailed(true));
  };
  const selectThread = (id: string | null) => {
    if (!history || operation.current) return;
    setShowHistory(false);
    if (id !== null && id === history.activeId) return;
    Keyboard.dismiss();
    setDraft('');
    setReply(null);
    setBusiness(null);
    setBusinessCompletion(null);
    setPreviewPdf(null);
    setSelection(history.threads.find(thread => thread.id === id)?.memory?.selectedProducts ?? []);
    setInventorySelection(history.threads.find(thread => thread.id === id)?.memory?.selectedInventory ?? []);
    setProductReview(null);
    setAttachment(null);
    setSentAttachment(null);
    setShowPicker(false);
    setError('');
    onThreadChange();
    persist({ ...history, activeId: id });
  };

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
          copyToCacheDirectory: true, multiple: false,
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

  const contextAttachment = attachment ?? (sentAttachment?.used ? null : sentAttachment?.value);
  const canSend = !!history && !pendingBusiness && (!!draft.trim() || !!attachment);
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
      lastTask: { kind: 'product_sheet', reference: product.id, query: product.name, sheet: { source: 'products' } }, taskStatus: 'completed',
    });
    persist(completed);
    setProductReview(null);
    setReply(null);
    setSentAttachment(current => current ? { ...current, used: true, sheetProduct: { source: 'products', id: String(product.id) } } : null);
    await completeWorkflowStep(completed, id, signal, { kind: 'product', id: product.id });
  };
  const prepareProduct = async (photo: AssistantPhoto, signal: AbortSignal, thread: AssistantHistory, id: string, messages: ConversationTurn[]) => {
    setBusy('Leyendo ficha técnica…');
    await requestOnline('/api/assistant/product-sheet', { method: 'POST', token, body: photo, signal, timeoutMs: 75000 });
    if (signal.aborted) return;
    const { data } = await requestOnline<ProductResult>('/api/assistant/products', {
      method: 'POST', token, signal, body: { scanId: photo.scanId, preview: true },
    });
    if (signal.aborted) return;
    if (data.state === 'review') showProductReview(data);
    else {
      await finishProduct(thread, id, messages, 'Producto registrado: ' + data.product.name, data.product, signal);
      void rememberAssistantProduct(token, data.product).catch(() => {});
    }
  };
  const confirmProduct = () => {
    if (!history || !activeThread || !productReview || contextAttachment?.kind !== 'photo') return;
    const matched = productReview.candidates.find(candidate => candidate.id === existingProduct);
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
      const { data } = await requestOnline<ProductResult>('/api/assistant/products', {
        method: 'POST', token, signal,
        body: { scanId: contextAttachment.photo.scanId, name: productName.trim(), price: Number(amount),
          createSeparate: !!productReview.candidates.length && existingProduct === null && productName.trim() === productReview.name },
      });
      if (signal.aborted) return;
      if (data.state === 'review') showProductReview(data);
      else {
        await finishProduct(history, activeThread.id, turns, 'Producto registrado: ' + data.product.name, data.product, signal);
        void rememberAssistantProduct(token, data.product).catch(() => {});
      }
    });
  };
  const confirmBusiness = () => {
    if (!businessTools || !history || !activeThread || !taskCard?.write || operation.current) return;
    const write = taskCard.write;
    const accepted: PendingAssistantWrite = pendingBusiness ?? {
      id: write.kind === 'receive_lot' ? write.operation.id : createSupplierCatalogId(),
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
    const photo = sheet.photo === 'attached' && candidate ? candidate.photo.base64 : undefined;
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
        ...(attachment ? { attachmentLabel: attachmentLabel(attachment) } : {}),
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
          ...(historySync ? { memory: assistantConversationMemory(activeThread, messages) } : {}),
          ...(businessTools ? { businessTools: true, selectedProducts: selection.map(row => ({ ...row, name: row.name.slice(0, 150) })) } : {}),
          ...(businessTools?.inventoryTools ? { inventoryTools: true, selectedInventory: inventorySelection,
            inventoryPhotoAvailable: contextAttachment?.kind === 'photo' || sentAttachment?.value.kind === 'photo' } : {}),
          ...(businessTools?.documentActions ? { documentTools: true } : {}),
          ...(businessTools?.productSheets ? { productSheets: true,
            ...(attachment?.kind !== 'photo' && sentAttachment?.sheetProduct ? { availableSheetPhoto: sentAttachment.sheetProduct } : {}),
          } : {}),
          ...(businessTools?.workflows ? { workflows: true, ...(workflow && workflow.completed < workflow.total ? { workflowContext: workflow } : {}) } : {}),
          ...(contextAttachment?.kind === 'photo' ? { photoBase64: contextAttachment.photo.base64 } : {}),
        },
      });
      if (signal.aborted) return;
      const id = activeThread?.id ?? createSupplierCatalogId();
      const transcript = [...messages, { role: 'assistant' as const, text: result.data.text }];
      let nextHistory = updateAssistantThread(history, id, transcript, result.data.cancelTask
        ? { lastTask: undefined, lastResult: undefined, lastInventory: undefined, taskStatus: 'cancelled', selectedProducts: [], selectedInventory: [] }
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
      persist(nextHistory);
      setReply(result.data);
      if (result.data.cancelTask) { setBusiness(null); setSelection([]); setInventorySelection([]); }
      if (attachment) { setSentAttachment({ turn, value: attachment, used: false }); setAttachment(null); }
      setDraft('');
      if (result.data.action === 'product' && contextAttachment?.kind === 'photo') {
        setBusiness(null);
        await prepareProduct(contextAttachment.photo, signal, nextHistory, id, transcript);
      }
      if (result.data.action === 'catalog' && contextAttachment && contextAttachment.kind !== 'photo' && onAction(result.data, contextAttachment)) {
        setBusiness(null);
        setReply(null);
        setSentAttachment(current => current ? { ...current, used: true } : null);
      }
      if (businessTools && result.data.action === 'none' && result.data.task) {
        const task = result.data.task;
        setBusy('Consultando…');
        const inventoryPhoto = task.kind === 'edit_inventory'
          ? contextAttachment?.kind === 'photo' ? contextAttachment.photo.base64 : sentAttachment?.value.kind === 'photo' ? sentAttachment.value.photo.base64 : undefined
          : undefined;
        const prepared = await businessTools.prepare(task, selection, 1, signal,
          inventoryPhoto ? { base64: inventoryPhoto } : contextAttachment?.kind === 'photo' ? {} : sentAttachment?.value.kind === 'photo' ? sentAttachment.sheetProduct : undefined);
        if (signal.aborted) return;
        setBusiness({ task, result: prepared, page: 1 });
        const context = [prepared.message, ...(prepared.products?.slice(0, 6).map(row => `#${row.id} ${row.name}`) ?? []),
          ...(businessTools.documentActions ? prepared.lines?.slice(0, 6) ?? [] : [])].join(' · ').slice(0, 350);
        persist(updateAssistantThread(nextHistory, id, [...messages, { role: 'assistant', text: result.data.text, context }], assistantBusinessMemory(task, prepared)));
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

  return <AppModal visible={visible} onRequestClose={() => { if (!operation.current) onClose(); }}>
    <KeyboardAvoidingView style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={[styles.header, { borderColor: colors.border }]}>
        <View style={[styles.mark, { backgroundColor: colors.primary + '18' }]}>{appearance === 'mascot' ? <AssistantMascot size={44} />
          : <Ionicons name="sparkles-outline" size={21} color={colors.primary} />}</View>
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: colors.text }]}>Asistente Lumis · Beta</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Historial de chats" accessibilityState={{ expanded: showHistory }}
          style={styles.icon} disabled={!!busy || !history} onPress={() => { Keyboard.dismiss(); setShowPicker(false); setShowHistory(value => !value); }}>
          <Ionicons name="time-outline" size={23} color={showHistory ? colors.primary : colors.text} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Cerrar asistente" style={styles.icon} disabled={!!busy} onPress={onClose}>
          <Ionicons name="close" size={25} color={colors.text} />
        </Pressable>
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
            : 'Historial de tu cuenta. Las fotos y los archivos se adjuntan de nuevo al retomar otro día.'}</Text>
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
          {sentAttachment?.turn === turn && sentAttachment.value.kind === 'photo' && <Image
            source={{ uri: photoUri(sentAttachment.value) }} accessibilityLabel="Foto enviada" resizeMode="contain" style={styles.sentPhoto} />}
          {turn.attachmentLabel && <Text style={[styles.label, { color: colors.onPrimary }]}>{turn.attachmentLabel}</Text>}
          <Text style={[styles.message, { color: turn.role === 'user' ? colors.onPrimary : colors.text }]}>{turn.text}</Text>
        </View>)}
        {reply?.action === 'product' && <View style={[styles.action, { borderColor: colors.border }]}>
          {!ready ? <Text style={{ color: colors.muted }}>Adjunta y envía una foto del producto o su ficha.</Text> : productReview ? <>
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
                maxLength={150} editable={!busy} style={[styles.input, styles.reviewInput, { backgroundColor: colors.surface, color: colors.text }]} />
              <Text style={{ color: colors.muted }}>Precio de venta</Text>
              <TextInput accessibilityLabel="Precio de venta" value={productPrice} onChangeText={setProductPrice}
                keyboardType="decimal-pad" editable={!busy} style={[styles.input, styles.reviewInput, { backgroundColor: colors.surface, color: colors.text }]} />
            </>}
            <PrimaryButton title="Confirmar" disabled={!!busy} onPress={confirmProduct} />
          </> : !busy && history && activeThread && contextAttachment?.kind === 'photo' && <PrimaryButton title="Reintentar lectura"
            onPress={() => { void run('Leyendo ficha técnica…', signal => prepareProduct(contextAttachment.photo, signal, history, activeThread.id, turns)); }} />}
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
              <Image source={{ uri: preview[side] }} accessibilityLabel={(side === 'before' ? 'Portada actual de ' : 'Nueva portada de ') + preview.name}
                resizeMode="contain" style={{ height: 128, width: '100%', borderRadius: 12, backgroundColor: colors.surface }} />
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
        {showPicker && <View style={styles.row}>
          {([{ source: 'document', title: 'PDF o Excel' }, { source: 'library', title: 'Galería' }, { source: 'camera', title: 'Cámara' }] as const).map(item =>
            <Pressable key={item.source} accessibilityRole="button" style={styles.icon} onPress={() => pick(item.source)}>
              <Text style={{ color: colors.primary }}>{item.title}</Text>
            </Pressable>)}
        </View>}
        {attachment && <View style={styles.row}>
          {attachment.kind === 'photo'
            ? <Image source={{ uri: photoUri(attachment) }} accessibilityLabel="Foto lista para enviar" style={styles.thumbnail} resizeMode="cover" />
            : <Ionicons name="document-outline" color={colors.primary} size={20} />}
          <Text numberOfLines={1} style={{ flex: 1, color: colors.text }}>{attachmentLabel(attachment)}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Quitar adjunto" disabled={!!busy} onPress={() => setAttachment(null)} style={styles.icon}>
            <Ionicons name="close" color={colors.muted} size={21} />
          </Pressable>
        </View>}
        <View style={styles.row}>
          <Pressable accessibilityRole="button" accessibilityLabel="Adjuntar archivo o foto" disabled={!!busy || !history || !!pendingBusiness} onPress={() => setShowPicker(value => !value)} style={styles.icon}>
            <Ionicons name="attach-outline" size={26} color={colors.primary} />
          </Pressable>
          <TextInput accessibilityLabel="Mensaje al asistente" placeholder="Escribe un mensaje" placeholderTextColor={colors.muted}
            multiline maxLength={1000} editable={!busy && !!history && !pendingBusiness} value={draft} onChangeText={setDraft}
            style={[styles.input, { backgroundColor: colors.background, color: colors.text }]} />
          <Pressable accessibilityRole="button" accessibilityLabel="Enviar mensaje" disabled={!!busy || !canSend} onPress={send}
            style={[styles.mark, { backgroundColor: colors.primary, opacity: busy || !canSend ? 0.45 : 1 }]}>
            <Ionicons name="send" size={19} color={colors.onPrimary} />
          </Pressable>
        </View>
      </View>
      </View>
    </KeyboardAvoidingView>
    {previewPdf && businessTools && <AssistantPdfPreview key={previewPdf.uri} pdf={previewPdf} onClose={() => setPreviewPdf(null)}
      onShare={() => businessTools.share(previewPdf)} />}
  </AppModal>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 10, borderBottomWidth: StyleSheet.hairlineWidth },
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
