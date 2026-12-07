import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as model from '../../apps/mobile/src/supplierCatalog/ui/catalogFormModel';
import { catalogPriceMetrics } from '../../apps/api/src/contracts/catalogPricing';

function form(kind: 'SupplierEditor' | 'SupplierItemEditor', values: Record<string, unknown> = {}) {
  const state: unknown[] = [], cleanup: (() => void)[] = [];
  let cursor = 0, tree: any, closed = 0;
  const calls: any[] = [], notices: any[] = [];
  let persist: (input: unknown, version: number) => Promise<void> = async () => {};
  const jsx = (type: any, props: any) => typeof type === 'function' ? type(props) : ({ type, props });
  const modules: Record<string, unknown> = {
    react: {
      useMemo(work: () => unknown) { return work(); },
      useState(initial: any) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useRef(initial: any) { const index = cursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
      useEffect(effect: () => void | (() => void)) { const index = cursor++; if (index in state) return; state[index] = true; const stop = effect(); if (stop) cleanup.push(stop); },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { Pressable: 'Pressable', Text: 'Text', TextInput: 'TextInput', View: 'View', Switch: 'Switch', StyleSheet: { create: (value: any) => value } },
    '../ids': { createSupplierCatalogId: () => 'stable-uuid' },
    '../../components/FormModal': { FormModal: 'FormModal' }, '../../components/PrimaryButton': { PrimaryButton: 'PrimaryButton' },
    '../../lib/feedback': { feedback: { warning: (...args: any[]) => notices.push(args) } },
    '../../theme/ThemeContext': { useTheme: () => ({ colors: {} }) }, './catalogFormModel': model,
    '../../../../api/src/contracts/catalogPricing': { catalogPriceMetrics },
    '../../lib/format': { formatMoney: (amount: number, currency: string) => `${currency} ${amount}` },
  };
  const source = readFileSync(new URL('../../apps/mobile/src/supplierCatalog/ui/SupplierCatalogForms.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, Error, require: (key: string) => { assert.ok(key in modules, key); return modules[key]; } });
  const props = { allowed: true, catalog: { id: 'c', version: 7, currency: 'Bs.' }, ...values,
    onClose: () => { closed++; }, onSave: async (input: unknown, version: number) => { calls.push({ input, version }); await persist(input, version); } };
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children), ...nodes(node.props.footer)] : [];
  const input = (label: string) => { const node = nodes(tree).find(value => value.type === 'TextInput' && value.props.accessibilityLabel === label); assert.ok(node, label); return node.props; };
  const button = () => { const node = nodes(tree).find(value => value.type === 'PrimaryButton'); assert.ok(node); return node.props; };
  const render = () => { cursor = 0; tree = exports[kind](props); };
  render();
  return { calls, notices, props, render, input, button, closed: () => closed,
    requestDelete() {
      const control = nodes(tree).find(value => value.type === 'Pressable' && nodes(value).some(child => child.type === 'Text' && child.props.children === 'Eliminar artículo del catálogo'));
      assert.ok(control); control.props.onPress();
    },
    edit(label: string, value: string) { input(label).onChangeText(value); render(); },
    save() { button().onPress(); render(); },
    persistence(fn: typeof persist) { persist = fn; },
    unmount() { cleanup.forEach(stop => stop()); },
  };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('el formulario cierra únicamente después del guardado local y bloquea pulsaciones dobles', async () => {
  const screen = form('SupplierEditor'); screen.edit('Nombre del proveedor', 'Proveedor Uno');
  let resolve!: () => void; screen.persistence(() => new Promise<void>(done => { resolve = done; }));
  screen.save(); screen.save();
  assert.equal(screen.calls.length, 1); assert.equal(screen.closed(), 0); assert.equal(screen.button().loading, true);
  resolve(); await settle(); screen.render();
  assert.equal(screen.closed(), 1); assert.equal(screen.calls[0].version, 0);
});

test('un fallo al guardar conserva los datos y la identidad del artículo para reintentar', async () => {
  const screen = form('SupplierItemEditor');
  screen.edit('Nombre del artículo', 'Lámpara'); screen.edit('Código del proveedor (SKU)', '00045');
  screen.edit('Costo del proveedor (Bs.)', '0');
  screen.persistence(async () => { throw new Error('No se pudo escribir en este teléfono.'); });
  screen.save(); await settle(); screen.render();
  assert.equal(screen.closed(), 0); assert.equal(screen.input('Nombre del artículo').value, 'Lámpara');
  assert.match(screen.notices[0][1], /este teléfono/);
  screen.persistence(async () => {}); screen.save(); await settle();
  assert.equal(screen.calls.length, 2); assert.equal(screen.calls[0].input.id, screen.calls[1].input.id);
  assert.equal(screen.calls[1].input.supplierPrice, 0); assert.equal(screen.calls[1].input.salePrice, null);
  assert.equal(screen.calls[1].input.sku, '00045'); assert.equal(screen.calls[1].version, 7); assert.equal(screen.closed(), 1);
});

test('el formulario no guarda con el permiso retirado y no abre avisos tras desmontarse', async () => {
  const screen = form('SupplierEditor', { allowed: false }); screen.edit('Nombre del proveedor', 'Proveedor'); screen.save();
  assert.equal(screen.button().disabled, true); assert.equal(screen.calls.length, 0);
  screen.props.allowed = true; screen.render();
  let reject!: (error: Error) => void; screen.persistence(() => new Promise<void>((_resolve, fail) => { reject = fail; }));
  screen.save(); screen.unmount(); reject(new Error('Fallo tardío')); await settle();
  assert.equal(screen.notices.length, 0); assert.equal(screen.closed(), 0);
});

test('una confirmación o botón antiguo de un formulario cerrado no guarda ni elimina artículos', async () => {
  let deleted = 0;
  const screen = form('SupplierItemEditor', { item: { id: 'p', name: 'Lámpara', catalogId: 'c', sku: '', description: '', unit: 'Unidad', brand: '', origin: '', supplierPrice: 0, salePrice: 10 },
    onDelete: async () => { deleted++; } });
  const previousSave = screen.button().onPress; screen.requestDelete();
  const confirmDelete = screen.notices[0][2].find((action: any) => action.style === 'destructive').onPress;
  screen.unmount(); await confirmDelete(); previousSave(); await settle();
  assert.equal(screen.calls.length, 0); assert.equal(screen.closed(), 0); assert.equal(deleted, 0);
});
