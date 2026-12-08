import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { supplierCatalogScope } from '../../apps/mobile/src/supplierCatalog/model';
import { initialSupplierCatalogState } from '../../apps/mobile/src/supplierCatalog/sync';
import type { SupplierCatalogContextValue } from '../../apps/mobile/src/supplierCatalog/SupplierCatalogProvider';
import type { SupplierCatalogOperation } from '../../apps/mobile/src/supplierCatalog/model';

interface Account { token: string | null; user: { id: number; businessId: number; role: 'admin' | 'seller' } | null }
type Element = { type: unknown; key?: string; props: Record<string, any> };
const administrator: Account = { token: 'token-A', user: { id: 7, businessId: 10, role: 'admin' } };
const operation: SupplierCatalogOperation = { id: 'operation-A', kind: 'save-supplier', expectedVersion: 0,
  supplier: { id: 'supplier-A', name: 'Proveedor de A', phone: '', email: '', contact: '', notes: '' } };

/** Render the real provider while retaining hook slots and callback dependencies across accounts. */
function app() {
  let account = administrator, cursor = 0, tree: Element, readOnly = false;
  const slots: any[] = [], layout: (() => void)[] = [];
  const navigation = Object.freeze({ type: 'UnrelatedNavigation', props: { draft: 'Cotización sin guardar' } });
  const refreshLicense = async () => {};
  const updateUser = () => {};
  const memo = (work: () => unknown, dependencies: unknown[]) => {
    const index = cursor++, previous = slots[index];
    if (!previous || previous.dependencies.length !== dependencies.length
      || dependencies.some((value, at) => !Object.is(value, previous.dependencies[at]))) {
      slots[index] = { dependencies, value: work() };
    }
    return slots[index].value;
  };
  const jsx = (type: unknown, props: Record<string, unknown>, key?: string): Element => ({ type, props, key });
  const modules: Record<string, unknown> = {
    react: {
      createContext: () => ({ Provider: 'CatalogContext' }), useContext: () => {},
      useRef(initial: unknown) { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index]; },
      useState(initial: unknown) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
        return [slots[index], (next: unknown) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
      },
      useMemo: memo,
      useCallback: (callback: () => unknown, dependencies: unknown[]) => memo(() => callback, dependencies),
      useLayoutEffect: (effect: () => void, dependencies: unknown[]) => memo(() => { layout.push(effect); return undefined; }, dependencies),
      useEffect() { throw new Error('The provider must leave controller side effects outside the navigation subtree.'); },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-native': { AppState: {} },
    'expo-network': { useNetworkState: () => ({ isConnected: true, isInternetReachable: true }) },
    '../context/AuthContext': { useAuth: () => ({ ...account, updateUser }) },
    '../context/LicenseContext': { useLicense: () => ({ license: { readOnly }, refresh: refreshLicense }) },
    '../lib/backend': { API_URL: 'https://catalog.test', IS_NOVALED: false },
    '../lib/api': { requestOnline: async () => ({ data: {} }) },
    './store': {}, './sync': { initialSupplierCatalogState }, './model': { supplierCatalogScope }, './client': {},
  };
  const exports: any = {};
  const source = readFileSync(new URL('../../apps/mobile/src/supplierCatalog/SupplierCatalogProvider.tsx', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; },
  });
  const render = () => {
    cursor = 0; tree = exports.SupplierCatalogProvider({ children: navigation });
    while (layout.length) layout.shift()!();
    return tree;
  };
  const controller = () => tree.props.children[1] as Element | '';
  const current = () => tree.props.value as SupplierCatalogContextValue;
  const bindEngine = () => {
    const host = controller(); assert.ok(host);
    const calls = { enqueue: [] as SupplierCatalogOperation[], discard: [] as string[], refresh: 0 };
    host.props.engineRef.current = { identity: host.props.identity, engine: {
      async enqueue(value: SupplierCatalogOperation) { calls.enqueue.push(value); },
      async enqueueBatch(values: SupplierCatalogOperation[]) { calls.enqueue.push(...values); },
      async discardOperation(id: string) { calls.discard.push(id); },
      async refresh() { calls.refresh++; },
    } };
    host.props.changed(host.props.scope, { ...initialSupplierCatalogState(), ready: true });
    render();
    return calls;
  };
  render();
  return { current, controller, bindEngine, tree: () => tree, navigation,
    readOnly(value: boolean) { readOnly = value; render(); },
    account(next: Account) { account = next; render(); } };
}

for (const change of [
  { name: 'cuenta y empresa', account: { token: 'token-B', user: { id: 8, businessId: 20, role: 'admin' } } as Account },
  { name: 'rol con el mismo token', account: { token: administrator.token, user: { ...administrator.user!, role: 'seller' } } as Account },
  { name: 'renovación del token', account: { ...administrator, token: 'token-A-renewed' } },
]) {
  test('un handler antiguo no escribe, descarta ni refresca después de cambiar ' + change.name, async () => {
    const screen = app(), previous = screen.bindEngine(), oldValue = screen.current();
    screen.account(change.account); const active = screen.bindEngine();
    assert.notEqual(screen.current().enqueue, oldValue.enqueue, 'Cada identidad necesita sus propios handlers.');
    await assert.rejects(oldValue.enqueue(operation), /Tu sesión cambió/);
    await assert.rejects(oldValue.enqueueBatch([operation]), /Tu sesión cambió/);
    await assert.rejects(oldValue.discardOperation('blocked-A'), /Tu sesión cambió/);
    await oldValue.refresh();
    assert.deepEqual(previous, { enqueue: [], discard: [], refresh: 0 });
    assert.deepEqual(active, { enqueue: [], discard: [], refresh: 0 });
  });
}

test('los handlers vigentes escriben y descartan únicamente en el engine de su identidad', async () => {
  const screen = app(), previous = screen.bindEngine();
  screen.account({ token: 'token-B', user: { id: 8, businessId: 20, role: 'admin' } });
  const active = screen.bindEngine();
  await screen.current().enqueue(operation); await screen.current().discardOperation('blocked-B'); await screen.current().refresh();
  assert.deepEqual(previous, { enqueue: [], discard: [], refresh: 0 });
  assert.deepEqual(active, { enqueue: [operation], discard: ['blocked-B'], refresh: 1 });
});

test('el proveedor entrega un lote únicamente al engine de la cuenta vigente', async () => {
  const screen = app(), calls = screen.bindEngine();
  await screen.current().enqueueBatch([operation, { ...operation, id: 'operation-B' }]);
  assert.deepEqual(calls.enqueue.map(value => value.id), ['operation-A', 'operation-B']);
});

test('un vendedor no puede escribir ni descartar aunque exista un engine con su identidad', async () => {
  const screen = app();
  screen.account({ ...administrator, user: { ...administrator.user!, role: 'seller' } });
  const active = screen.bindEngine();
  await assert.rejects(screen.current().enqueue(operation), /consulta/);
  await assert.rejects(screen.current().enqueueBatch([operation]), /consulta/);
  await assert.rejects(screen.current().discardOperation('blocked-A'), /no permite revisar/);
  assert.deepEqual(active, { enqueue: [], discard: [], refresh: 0 });
});

test('los handlers nuevos esperan su propio engine y no reutilizan el de la cuenta anterior', async () => {
  const screen = app(), previous = screen.bindEngine();
  screen.account({ token: 'token-B', user: { id: 8, businessId: 20, role: 'admin' } });
  await assert.rejects(screen.current().enqueue(operation), /Tu sesión cambió/);
  await assert.rejects(screen.current().discardOperation('blocked-A'), /Tu sesión cambió/);
  assert.deepEqual(previous, { enqueue: [], discard: [], refresh: 0 });
  const active = screen.bindEngine(); await screen.current().enqueue(operation);
  assert.deepEqual(active.enqueue, [operation]);
});

test('cerrar sesión invalida callbacks incluso antes de que el controller limpie su engine', async () => {
  const screen = app(), calls = screen.bindEngine(), previous = screen.current();
  screen.account({ token: null, user: null });
  assert.equal(screen.controller(), '');
  await assert.rejects(previous.enqueue(operation), /Tu sesión cambió/);
  await assert.rejects(previous.enqueueBatch([operation]), /Tu sesión cambió/);
  await assert.rejects(previous.discardOperation('blocked-A'), /Tu sesión cambió/);
  await previous.refresh();
  assert.deepEqual(calls, { enqueue: [], discard: [], refresh: 0 });
});

test('una licencia de consulta invalida handlers de escritura anteriores antes del efecto pasivo del engine', async () => {
  const screen = app(), calls = screen.bindEngine(), previous = screen.current();
  screen.readOnly(true);
  assert.equal(screen.current().canManage, false);
  await assert.rejects(previous.enqueue(operation), /consulta/); assert.equal(calls.enqueue.length, 0);
  await assert.rejects(previous.enqueueBatch([operation]), /consulta/); assert.equal(calls.enqueue.length, 0);
  screen.readOnly(false); await screen.current().enqueue(operation); assert.equal(calls.enqueue.length, 1);
});

test('cambiar cuenta, rol o token remonta sólo el controller y preserva el navegador con sus formularios', () => {
  const screen = app(), initial = screen.tree(), firstController = screen.controller(); assert.ok(firstController);
  for (const account of [
    { ...administrator, user: { ...administrator.user!, role: 'seller' as const } },
    { ...administrator, token: 'refreshed-token' },
    { token: 'token-B', user: { id: 9, businessId: 30, role: 'admin' as const } },
    { token: null, user: null },
  ]) {
    screen.account(account);
    const current = screen.tree();
    assert.equal(current.type, initial.type); assert.equal(current.key, initial.key);
    assert.equal(current.props.children[0], screen.navigation);
    const controller = screen.controller();
    if (controller) assert.notEqual(controller.key, firstController.key);
  }
});
