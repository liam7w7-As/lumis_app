import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { strToU8 } from 'fflate/browser';
import * as parser from '../../apps/mobile/src/supplierCatalog/import/parser';
import * as model from '../../apps/mobile/src/supplierCatalog/import/model';
import { SUPPLIER_CATALOG_LIMITS } from '../../apps/api/src/contracts/supplierCatalog';
import { CatalogUpdateCancelledError, isCatalogUpdateCancelled } from '../../apps/mobile/src/supplierCatalog/updates/coordinator';

function wizard(csv: string, platform = 'android') {
  const state: unknown[] = [], cleanups: (() => void)[] = [], calls: any[] = [], pickerOptions: any[] = [], deleted: string[] = [], read: string[] = [];
  let cursor = 0, tree: any, closed = 0, serial = 0;
  let persist: () => Promise<void> = async () => {};
  const bytes = strToU8(csv);
  const jsx = (type: any, props: any) => typeof type === 'function' ? type(props) : ({ type, props });
  const modules: Record<string, unknown> = {
    react: {
      useState(initial: any) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useRef(initial: any) { const index = cursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
      useLayoutEffect(effect: () => void, deps: unknown[]) { const index = cursor++, previous = state[index] as unknown[] | undefined;
        if (!previous || deps.some((value, at) => !Object.is(value, previous[at]))) { state[index] = deps; effect(); } },
      useMemo: (fn: () => unknown) => fn(),
      useEffect(fn: () => void | (() => void)) { const index = cursor++; if (index in state) return; state[index] = true; const cleanup = fn(); if (cleanup) cleanups.push(cleanup); },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { Platform: { OS: platform }, ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', Text: 'Text', TextInput: 'TextInput', View: 'View', StyleSheet: { create: (value: unknown) => value } },
    '@expo/vector-icons/Ionicons': { default: 'Icon', __esModule: true },
    'expo-document-picker': { getDocumentAsync: async (options: any) => {
      pickerOptions.push(options);
      return { canceled: false, assets: [{ name: 'proveedor.csv', uri: options.copyToCacheDirectory
        ? platform === 'android' ? 'cache://unscoped/provider.csv' : 'cache://scoped/provider.csv'
        : 'content://documents/provider.csv', size: bytes.length, mimeType: 'text/csv' }] };
    } },
    'expo-file-system': { Paths: { cache: { uri: 'cache://scoped/' } }, File: class {
      constructor(readonly uri: string) {} get size() { return bytes.length; }
      async bytes() { read.push(this.uri); if (this.uri.startsWith('cache://unscoped/')) throw new Error("Missing 'READ' permission for accessing the file."); return bytes; }
      delete() { deleted.push(this.uri); }
    } },
    'expo-crypto': { randomUUID: () => 'row-' + ++serial },
    '../../../../api/src/contracts/supplierCatalog': { SUPPLIER_CATALOG_LIMITS },
    '../../components/FormModal': { FormModal: 'FormModal' }, '../../components/PrimaryButton': { PrimaryButton: 'PrimaryButton' },
    '../../theme/ThemeContext': { useTheme: () => ({ colors: { primary: '#5b3df5', error: '#c33' } }) },
    './model': model, './parser': parser,
    '../updates/coordinator': { isCatalogUpdateCancelled },
  };
  const source = readFileSync(new URL('../../apps/mobile/src/supplierCatalog/import/SupplierCatalogImport.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } });
  const exports: any = {};
  runInNewContext(outputText, { exports, Error, require: (key: string) => { assert.ok(key in modules, key); return modules[key]; } });
  const props = { visible: true, catalog: { id: 'catalog', currency: 'Bs.', version: 3 }, disabled: false, existingItems: [],
    onClose: () => { closed++; }, onImport: async (items: any[], source: any) => { calls.push({ items, source }); await persist(); } };
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props
    ? node.type === 'FormModal' && !node.props.visible ? [] : [node, ...nodes(node.props.children), ...nodes(node.props.footer)] : [];
  const text = (node: any): string => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join(' ') : node?.props ? text(node.props.children) : '';
  const render = () => { cursor = 0; tree = exports.SupplierCatalogImport(props); };
  const button = (title: string) => { const node = nodes(tree).find(item => item.type === 'PrimaryButton' ? item.props.title === title : item.type === 'Pressable' && text(item) === title); assert.ok(node, title); return node.props; };
  render();
  return { props, calls, pickerOptions, deleted, read, render, button, closed: () => closed, nodes: () => nodes(tree),
    async pick() { button('Seleccionar Excel o CSV').onPress(); await settle(); render(); },
    press(title: string) { const result = button(title).onPress(); render(); return result; },
    persist(fn: typeof persist) { persist = fn; }, unmount() { cleanups.forEach(fn => fn()); },
  };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('el asistente pagina la revisión y conserva las filas/IDs después de un error local', async () => {
  const screen = wizard('Nombre;Código;Precio\n' + Array.from({ length: 45 }, (_, index) => `Artículo ${index};00${index};${index}`).join('\n'));
  await screen.pick(); screen.press('Revisar artículos');
  assert.equal(screen.nodes().filter(node => node.props.accessibilityRole === 'checkbox').length, 20);
  assert.equal(screen.nodes().filter(node => node.type === 'TextInput').length, 0);
  screen.persist(async () => { throw new Error('Sin espacio en el teléfono'); });
  await screen.press('Importar 45 artículos'); screen.render();
  assert.equal(screen.closed(), 0); assert.equal(screen.calls.length, 1);
  assert.equal(screen.calls[0].items[0].sku, '000'); assert.equal(screen.calls[0].items[0].supplierPrice, 0);
  screen.press('Siguiente'); screen.press('Siguiente');
  assert.equal(screen.nodes().filter(node => node.props.accessibilityRole === 'checkbox').length, 5);
  screen.persist(async () => {}); await screen.press('Importar 45 artículos'); screen.render();
  assert.equal(screen.closed(), 1);
  assert.deepEqual(screen.calls[0].items.map((item: any) => item.id), screen.calls[1].items.map((item: any) => item.id));
  assert.equal(screen.calls[1].source.type, 'csv');
  assert.equal(screen.calls[1].source.name, 'proveedor.csv');
});

test('no importa SKU repetidos y permite excluir la fila conflictiva antes de confirmar', async () => {
  const screen = wizard('Nombre;SKU;Precio\nUno;001;0\nDos;001;5');
  await screen.pick(); screen.press('Revisar artículos');
  assert.equal(screen.button('Importar 2 artículos').disabled, true);
  await screen.press('Importar 2 artículos'); assert.equal(screen.calls.length, 0);
  screen.press('Excluir las filas con errores');
  await screen.press('Importar 1 artículo');
  assert.equal(screen.calls.length, 1); assert.equal(screen.calls[0].items.length, 1); assert.equal(screen.calls[0].items[0].sku, '001');
});

test('bloquea doble confirmación, respeta permisos y no cierra una pantalla desmontada', async () => {
  const screen = wizard('Nombre;Precio\nUno;5'); await screen.pick(); screen.press('Revisar artículos');
  screen.props.disabled = true; screen.render(); await screen.press('Importar 1 artículo');
  assert.equal(screen.calls.length, 0);
  screen.props.disabled = false; screen.render();
  let finish!: () => void; screen.persist(() => new Promise<void>(resolve => { finish = resolve; }));
  const pending = screen.press('Importar 1 artículo');
  screen.press('Importar 1 artículo'); assert.equal(screen.calls.length, 1);
  assert.equal(screen.button('Importar 1 artículo').loading, true);
  screen.unmount(); finish(); await pending;
  assert.equal(screen.closed(), 0);
});

test('la revisión permite corregir nombre, marca, procedencia y precios antes del guardado local', async () => {
  const screen = wizard('Nombre;Precio\nAnterior;5'); await screen.pick(); screen.press('Revisar artículos');
  const edit = screen.nodes().find(node => node.props.accessibilityLabel === 'Editar fila 2');
  assert.ok(edit); edit.props.onPress(); screen.render();
  for (const [label, value] of [['Nombre del artículo', 'Lámpara'], ['Marca', 'Andes'], ['Procedencia', 'Bolivia'], ['Precio del proveedor', '0'], ['Precio de venta', '']] as const) {
    const input = screen.nodes().find(node => node.type === 'TextInput' && node.props.accessibilityLabel === label);
    assert.ok(input); input.props.onChangeText(value); screen.render();
  }
  screen.press('Aplicar cambios'); await screen.press('Importar 1 artículo');
  assert.equal(screen.calls[0].items[0].name, 'Lámpara');
  assert.equal(screen.calls[0].items[0].brand, 'Andes');
  assert.equal(screen.calls[0].items[0].origin, 'Bolivia');
  assert.equal(screen.calls[0].items[0].supplierPrice, 0);
  assert.equal(screen.calls[0].items[0].salePrice, null);
});

test('Android lee solo el documento autorizado por el selector y no borra el original; iOS limpia su copia', async () => {
  const android = wizard('Nombre;Precio\nUno;5'); await android.pick(); android.press('Revisar artículos');
  assert.equal(android.pickerOptions[0].copyToCacheDirectory, false);
  assert.deepEqual(android.read, ['content://documents/provider.csv']);
  android.unmount(); assert.deepEqual(android.deleted, []);
  const ios = wizard('Nombre;Precio\nUno;5', 'ios'); await ios.pick(); ios.press('Revisar artículos');
  assert.equal(ios.pickerOptions[0].copyToCacheDirectory, true);
  assert.deepEqual(ios.read, ['cache://scoped/provider.csv']);
  ios.unmount(); assert.deepEqual(ios.deleted, ['cache://scoped/provider.csv']);
});

test('un SKU ya guardado pasa a comparación y cancelarla conserva filas y unidades vacías', async () => {
  const screen = wizard('Nombre;SKU;Precio\nProducto;001;0');
  (screen.props.existingItems as any[]).push({ id: 'existing', catalogId: 'catalog', sku: '001' });
  await screen.pick(); screen.press('Revisar artículos'); assert.equal(screen.button('Importar 1 artículo').disabled, false);
  screen.persist(async () => { throw new CatalogUpdateCancelledError(); }); await screen.press('Importar 1 artículo'); screen.render();
  assert.equal(screen.closed(), 0); assert.equal(screen.calls[0].items[0].unit, '');
  assert.equal(screen.nodes().filter(node => node.props.accessibilityRole === 'checkbox').length, 1);
  assert.equal(screen.button('Importar 1 artículo').disabled, false);
});

test('cambiar página de una lista grande vuelve a sus filas sin mover el formulario al corregir valores', async () => {
  const screen = wizard('Nombre;Precio\n' + Array.from({ length: 45 }, (_, index) => `Artículo ${index};${index}`).join('\n'));
  await screen.pick(); screen.press('Revisar artículos'); const calls: any[] = [];
  screen.nodes().find(node => node.type === 'FormModal').props.scrollRef.current = { scrollTo: (value: unknown) => calls.push(value) };
  screen.nodes().find(node => node.type === 'View' && node.props.onLayout).props.onLayout({ nativeEvent: { layout: { y: 140 } } });
  screen.press('Siguiente'); assert.equal(calls.length, 1); assert.equal(calls[0].y, 140);
  const editor = screen.nodes().find(node => node.props.accessibilityLabel === 'Editar fila 22'); editor.props.onPress(); screen.render();
  const input = screen.nodes().find(node => node.props.accessibilityLabel === 'Nombre del artículo'); input.props.onChangeText('Cambio visible'); screen.render();
  assert.equal(calls.length, 1);
});

test('los callbacks anteriores del importador cerrado no abren el selector ni inician otra comparación', async () => {
  const picker = wizard('Nombre;Precio\nUno;1'), pickAgain = picker.button('Seleccionar Excel o CSV').onPress;
  picker.unmount(); await pickAgain(); assert.equal(picker.pickerOptions.length, 0);
  const screen = wizard('Nombre;Precio\nUno;1'); await screen.pick(); screen.press('Revisar artículos');
  const importAgain = screen.button('Importar 1 artículo').onPress; screen.unmount(); await importAgain(); assert.equal(screen.calls.length, 0);
});
