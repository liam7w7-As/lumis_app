import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as model from '../../apps/mobile/src/supplierCatalog/updates/model';
import type { CatalogUpdateRequest } from '../../apps/mobile/src/supplierCatalog/updates/coordinator';
import type { CatalogUpdateConfirmation } from '../../apps/mobile/src/supplierCatalog/updates/SupplierCatalogUpdateReview';
const settle = () => new Promise(resolve => setImmediate(resolve));
const old: model.UpdateItem = { id: 'old', catalogId: 'c', sku: '001', name: 'Café', description: '', unit: 'kg', brand: '', origin: '', supplierPrice: 10, salePrice: 20 };
function review(noSku = false) {
  const state: unknown[] = []; let cursor = 0, tree: any;
  const notices: any[][] = [], calls: CatalogUpdateConfirmation[] = [];
  let persist: (value: CatalogUpdateConfirmation) => Promise<void> = async () => {};
  const catalog = { id: 'c', supplierId: 's', name: 'Lista nueva', currency: 'Bs.', source: 'manual' as const, sourceName: '', version: 4, updatedAt: '' };
  const incoming = { ...old, id: 'incoming', sku: noSku ? '' : '001', supplierPrice: 12, salePrice: null };
  const request: CatalogUpdateRequest = { id: 'request', identity: 'owner', catalog: { ...catalog }, items: [{ ...old }], incoming: [incoming], source: { type: 'csv', name: 'nuevos.csv' } };
  const props = { request, catalog, items: [old], allowed: true, onClose: () => {}, onConfirm: async (value: CatalogUpdateConfirmation) => { calls.push(value); await persist(value); } };
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  const modules: Record<string, unknown> = {
    react: {
      useState(initial: any) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useRef(initial: unknown) { const index = cursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
      useLayoutEffect(effect: () => void, deps: unknown[]) { const index = cursor++, previous = state[index] as unknown[] | undefined;
        if (!previous || deps.some((value, at) => !Object.is(value, previous[at]))) { state[index] = deps; effect(); } },
      useMemo: (value: () => unknown) => value(), useEffect: () => {},
    }, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { Pressable: 'Pressable', Text: 'Text', TextInput: 'TextInput', View: 'View', StyleSheet: { create: (value: any) => value } },
    '@expo/vector-icons/Ionicons': { default: 'Icon', __esModule: true }, '../../components/FormModal': { FormModal: 'FormModal' }, '../../components/PrimaryButton': { PrimaryButton: 'PrimaryButton' },
    '../../theme/ThemeContext': { useTheme: () => ({ colors: { primary: '#6040ff' } }) }, '../../lib/feedback': { feedback: { error: (...args: any[]) => notices.push(args) } },
    '../../lib/format': { formatMoney: (value: number, symbol: string) => `${symbol} ${value}` },
    '../ui/catalogFormModel': { catalogSearchKey: (value: string) => value.toLowerCase() }, './model': model,
  };
  const source = readFileSync(new URL('../../apps/mobile/src/supplierCatalog/updates/SupplierCatalogUpdateReview.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, Error, require(name: string) { assert.ok(name in modules, name); return modules[name]; } });
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children), ...nodes(node.props.footer)] : [];
  const render = () => { cursor = 0; tree = exports.SupplierCatalogUpdateReview(props); };
  const find = (label: string) => { const node = nodes(tree).find(value => value.props.accessibilityLabel === label || value.type === 'PrimaryButton' && value.props.title === label); assert.ok(node, label); return node.props; };
  const press = (label: string) => { const control = find(label); assert.equal(!!control.disabled, false, label); control.onPress(); render(); };
  render();
  return { props, calls, notices, find, press, render, nodes: () => nodes(tree), persist: (value: typeof persist) => { persist = value; } };
}

test('la comparación exige decidir un posible duplicado sin código y vincula conservando el ID', async () => {
  const app = review(true); assert.equal(app.find('Confirmar actualización').disabled, true);
  app.press('Vincular Café'); app.press('Vincular con Café'); assert.equal(app.find('Confirmar actualización').disabled, false);
  app.press('Confirmar actualización'); await settle(); assert.equal(app.calls[0].items[0].id, 'old'); assert.equal(app.calls[0].items[0].salePrice, 20);
});

test('puede decidir Nuevo explícitamente y conserva ausentes salvo que el administrador lo marque', async () => {
  const app = review(true); app.press('Vincular Café'); app.press('Registrar como artículo nuevo');
  app.press('Confirmar actualización'); await settle(); app.render(); assert.equal(app.calls[0].items[0].id, 'incoming'); assert.deepEqual(app.calls[0].inactiveItemIds, []);
  app.press('Marcar los artículos ausentes como no disponibles'); app.press('Confirmar actualización'); await settle();
  assert.deepEqual(app.calls[1].inactiveItemIds, ['old']);
});

test('una versión nueva requiere actualizar comparación y consulta no puede confirmar', async () => {
  const app = review(); app.props.catalog.version = 5; app.render(); assert.equal(app.find('Confirmar actualización').disabled, true);
  app.press('Actualizar comparación'); assert.equal(app.find('Confirmar actualización').disabled, false);
  app.press('Confirmar actualización'); await settle(); assert.equal(app.calls[0].expectedVersion, 5);
  app.props.allowed = false; app.render(); assert.equal(app.find('Confirmar actualización').disabled, true);
});

test('el guardado espera confirmación local, bloquea pulsaciones duplicadas y conserva revisión si falla', async () => {
  const app = review(); let reject!: (error: Error) => void;
  app.persist(() => new Promise<void>((_done, fail) => { reject = fail; })); app.press('Confirmar actualización'); app.find('Confirmar actualización').onPress();
  assert.equal(app.calls.length, 1); assert.equal(app.find('Confirmar actualización').loading, true);
  reject(new Error('No se pudo escribir en este teléfono.')); await settle(); app.render();
  assert.match(app.notices[0][1], /este teléfono/); assert.equal(app.find('Confirmar actualización').disabled, false);
  app.persist(async () => {}); app.press('Confirmar actualización'); await settle(); assert.equal(app.calls.length, 2); assert.equal(app.calls[1].items[0].id, 'old');
});

test('dos mil productos se revisan en grupos de veinte y cambiar página o filtro vuelve al encabezado', () => {
  const app = review(); app.props.request.incoming = Array.from({ length: 2000 }, (_, index) => ({ ...old, id: `new-${index}`, sku: `N-${index}`, name: `Producto ${index}` })); app.render();
  const scrolls: any[] = []; app.nodes().find(node => node.type === 'FormModal').props.scrollRef.current = { scrollTo: (value: unknown) => scrolls.push(value) };
  app.nodes().find(node => node.type === 'View' && node.props.onLayout).props.onLayout({ nativeEvent: { layout: { y: 410 } } });
  app.press('Última página de comparación');
  assert.equal(scrolls.length, 1); assert.equal(scrolls[0].y, 410);
  const names = app.nodes().filter(node => node.type === 'Text' && typeof node.props.children === 'string' && /^Producto /.test(node.props.children));
  assert.equal(names.length, 20); assert.equal(names[0].props.children, 'Producto 1980');
  app.press('Conservar datos actuales cuando el campo importado esté vacío'); assert.equal(scrolls.length, 1);
  app.press('Ver nuevos'); assert.equal(scrolls.length, 2);
});
