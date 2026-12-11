import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { assistantFirstName } from '../../apps/api/src/contracts/assistantChat';
import type { AssistantBusinessTools } from '../../apps/mobile/src/components/AssistantConversation';

test('el asistente envía fotos y recupera el historial por cuenta con contexto corto', async t => {
  class TestApiError extends Error {
    constructor(readonly status: number, message: string, readonly code: string) { super(message); }
  }
  let businessTools: AssistantBusinessTools | undefined;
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
      { Platform: { OS: 'android' }, Keyboard: { dismiss() {} }, StyleSheet: { create: (styles: unknown) => styles } }),
    '@expo/vector-icons/Ionicons': { default: 'Icon', __esModule: true },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    'expo-document-picker': {},
    '../../../recepcion/src/lib/catalogPhoto': { pickCatalogPhoto: async () => photo },
    '../../../api/src/contracts/assistantChat': { assistantFirstName },
    '../theme/ThemeContext': { useTheme: () => ({ colors: { primary: '#7355ff' } }) },
    '../offline/runtime': { rememberAssistantProduct: async () => {} },
    '../lib/api': { ApiError: TestApiError, requestOnline: async (path: string, options: any) => {
      requests.push(JSON.parse(JSON.stringify(options.body)));
      if (path.endsWith('/product-sheet')) return { data: {} };
      if (path.endsWith('/products')) return { data: options.body.preview
        ? { state: 'review', name: 'Plafón', price: 12, candidates: [] }
        : { state: 'saved', product: { id: 1, name: 'Plafón' } } };
      if (options.body.businessTools) return { data: { text: 'Preparando la revisión.', action: 'none',
        task: { kind: 'change_prices', amount: 16 }, pricing: null, exportPdf: false } };
      return { data: { text: 'Veo la foto, Ana.', action: options.body.attachment === 'photo' ? 'product' : 'none', pricing: null, exportPdf: false } };
    } },
    '../supplierCatalog/ids': { createSupplierCatalogId: () => String(++id) }, './AppModal': { AppModal: 'AppModal' },
    './PrimaryButton': { PrimaryButton: 'PrimaryButton' },
  };
  const load = (path: string, imports: Record<string, unknown>): any => {
    const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } });
    const exports = {};
    runInNewContext(outputText, { exports, AbortController, require: (name: string) => { assert.ok(name in imports, name); return imports[name]; } });
    return exports;
  };
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  modules['../lib/assistantHistory'] = load('../../apps/mobile/src/lib/assistantHistory.ts', {
    'expo-sqlite': { openDatabaseAsync: async () => ({
      execAsync: async (sql: string) => sqlite.exec(sql),
      runAsync: async (sql: string, ...args: string[]) => sqlite.prepare(sql).run(...args),
      getFirstAsync: async (sql: string, ...args: string[]) => sqlite.prepare(sql).get(...args),
    }) },
  });
  const exports = load('../../apps/mobile/src/components/AssistantConversation.tsx', modules);
  const render = () => {
    cursor = 0;
    const tree = exports.AssistantConversation({ visible: true, token: 'local', historyScope: scope, accountName: 'Ana Pérez', businessTools, onThreadChange() {} });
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
  assert.ok(find('Foto lista para enviar'));
  assert.equal(find('Enviar mensaje').props.disabled, false);
  find('Enviar mensaje').props.onPress();
  await settle();
  assert.equal(requests[0].photoBase64, photo);
  assert.equal(requests[0].attachment, 'photo');
  assert.equal(requests[0].turns[0].text, 'Te envío esta foto.');
  assert.equal(find('Foto lista para enviar'), undefined);
  assert.ok(find('Foto enviada'));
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
  assert.equal(find('Foto enviada'), undefined);
  assert.match(JSON.stringify(render()), /Foto del producto/);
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
  assert.deepEqual(sent, [sent[0], sent[0]]);
  assert.match(JSON.stringify(render()), /Precio actualizado/);
});
