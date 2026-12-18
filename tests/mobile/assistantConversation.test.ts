import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { assistantFirstName } from '../../apps/api/src/contracts/assistantChat';
import * as historyContracts from '../../apps/api/src/contracts/assistantHistory';
import type { AssistantBusinessTools } from '../../apps/mobile/src/components/AssistantConversation';
import { sampleProductSheet } from './productSheetFixtures';
import * as workflowTools from '../../apps/mobile/src/lib/assistantWorkflow';
import * as inventoryContracts from '../../apps/api/src/contracts/assistantInventory';
import * as importStatus from '../../apps/mobile/src/assistantImport/status';
import * as assistantState from '../../apps/api/src/contracts/assistantState';

test('el asistente envía fotos y recupera el historial por cuenta con contexto corto', async t => {
  class TestApiError extends Error {
    constructor(readonly status: number, message: string, readonly code: string) { super(message); }
  }
  let businessTools: AssistantBusinessTools | undefined;
  let appearance = 'mascot';
  let historySync = false, stateful = false;
  let pickedPhotos: string[] | undefined, productReads=0, productWrites=0, loseProductResponse=false;
  const productReceipts=new Map<string,unknown>();
  let fileImports = false, pickedFiles = 0, importWrites = 0;
  let importResponse: any;
  let voiceTarget: { onResult(text: string): void } | undefined;
  let voiceState: {preparing:boolean;listening:string|null;processing:boolean}={preparing:false,listening:null,processing:false};
  const notices: { kind: string; title: string; message: string }[] = [];
  let loseConfirmation = false;
  let chatOverride: any;
  let cursor = 0;
  let scope = 'company-1:user-1';
  let id = 0;
  const effects: (() => void)[] = [];
  const deps: unknown[][] = [];
  const state: any[] = [];
  const requests: any[] = [];
  const photo = '/9j/2Q==';
  const jsx = (type: unknown, props: any) => ({ type, props });
  const modules: Record<string, unknown> = {
    react: {
      useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
      useState(initial: unknown) {
        const index = cursor++;
        if (!(index in state)) state[index] = initial;
        return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
      },
      useRef(initial: unknown) { const index = cursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
      useEffect(effect: () => void, values: unknown[]) {
        const index = cursor++;
        if (values.some((value, i) => value !== deps[index]?.[i]) || !deps[index]) {
          deps[index] = values;
          effects.push(effect);
        }
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': Object.assign(Object.fromEntries(['View', 'Text', 'TextInput', 'Pressable', 'Image', 'ScrollView', 'ActivityIndicator', 'KeyboardAvoidingView'].map(name => [name, name])),
      { Platform: { OS: 'android' }, AppState: { addEventListener: () => ({ remove() {} }) }, Keyboard: { dismiss() {} }, StyleSheet: { create: (styles: unknown) => styles } }),
    '@expo/vector-icons/Ionicons': { default: 'Icon', __esModule: true },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    'expo-document-picker': { getDocumentAsync: async () => { pickedFiles++; return { canceled: false, assets: [{ uri: 'file:///original.pdf', name: 'Proveedor.pdf' }] }; } },
    'expo-file-system': {},
    '../supplierCatalog/scan/media': { selectCatalogPdf: async () => ({ uri: 'file:///private.pdf', name: 'Proveedor.pdf' }) },
    '../assistantImport/AssistantImportReader': { AssistantImportReader: 'AssistantImportReader' },
    '../assistantImport/AssistantImportReview': { AssistantImportReview: 'AssistantImportReview' },
    '../assistantImport/AssistantImportActivity': { AssistantImportActivity: 'AssistantImportActivity' },
    '../assistantImport/status': importStatus,
    '../lib/feedback': { feedback: Object.fromEntries(['info', 'warning', 'error', 'success'].map(kind => [kind,
      (title: string, message: string) => { notices.push({ kind, title, message }); }])) },
    '../../../recepcion/src/lib/useVoiceDictation': { useVoiceDictation: () => ({ available: true, ...voiceState,
      message: null, cancel() {}, dismissMessage() {}, dictate: async (target: typeof voiceTarget) => { voiceTarget = target; } }) },
    '../../../recepcion/src/lib/catalogPhoto': { pickCatalogPhotos: async () => pickedPhotos ?? [photo] },
    '../../../api/src/contracts/assistantState': assistantState,
    '../lib/assistantPhotos': {
      assistantPhotoList: (group: any) => group.photos ?? [{ id:group.scanId,uri:'file:///photo.jpg',base64:group.base64 }],
      storeAssistantPhotos: async (photos: string[]) => ({ scanId:String(++id),base64:photos[0],photos:photos.map(base64=>({id:String(++id),uri:'file:///photo.jpg',base64})) }),
      storedAssistantPhotos: (group: any) => ({ scanId:group.scanId,photos:group.photos.map(({id,uri}:any)=>({id,uri})) }),
      restoreAssistantPhotos: async (group: any) => ({ ...group,base64:photo,photos:group.photos.map((p:any)=>({...p,base64:photo})) }),
    },
    '../../../api/src/contracts/assistantChat': { assistantFirstName },
    '../../../api/src/contracts/assistantInventory': inventoryContracts,
    '../theme/ThemeContext': { useTheme: () => ({ colors: { primary: '#7355ff' } }) },
    '../offline/runtime': { rememberAssistantProduct: async () => {}, refreshAssistantRecords: async () => {},
      subscribeOffline: () => () => {}, offlineSnapshot: () => ({ online: true }) },
    '../lib/api': { ApiError: TestApiError, requestOnline: async (path: string, options: any) => {
      requests.push(JSON.parse(JSON.stringify(options.body ?? {})));
      if (path === '/api/assistant/imports') { importResponse.id = options.body.id; return { data: importResponse }; }
      if (path.includes('/api/assistant/imports/')) {
        if (path.endsWith('/confirm')) {
          if (!importResponse.saved) { importWrites++; importResponse = { ...importResponse, saved: { operationId: options.body.operationId, created: 1, updated: 0, kept: 0, lots: 1, catalogId: null } }; }
          if (loseConfirmation) { loseConfirmation = false; throw new TestApiError(0, 'La solicitud tardó demasiado.', 'TIMEOUT'); }
        }
        if (options.method === 'PATCH') importResponse = { ...importResponse, revision: importResponse.revision + 1, settings: { ...importResponse.settings, ...options.body.intent.settings } };
        return { data: importResponse };
      }
      if (path.endsWith('/product-sheet')) { productReads++; return { data: {} }; }
      if (path.endsWith('/products') && options.body.operationId) {
        if(options.body.preview) return {data:{state:'review',name:options.body.name,price:options.body.price,candidates:[],fields:{name:options.body.name,price:options.body.price,purchasePrice:options.body.purchasePrice}}};
        if(!productReceipts.has(options.body.operationId)) {productWrites++;productReceipts.set(options.body.operationId,{state:'saved',product:{id:3,name:options.body.name,price:options.body.price}});}
        if(loseProductResponse) {loseProductResponse=false;throw new TestApiError(0,'Se perdió la respuesta del registro.','TIMEOUT');}
        return {data:productReceipts.get(options.body.operationId)};
      }
      if (path.endsWith('/products')) return { data: options.body.preview
        ? { state: 'review', name: 'Plafón', price: 12, candidates: [] }
        : { state: 'saved', product: { id: 1, name: 'Plafón' } } };
      if (chatOverride) return { data: chatOverride };
      if (options.body.businessTools) return { data: { text: 'Preparando la revisión.', action: 'none',
        task: { kind: 'change_prices', amount: 16 }, pricing: null, exportPdf: false } };
      return { data: { text: 'Veo la foto, Ana.', action: options.body.attachment === 'photo' ? 'product' : 'none', pricing: null, exportPdf: false } };
    } },
    '../supplierCatalog/ids': { createSupplierCatalogId: () => String(++id) }, './AppModal': { AppModal: 'AppModal' },
    './PrimaryButton': { PrimaryButton: 'PrimaryButton' },
    './AssistantMascot': { AssistantMascot: 'AssistantMascot' },
    './AssistantPdfPreview': { AssistantPdfPreview: 'AssistantPdfPreview' },
    './VoiceActivity': { VoiceActivity: 'VoiceActivity' },
    '../lib/assistantWorkflow': workflowTools,
  };
  const load = (path: string, imports: Record<string, unknown>): any => {
    const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } });
    const exports = {};
    runInNewContext(outputText, { exports, AbortController, Error,
      setTimeout: () => 0, setInterval: () => 0, clearTimeout() {}, clearInterval() {},
      require: (name: string) => { assert.ok(name in imports, name); return imports[name]; } });
    return exports;
  };
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  modules['../lib/assistantHistory'] = load('../../apps/mobile/src/lib/assistantHistory.ts', {
    '../../../api/src/contracts/assistantHistory': historyContracts,
    '../supplierCatalog/ids': modules['../supplierCatalog/ids'],
    'expo-sqlite': { openDatabaseAsync: async () => ({
      execAsync: async (sql: string) => sqlite.exec(sql),
      runAsync: async (sql: string, ...args: string[]) => sqlite.prepare(sql).run(...args),
      getFirstAsync: async (sql: string, ...args: string[]) => sqlite.prepare(sql).get(...args),
    }) },
  });
  const exports = load('../../apps/mobile/src/components/AssistantConversation.tsx', modules);
  const render = () => {
    cursor = 0;
    const tree = exports.AssistantConversation({ visible: true, token: 'local', historyScope: scope, accountName: 'Ana Pérez', businessTools, fileImports, onThreadChange() {},
      appearance, historySync, stateful, onAppearanceChange: async (mode: string) => {
        await (modules['../lib/assistantHistory'] as any).saveAssistantAppearance(scope, mode);
        appearance = mode;
      } });
    effects.splice(0).forEach(effect => effect());
    return tree;
  };
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const find = (label: string) => nodes(render()).find(node => node.props.accessibilityLabel === label);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const remount = async (newScope = scope) => {
    state.length = 0;
    deps.length = 0;
    scope = newScope;
    render();
    await settle();
  };
  await remount();
  assert.match(JSON.stringify(render()), /Hola, Ana\./);
  assert.equal(find('Enviar mensaje').props.disabled, true);
  find('Adjuntar archivo o foto').props.onPress();
  nodes(render()).find(node => node.type === 'Pressable' && node.props.children?.props?.children === 'Galería').props.onPress();
  await settle();
  assert.ok(find('Foto 1 lista para enviar'));
  assert.equal(find('Enviar mensaje').props.disabled, false);
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests[0].photoBase64, photo);
  assert.equal(requests[0].attachment, 'photo');
  assert.equal(requests[0].turns[0].text, 'Te envío esta foto.');
  assert.equal(find('Foto 1 lista para enviar'), undefined);
  assert.ok(find('Foto enviada 1'));
  find('Mensaje al asistente').props.onChangeText('Esa es');
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests[2].preview, true);
  assert.equal(requests[3].photoBase64, photo);
  assert.equal(requests[3].turns.at(-1)?.text, 'Esa es');
  assert.equal(requests[5].preview, true);
  nodes(render()).find(node => node.props.title === 'Confirmar').props.onPress();
  await settle();
  assert.equal(requests[6].name, 'Plafón');
  assert.match(JSON.stringify(render()), /Producto registrado: Plafón/);

  await remount();
  assert.match(JSON.stringify(render()), /Veo la foto, Ana\./);
  assert.ok(find('Foto enviada 1'));
  assert.match(JSON.stringify(render()), /fotos adjuntas/);
  for (const text of ['Sigue', 'Continúa', '¿Qué recuerdas?']) {
    find('Mensaje al asistente').props.onChangeText(text);
    find('Enviar mensaje').props.onPress();
    await settle();
  }
  assert.equal(requests.at(-1).turns.length, 7);
  assert.equal(requests.at(-1).photoBase64, undefined);
  assert.equal(requests.at(-1).turns.at(-1).text, '¿Qué recuerdas?');

  find('Historial de chats').props.onPress();
  nodes(render()).find(node => node.props.title === 'Nuevo chat').props.onPress();
  assert.match(JSON.stringify(render()), /Hola, Ana\./);
  assert.doesNotMatch(JSON.stringify(render()), /¿Qué recuerdas\?/);
  find('Mensaje al asistente').props.onChangeText('Busco otro producto');
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests.at(-1).turns.length, 1);
  find('Historial de chats').props.onPress();
  nodes(render()).find(node => node.type === 'Pressable' && node.props.accessibilityState?.selected === false).props.onPress();
  assert.match(JSON.stringify(render()), /¿Qué recuerdas\?/);
  assert.doesNotMatch(JSON.stringify(render()), /Busco otro producto/);

  await remount('company-1:user-2');
  assert.doesNotMatch(JSON.stringify(render()), /¿Qué recuerdas\?/);
  await remount('company-1:user-1');
  assert.match(JSON.stringify(render()), /¿Qué recuerdas\?/);

  const sent: string[] = [];
  businessTools = {
    prepare: async () => ({ message: 'Revisa el cambio.', lines: ['Plafón · 12 → 16'],
      write: { kind: 'change_prices', changes: [{ id: 1, previous: 12, price: 16 }] } }),
    confirm: async (_task, operationId) => {
      sent.push(operationId);
      if (sent.length === 1) throw new TestApiError(0, 'Se cortó la conexión.', 'NETWORK_ERROR');
      if (sent.length === 2) throw new TestApiError(403, 'Renueva la licencia para verificar el envío.', 'LICENSE_EXPIRED');
      return { message: 'Precio actualizado.' };
    },
    open() {}, share: async () => {}, money: value => String(value),
  };
  find('Mensaje al asistente').props.onChangeText('Cambia el precio a 16');
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(sent.length, 0);
  nodes(render()).find(node => node.props.title === 'Confirmar').props.onPress();
  await settle();
  assert.equal(sent.length, 1);
  await remount();
  nodes(render()).find(node => node.props.title === 'Retomar confirmación').props.onPress();
  await settle();
  assert.ok(nodes(render()).find(node => node.props.title === 'Retomar confirmación'), 'Un bloqueo de acceso no descarta un resultado que seguía incierto.');
  await remount();
  nodes(render()).find(node => node.props.title === 'Retomar confirmación').props.onPress();
  await settle();
  assert.deepEqual(sent, [sent[0], sent[0], sent[0]]);
  assert.match(JSON.stringify(render()), /Precio actualizado/);
  find('Historial de chats').props.onPress();
  find('Usar icono clásico').props.onPress();
  await settle();
  assert.equal(appearance, 'icon');
  assert.equal(find('Usar icono clásico').props.accessibilityState.checked, true);
  assert.equal((await (modules['../lib/assistantHistory'] as any).loadAssistantHistory(scope)).appearance, 'icon');
  assert.match(JSON.stringify(render()), /sparkles-outline/);
  historySync = true;
  find('Historial de chats').props.onPress();
  find('Mensaje al asistente').props.onChangeText('¿Qué estábamos preparando?');
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests.at(-1).memory.lastTask.kind, 'change_prices');
  assert.equal(requests.at(-1).memory.taskStatus, 'completed', 'Una tarea terminada se recuerda como completada.');
  assert.equal(sent.length, 3, 'Recordar una tarea no ejecuta una confirmación por su cuenta.');
  const prepared: any[] = [], documentsWritten: any[] = [];
  businessTools = {
    documentActions: true,
    prepare: async task => {
      prepared.push(task);
      return { message: task.kind === 'draft_quote' ? 'Revisa la cotización para David.' : 'Revisa el precio.',
        lines: ['Total Bs. 36'], write: task.kind === 'draft_quote'
          ? { kind: 'draft_quote', clientId: 2, total: 36, items: [{ description: 'Foco', quantity: task.document!.items![0].quantity!, unit: 'Unidad', unitPrice: 12 }] }
          : { kind: 'edit_quote', id: 21, version: 'a'.repeat(64), patch: {}, total: 45,
            changes: [{ action: 'update', id: 100, fields: { unitPrice: 15 } }] } };
    },
    confirm: async (task, operationId) => {
      documentsWritten.push({ task, operationId });
      return { message: 'Cotización #21 guardada.', documents: [{ kind: 'quote', id: 21, label: 'Ver PDF', preview: true }] };
    },
    open() {}, share: async () => {}, money: value => String(value),
  };
  find('Historial de chats').props.onPress();
  nodes(render()).find(node => node.props.title === 'Nuevo chat').props.onPress();
  const response = (task: unknown) => ({ text: 'Preparo la revisión.', action: 'none', exportPdf: false, pricing: null, task });
  chatOverride = response({ kind: 'draft_quote', client: 'David', document: { items: [{ action: 'add', query: 'Foco', quantity: 2 }] } });
  find('Mensaje al asistente').props.onChangeText('Cotiza dos focos para David.');
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests.at(-1).documentTools, true);
  assert.equal(documentsWritten.length, 0);
  chatOverride = response({ ...chatOverride.task, document: { items: [{ action: 'add', query: 'Foco', quantity: 3 }] } });
  find('Mensaje al asistente').props.onChangeText('Mejor que sean tres.');
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests.at(-1).memory.lastTask.document.items[0].quantity, 2);
  assert.equal(prepared.at(-1).document.items[0].quantity, 3);
  assert.equal(documentsWritten.length, 0);
  nodes(render()).find(node => node.props.title === 'Confirmar').props.onPress();
  await settle();
  assert.equal(documentsWritten.length, 1);
  assert.equal(documentsWritten[0].task.items[0].quantity, 3);
  assert.ok(nodes(render()).find(node => node.props.title === 'Ver PDF'));
  chatOverride = response({ kind: 'edit_quote', reference: 21, document: { items: [{ action: 'update', query: 'Foco', unitPrice: 15 }] } });
  find('Mensaje al asistente').props.onChangeText('Cambia el precio de la cotización a quince por unidad.');
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests.at(-1).memory.lastTask.reference, 21);
  assert.equal(requests.at(-1).memory.taskStatus, 'completed');
  assert.equal(documentsWritten.length, 1);
  chatOverride = { text: 'Propuesta cancelada.', action: 'none', exportPdf: false, pricing: null, cancelTask: true };
  find('Mensaje al asistente').props.onChangeText('Cancela ese cambio.');
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(nodes(render()).find(node => node.props.title === 'Confirmar'), undefined);
  assert.equal(documentsWritten.length, 1);
  const saved = await (modules['../lib/assistantHistory'] as any).loadAssistantHistory(scope);
  assert.equal(saved.threads.find((thread: any) => thread.id === saved.activeId).memory.taskStatus, 'cancelled');

  // The photo used to register a product remains available to its commercial sheet,
  // without sending image bytes to the model again or sharing before confirmation.
  const sheets: any[] = [], sheetPreparations: any[] = [], shared: any[] = [];
  const proposal = { ...sampleProductSheet, photo: 'attached' as const,
    product: { ...sampleProductSheet.product, source: 'products' as const, id: '1', name: 'Plafón', photoCount: 0, photoVersion: null } };
  const pdf = { uri: 'file:///cache/Ficha-Plafon.pdf', fileName: 'Ficha-Plafon.pdf', base64: 'JVBERi0=' };
  businessTools = {
    productSheets: true,
    prepare: async (task, _selected, _page, _signal, sheetPhoto) => {
      sheetPreparations.push({ task, sheetPhoto });
      return { message: 'Revisa la ficha del plafón.', lines: ['Precio de venta: Bs. 120'], sheet: proposal };
    },
    createSheet: async (sheet, _signal, attachedPhoto) => {
      sheets.push({ sheet, attachedPhoto });
      return { message: 'Ficha comercial lista.', pdf };
    },
    confirm: async () => { throw Error('Una ficha comercial no modifica registros.'); },
    open() {}, share: async value => { shared.push(value); }, money: value => String(value),
  };
  find('Historial de chats').props.onPress();
  nodes(render()).find(node => node.props.title === 'Nuevo chat').props.onPress();
  chatOverride = { text: 'Preparo el producto de la foto.', action: 'product', exportPdf: false, pricing: null };
  find('Adjuntar archivo o foto').props.onPress();
  nodes(render()).find(node => node.type === 'Pressable' && node.props.children?.props?.children === 'Galería').props.onPress();
  await settle();
  find('Enviar mensaje').props.onPress();
  await settle();
  nodes(render()).find(node => node.props.title === 'Confirmar').props.onPress();
  await settle();
  chatOverride = response({ kind: 'product_sheet', reference: 1, sheet: { source: 'products', photo: 'attached' } });
  find('Mensaje al asistente').props.onChangeText('Ahora haz su ficha con esa foto.');
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests.at(-1).productSheets, true);
  assert.deepEqual(requests.at(-1).availableSheetPhoto, { source: 'products', id: '1' });
  assert.equal(requests.at(-1).photoBase64, undefined);
  assert.equal(sheetPreparations.at(-1).sheetPhoto.source, 'products');
  assert.equal(sheets.length, 0);
  assert.equal(shared.length, 0);
  nodes(render()).find(node => node.props.title === 'Confirmar ficha').props.onPress();
  await settle();
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].attachedPhoto, photo);
  assert.equal(shared.length, 0);
  assert.equal(nodes(render()).find(node => node.props.title === 'Confirmar ficha'), undefined);
  nodes(render()).find(node => node.props.title === 'Ver PDF').props.onPress();
  const preview = nodes(render()).find(node => node.type === 'AssistantPdfPreview');
  assert.equal(preview.props.pdf, pdf, 'La vista previa usa el mismo archivo que Compartir.');
  await preview.props.onShare();
  assert.equal(shared[0], pdf);
  preview.props.onClose();
  assert.equal(nodes(render()).find(node => node.type === 'AssistantPdfPreview'), undefined);
  const sheetHistory = await (modules['../lib/assistantHistory'] as any).loadAssistantHistory(scope);
  const sheetThread = sheetHistory.threads.find((thread: any) => thread.id === sheetHistory.activeId);
  assert.equal(sheetThread.memory.lastTask.kind, 'product_sheet');
  assert.equal(sheetThread.memory.taskStatus, 'completed');
  assert.doesNotMatch(JSON.stringify(sheetThread), /JVBERi0|\/9j\/2Q|file:\/\/\/cache/);

  const newChat = () => {
    find('Historial de chats').props.onPress();
    nodes(render()).find(node => node.props.title === 'Nuevo chat').props.onPress();
  };
  const sequenceWrites: any[] = [], sequenceReads: any[] = [];
  let failPreparation = true;
  businessTools = {
    documentActions: true, productSheets: true, workflows: true,
    prepare: async task => {
      sequenceReads.push(task);
      if (task.kind === 'convert_quote' && failPreparation) { failPreparation = false; throw new TestApiError(0, 'Sin conexión al preparar la venta.', 'NETWORK_ERROR'); }
      return { message: task.kind === 'draft_quote' ? 'Revisa la cotización.' : task.kind === 'convert_quote' ? 'Revisa la conversión.' : 'Revisa la entrega.',
        write: task.kind === 'draft_quote'
          ? { kind: 'draft_quote', clientId: 2, total: 36, items: [{ description: 'Foco', quantity: 3, unit: 'Unidad', unitPrice: 12 }] }
          : task.kind === 'convert_quote'
            ? { kind: 'convert_quote', id: task.reference!, version: 'c'.repeat(64), paymentMethod: 'por_pagar', initialPayment: 10 }
            : { kind: 'delivery', id: task.reference!, delivered: false, version: 'd'.repeat(64) } };
    },
    confirm: async (task, operationId) => {
      sequenceWrites.push({ task, operationId });
      return { message: task.kind === 'draft_quote' ? 'Cotización #73 guardada.' : task.kind === 'convert_quote' ? 'Venta #88 guardada.' : 'Entrega #88 lista.',
        documents: [{ kind: task.kind === 'draft_quote' ? 'quote' : task.kind === 'convert_quote' ? 'sale' : 'delivery',
          id: task.kind === 'draft_quote' ? 73 : 88, label: 'Abrir documento' }] };
    },
    open() {}, share: async value => { shared.push(value); }, money: value => String(value),
  };
  newChat();
  chatOverride = { ...response({ kind: 'draft_quote', client: 'David', document: { items: [{ action: 'add', query: 'Foco', quantity: 3 }] } }),
    nextSteps: [{ from: 'quote', task: { kind: 'convert_quote', document: { paymentMethod: 'por_pagar', initialPayment: 10 } } },
      { from: 'sale', task: { kind: 'delivery' } }] };
  find('Mensaje al asistente').props.onChangeText('Cotiza tres focos para David, luego venta con abono diez y nota de entrega.');
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests.at(-1).workflows, true);
  assert.equal(sequenceWrites.length, 0);
  assert.match(JSON.stringify(render()), /Paso 1 de 3/);
  nodes(render()).find(node => node.props.title === 'Confirmar').props.onPress();
  await settle();
  assert.equal(sequenceWrites.length, 1);
  assert.match(JSON.stringify(render()), /Sin conexión al preparar la venta/);
  assert.equal(nodes(render()).find(node => node.props.title === 'Retomar confirmación'), undefined);
  const beforeResume = sequenceReads.length;
  await remount();
  assert.equal(sequenceWrites.length, 1, 'Abrir un historial no ejecuta pasos pendientes.');
  assert.equal(sequenceReads.length, beforeResume, 'Retomar siempre requiere un gesto explícito al reabrir.');
  assert.match(JSON.stringify(render()), /Paso 2 de 3/);
  nodes(render()).find(node => node.props.title === 'Continuar tarea').props.onPress();
  await settle();
  assert.equal(sequenceReads.at(-1).reference, 73, 'La conversión usa la cotización realmente guardada.');
  assert.equal(sequenceWrites.length, 1);
  find('Cancelar pasos pendientes').props.onPress();
  assert.equal(nodes(render()).find(node => node.props.title === 'Confirmar'), undefined);
  assert.equal(find('Progreso de tarea encadenada'), undefined);
  assert.equal(sequenceWrites.length, 1);

  newChat();
  find('Mensaje al asistente').props.onChangeText('Crea cotización, luego venta a crédito con diez de abono y entrega.');
  find('Enviar mensaje').props.onPress();
  await settle();
  nodes(render()).find(node => node.props.title === 'Confirmar').props.onPress();
  await settle();
  assert.equal(sequenceWrites.length, 2);
  assert.match(JSON.stringify(render()), /Paso 2 de 3/);
  nodes(render()).find(node => node.props.title === 'Confirmar').props.onPress();
  await settle();
  assert.equal(sequenceWrites.length, 3);
  assert.equal(sequenceReads.at(-1).kind, 'delivery');
  assert.equal(sequenceReads.at(-1).reference, 88);
  assert.match(JSON.stringify(render()), /Paso 3 de 3/);
  nodes(render()).find(node => node.props.title === 'Confirmar').props.onPress();
  await settle();
  assert.equal(sequenceWrites.length, 4);
  assert.match(JSON.stringify(render()), /Tarea completada/);
  assert.equal(new Set(sequenceWrites.map(write => write.operationId)).size, 4);
  assert.equal(shared.length, 1, 'Ningún paso comparte PDFs sin pulsar Compartir.');

  newChat();
  businessTools = { ...businessTools, prepare: async (task, _selected, _page, _signal, sheetPhoto) => {
    sheetPreparations.push({ task, sheetPhoto });
    return { message: 'Revisa la ficha del producto confirmado.', sheet: proposal };
  }, createSheet: async (sheet, _signal, attachedPhoto) => { sheets.push({ sheet, attachedPhoto }); return { message: 'Ficha lista.', pdf }; } };
  chatOverride = { text: 'Registramos el producto y después su ficha.', action: 'product', exportPdf: false, pricing: null,
    nextSteps: [{ from: 'product', task: { kind: 'product_sheet', sheet: { photo: 'attached' } } }] };
  find('Adjuntar archivo o foto').props.onPress();
  nodes(render()).find(node => node.type === 'Pressable' && node.props.children?.props?.children === 'Galería').props.onPress();
  await settle();
  find('Enviar mensaje').props.onPress();
  await settle();
  nodes(render()).find(node => node.props.title === 'Confirmar').props.onPress();
  await settle();
  assert.equal(sheetPreparations.at(-1).task.reference, 1);
  assert.ok(nodes(render()).find(node => node.props.title === 'Confirmar ficha'), 'La ficha se prepara sin un segundo mensaje.');
  assert.equal(sheets.length, 1, 'Preparar el segundo paso todavía no genera el PDF.');
  nodes(render()).find(node => node.props.title === 'Confirmar ficha').props.onPress();
  await settle();
  assert.equal(sheets.length, 2);
  assert.equal(sheets.at(-1).attachedPhoto, photo);
  assert.match(JSON.stringify(render()), /Tarea completada/);
  assert.equal(shared.length, 1);

  // A lookup is conversational context, not a manual checkbox selection. Keep
  // the real article and its price when the next message is only a correction.
  newChat();
  const coffee = { id: 12, name: 'Café arábica', price: 180, unit: 'Bolsa', stock: 0, description: null,
    codigoInterno: null, marca: null, procedencia: null };
  let priceWrites = 0;
  businessTools = { ...businessTools, workflows: false, prepare: async task => task.kind === 'find_products'
    ? { message: 'Un artículo de cotizaciones y ventas.', products: [coffee] }
    : { message: 'Revisa el precio del Café arábica.', write: { kind: 'change_prices', changes: [{ id: 12, previous: 180, price: 220 }] } },
    confirm: async () => { priceWrites++; return { message: 'Precio actualizado.' }; } };
  chatOverride = response({ kind: 'find_products', query: null });
  find('Mensaje al asistente').props.onChangeText('Dame un listado de productos');
  find('Enviar mensaje').props.onPress();
  await settle();
  chatOverride = response({ kind: 'change_prices', lines: [{ id: 12, query: null, value: 220 }] });
  find('Mensaje al asistente').props.onChangeText('220bs');
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests.at(-1).selectedProducts.length, 0);
  assert.equal(requests.at(-1).memory.lastResult.source, 'articles');
  assert.equal(requests.at(-1).memory.lastResult.status, 'found');
  assert.deepEqual(requests.at(-1).memory.lastResult.products, [{ id: 12, name: 'Café arábica', price: 180 }]);
  assert.equal(priceWrites, 0);
  find('Mensaje al asistente').props.onChangeText('Es café arábica');
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests.at(-1).memory.lastTask.lines[0].value, 220);
  assert.equal(requests.at(-1).memory.lastResult.status, 'ready');
  assert.equal(priceWrites, 0);
  nodes(render()).find(node => node.props.title === 'Confirmar').props.onPress();
  await settle();
  assert.equal(priceWrites, 1);
  newChat();
  const receptionId = '8ec91df1-d547-4f87-a36c-ac79f49f6579';
  let coversWritten = 0, receivedPhoto: any;
  const inventoryProduct = { source: 'reception' as const, id: receptionId, name: 'Café arábica', description: '', unit: 'Bolsa', code: '', brand: '', origin: '',
    salePrice: 220, photoCount: 3, photoVersion: receptionId, containerName: null, containerId: null, currency: 'Bs.', version: 'f'.repeat(64) };
  businessTools = { ...businessTools, inventoryTools: true, prepare: async (task, _selected, _page, _signal, attachment) => {
    if (task.kind === 'find_inventory') return { message: 'Un producto de Recepción.', inventoryProducts: [inventoryProduct] };
    receivedPhoto = attachment;
    return { message: 'Revisa la nueva portada.', coverPreview: { name: 'Café arábica', before: 'data:image/jpeg;base64,anterior', after: 'data:image/jpeg;base64,' + attachment?.base64 },
      write: { kind: 'edit_inventory', changes: [{ source: 'reception', id: receptionId, version: 'f'.repeat(64), patch: { useAttachedCover: true }, photoBase64: attachment?.base64 }] } };
  }, confirm: async () => { coversWritten++; return { message: 'Portada actualizada.' }; } };
  chatOverride = response({ kind: 'find_inventory', inventory: { source: 'reception', query: 'café' } });
  find('Mensaje al asistente').props.onChangeText('Busca el café en Recepción'); find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests.at(-1).inventoryTools, true);
  find('Recepción · Café arábica').props.onPress();
  find('Adjuntar archivo o foto').props.onPress();
  nodes(render()).find(node => node.type === 'Pressable' && node.props.children?.props?.children === 'Galería').props.onPress();
  await settle();
  chatOverride = response({ kind: 'edit_inventory', inventory: { edits: [{ source: 'reception', id: receptionId, patch: { useAttachedCover: true } }] } });
  find('Mensaje al asistente').props.onChangeText('Usa esta foto como portada'); find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests.at(-1).selectedInventory[0].source, 'reception');
  assert.equal(requests.at(-1).memory.lastInventory.products[0].id, receptionId);
  assert.equal(requests.at(-1).inventoryPhotoAvailable, true);
  assert.equal(receivedPhoto.base64, photo);
  assert.ok(find('Portada actual de Café arábica'));
  assert.ok(find('Nueva portada de Café arábica'));
  assert.equal(coversWritten, 0);
  nodes(render()).find(node => node.props.title === 'Confirmar').props.onPress();
  await settle();
  assert.equal(coversWritten, 1);
  assert.match(JSON.stringify(render()), /Portada actualizada/);

  // Dictation only fills the composer; the user's send button starts the request.
  newChat();
  const beforeVoice = requests.length;
  find('Dictar mensaje').props.onPress();
  await settle();
  assert.ok(voiceTarget);
  voiceTarget.onResult('Busca lámparas en Recepción');
  assert.equal(find('Mensaje al asistente').props.value, 'Busca lámparas en Recepción');
  assert.equal(requests.length, beforeVoice);

  // Header quick actions open the picker immediately, without a supplier form.
  fileImports = true;
  importResponse = { id: '', mode: 'purchase', sourceName: 'Proveedor.pdf', revision: 1, total: 0, included: 0,
    photos: 0, duplicateCount: 0, pending: 0, rows: [], issues: ['Elige destino'], complete: false, partial: false,
    nextPage: 1, saved: null, ready: false, page: 1, pageSize: 20, targetCurrency: 'Bs.',
    settings: { destination: null, supplierName: '', catalogName: 'Proveedor', currency: 'Bs.', receivedOn: '2026-12-15', categoryName: 'Importados', catalogId: null, pricing: null, mergeRepeated: false } };
  find('Compras: subir archivo').props.onPress();
  await settle(); await settle();
  assert.equal(pickedFiles, 1);
  assert.equal(importWrites, 0);
  assert.ok(nodes(render()).find(node => node.type === 'AssistantImportReader'));
  assert.equal(nodes(render()).find(node => node.type === 'AssistantImportReview').props.review.settings.destination, null);
  importResponse = { ...importResponse, complete: true, total: 1, photos: 1 };
  nodes(render()).find(node => node.type === 'AssistantImportReader').props.onFinished();
  await settle(); await settle();
  assert.match(JSON.stringify(render()), /Artículos, Mi catálogo o Recepción/);
  chatOverride = { text: 'Prepararé el registro en Recepción con sus lotes.', action: 'none', exportPdf: false, pricing: null,
    fileImport: { settings: { destination: 'reception', supplierName: 'Proveedor X' } } };
  find('Mensaje al asistente').props.onChangeText('En Recepción, el proveedor es Proveedor X');
  find('Enviar mensaje').props.onPress();
  await settle();
  const importRequest = requests.findLast(body => body.fileImports);
  assert.equal(importRequest.importId, importResponse.id);
  assert.equal(importRequest.memory.importId, importResponse.id);
  assert.equal(nodes(render()).find(node => node.type === 'AssistantImportReview').props.review.settings.destination, 'reception');
  assert.equal(importWrites, 0, 'Conversar modifica el borrador, no escribe el inventario.');
  importResponse = { ...importResponse, ready: true, issues: [] };
  await remount(); render(); await settle();
  nodes(render()).find(node => node.type === 'AssistantImportReview').props.onConfirm();
  await settle(); await settle();
  assert.equal(importWrites, 1);
  assert.match(JSON.stringify(render()), /Guardado confirmado/);
  assert.equal(notices.at(-1)?.title, 'Productos guardados');

  newChat();
  importResponse = { ...importResponse, id: '', complete: false, total: 0, photos: 0, saved: null, ready: false, nextPage: 1,
    settings: { ...importResponse.settings, destination: null, supplierName: '' } };
  find('Compras: subir archivo').props.onPress(); await settle(); await settle();
  const reader = () => nodes(render()).find(node => node.type === 'AssistantImportReader')!.props;
  reader().onStatus({ stage: 'reading', page: 2, pageCount: 15, completedPages: 1, total: 0 });
  assert.ok(nodes(render()).some(node => node.type === 'AssistantImportActivity'));
  nodes(render()).find(node => node.type === 'AssistantImportActivity')!.props.onMinimize();
  assert.ok(nodes(render()).some(node => node.type === 'AssistantImportReader'), 'Minimizar el indicador no cancela el lector.');
  assert.ok(!nodes(render()).some(node => node.type === 'AssistantImportActivity'));
  reader().onInterrupted({ cause: new TestApiError(0, 'La solicitud tardó demasiado.', 'TIMEOUT'),
    progress: { stage: 'reading', page: 2, pageCount: 15, completedPages: 1, total: 0 } });
  await settle(); await settle();
  const interrupted = nodes(render()).find(node => node.type === 'AssistantImportReview')!.props;
  assert.match(interrupted.notice.message, /página 2/);
  assert.match(interrupted.notice.title, /tardando/);
  assert.equal(interrupted.progress, 'Lectura interrumpida.');
  assert.equal(notices.at(-1)?.title, interrupted.notice.title, 'Recuperar el avance no borra la causa de la interrupción.');
  assert.ok(!nodes(render()).some(node => node.type === 'AssistantImportActivity'));
  interrupted.onRead(); await settle(); await settle();
  importResponse = { ...importResponse, complete: true, total: 1, included: 1, ready: true, settings: { ...importResponse.settings, destination: 'reception', supplierName: 'Proveedor X' } };
  reader().onFinished(); await settle(); await settle();
  assert.equal(notices.at(-1)?.title, 'Lectura completada');
  assert.match(notices.at(-1)!.message, /Todavía no se guardaron/);
  const writesBefore = importWrites, successesBefore = notices.filter(notice => notice.kind === 'success').length;
  loseConfirmation = true;
  nodes(render()).find(node => node.type === 'AssistantImportReview')!.props.onConfirm(); await settle(); await settle();
  assert.equal(importWrites, writesBefore + 1);
  const uncertain = nodes(render()).find(node => node.type === 'AssistantImportReview')!.props;
  assert.equal(uncertain.saveUncertain, true); assert.equal(notices.at(-1)?.title, 'Falta confirmar el guardado');
  assert.equal(notices.filter(notice => notice.kind === 'success').length, successesBefore, 'No se informa éxito con una respuesta incierta.');
  assert.equal(find('Enviar mensaje').props.disabled, true);
  uncertain.onConfirm(); await settle(); await settle();
  assert.equal(importWrites, writesBefore + 1, 'Verificar el envío incierto no crea otro registro.');
  assert.equal(notices.at(-1)?.title, 'Productos guardados');
  const attempts = requests.filter(body => body.operationId);
  assert.equal(attempts.at(-1).operationId, attempts.at(-2).operationId);

  stateful=true; historySync=false; businessTools=undefined; fileImports=false;
  pickedPhotos=[photo,photo]; chatOverride={text:'Revisa los datos antes de confirmar.',action:'product',exportPdf:false,pricing:null,product:{name:'Makawa MK-0070',price:90,purchasePrice:30}};
  await remount('company-new:stateful');
  find('Adjuntar archivo o foto').props.onPress();
  nodes(render()).find(node=>node.type==='Pressable' && node.props.children?.props?.children==='Galería').props.onPress();await settle();
  assert.ok(find('Foto 2 lista para enviar'));
  const readsBefore=productReads;
  find('Mensaje al asistente').props.onChangeText('Crea este producto con estas dos fotos.');find('Enviar mensaje').props.onPress();await settle();await settle();
  assert.equal(productReads,readsBefore+1);
  assert.equal(requests.findLast(body=>body.stateful)?.photos.length,2);
  assert.equal(productWrites,0);
  chatOverride={...chatOverride,product:{name:'Makawa corregido',price:120}};
  find('Mensaje al asistente').props.onChangeText('Mejor pon Makawa corregido y venta 120.');find('Enviar mensaje').props.onPress();await settle();await settle();
  assert.equal(productReads,readsBefore+1,'Corregir el borrador no consume otro escaneo.');
  loseProductResponse=true;
  nodes(render()).find(node=>node.props.title==='Confirmar').props.onPress();await settle();await settle();
  const submitted=requests.findLast(body=>body.operationId && !body.preview);
  assert.equal(submitted.price,120);assert.equal(submitted.purchasePrice,30);assert.equal(productWrites,1);
  assert.ok(nodes(render()).some(node=>node.props.title==='Verificar registro'));
  await remount();await settle();
  nodes(render()).find(node=>node.props.title==='Retomar producto').props.onPress();await settle();
  nodes(render()).find(node=>node.props.title==='Verificar registro').props.onPress();await settle();await settle();
  assert.equal(productWrites,1);
  assert.equal(requests.findLast(body=>body.operationId && !body.preview).operationId,submitted.operationId);
  assert.match(JSON.stringify(render()),/Producto registrado: Makawa corregido/);
  voiceState={preparing:true,listening:null,processing:false};
  assert.equal(nodes(render()).find(node=>node.type==='VoiceActivity')?.props.phase,'preparing');
  assert.equal(find('Enviar mensaje').props.disabled,true);
  voiceState={preparing:false,listening:'chat',processing:false};
  assert.equal(nodes(render()).find(node=>node.type==='VoiceActivity')?.props.phase,'listening');
  assert.equal(find('Terminar dictado del mensaje').props.accessibilityState.selected,true);
  voiceState={preparing:false,listening:null,processing:true};
  assert.equal(nodes(render()).find(node=>node.type==='VoiceActivity')?.props.phase,'processing','La transcripción sigue visible aunque no haya un campo escuchando.');
  voiceState={preparing:false,listening:null,processing:false};
  assert.equal(nodes(render()).find(node=>node.type==='VoiceActivity'),undefined);
});
