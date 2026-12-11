import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { assistantFirstName } from '../../apps/api/src/contracts/assistantChat';

test('una foto sola se puede enviar, pasa al hilo y sigue disponible en el siguiente mensaje', async () => {
  let cursor = 0;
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
      useEffect() {},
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
    '../lib/api': { requestOnline: async (_path: string, options: any) => {
      requests.push(JSON.parse(JSON.stringify(options.body)));
      return { data: { text: 'Veo la foto, Ana.', action: 'product', pricing: null, exportPdf: false } };
    } },
    '../supplierCatalog/ids': { createSupplierCatalogId: () => 'photo-1' }, './AppModal': { AppModal: 'AppModal' },
    './PrimaryButton': { PrimaryButton: 'PrimaryButton' },
  };
  const { outputText } = ts.transpileModule(readFileSync(new URL('../../apps/mobile/src/components/AssistantConversation.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, AbortController, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; } });
  const render = () => {
    cursor = 0;
    return exports.AssistantConversation({ visible: true, token: 'local', accountName: 'Ana Pérez' });
  };
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const find = (label: string) => nodes(render()).find(node => node.props.accessibilityLabel === label);
  const settle = () => new Promise(resolve => setImmediate(resolve));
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
  assert.equal(requests[1].photoBase64, photo);
  assert.equal(requests[1].turns.at(-1)?.text, 'Esa es');
});
