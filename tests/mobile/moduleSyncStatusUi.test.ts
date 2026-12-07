import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { combineSyncStatus, retrySyncModules } from '../../apps/mobile/src/offline/moduleStatus';

const settle = () => new Promise(resolve => setImmediate(resolve));
function screen(novaled = false) {
  let commercial = { online: true, pending: 0, syncing: false, preparing: false, errors: 0 };
  let reception = { pendingCount: 1, syncing: false, error: null, lastSyncAt: null };
  let supplier = { pendingCount: 2, syncing: false, error: null, lastSyncAt: null };
  let granted = true, cursor = 0, fail: ((error: Error) => void) | null = null;
  const hooks: any[] = [], cleanups: (() => void)[] = [], retries: string[] = [], feedback: string[] = [];
  let notice: any;
  const jsx = (type: unknown, props: unknown, key?: string) => ({ type, props, key });
  const modules: Record<string, unknown> = {
    react: {
      useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
      useRef: (initial: unknown) => { const at = cursor++; hooks[at] ??= { current: initial }; return hooks[at]; },
      useState: (initial: unknown) => { const at = cursor++; if (!(at in hooks)) hooks[at] = initial; return [hooks[at], (next: unknown) => { hooks[at] = next; }]; },
      useEffect: (effect: () => (() => void) | void) => { const at = cursor++; if (!(at in hooks)) { hooks[at] = true; const cleanup = effect(); if (cleanup) cleanups.push(cleanup); } },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { ActivityIndicator: 'Spinner', Keyboard: { dismiss() {} }, Pressable: 'Button', Text: 'Text', View: 'View', StyleSheet: { create: (value: unknown) => value } },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Icon' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    'expo-router': { router: { push() {} } },
    '../theme/ThemeContext': { useTheme: () => ({ colors: {} }) },
    '../context/AuthContext': { useAuth: () => ({ token: 'token-A', user: { id: 1, businessId: 2, role: 'admin' } }) },
    '../../../recepcion/src/context/ReceptionCatalogProvider': { useReceptionCatalog: () => ({ ...reception, refresh: async () => { retries.push('reception'); } }) },
    '../receptionModule/ReceptionModuleProvider': { useReceptionModule: () => ({ session: granted ? {} : null, refresh: async () => { retries.push('profile'); } }) },
    '../supplierCatalog/SupplierCatalogProvider': { useSupplierCatalog: () => ({ ...supplier, refresh: async () => { retries.push('catalog'); } }) },
    '../offline/moduleStatus': { combineSyncStatus, retrySyncModules },
    '../lib/feedback': { feedback: { error: (title: string) => feedback.push(title) } },
    '../lib/backend': { IS_NOVALED: novaled }, '../lib/clientEmail': { parseClientEmail: () => ({ ok: true }) },
    '../offline/clientEmailRepair': { canRepairClientEmail: () => false },
    '../offline/runtime': { subscribeOffline() {}, offlineSnapshot: () => commercial, offlineOperations: () => [],
      retryOffline: async () => { retries.push('commercial'); await new Promise<void>((_resolve, reject) => { fail = reject; }); },
      repairOfflineClientEmail() {}, resolveOfflineConflict() {} },
    './AnimatedInput': { AnimatedInput: 'Input' }, './FormModal': { FormModal: 'Modal' }, './PrimaryButton': { PrimaryButton: 'Primary' },
  };
  const exports: any = {};
  const source = readFileSync(new URL('../../apps/mobile/src/components/OfflineStatus.tsx', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText,
    { exports, require: (key: string) => { assert.ok(key in modules, key); return modules[key]; } });
  const all = (tree: any): any[] => Array.isArray(tree) ? tree.flatMap(all) : tree?.props ? [tree, ...all(tree.props.children)] : [];
  const render = () => {
    const wrapper = exports.OfflineStatus();
    if (!wrapper) return { wrapper, tree: null, nodes: [] as any[] };
    cursor = 0; notice = wrapper.type(wrapper.props);
    return { wrapper, tree: notice, nodes: all(notice) };
  };
  return { render, retries, feedback, unmount: () => cleanups.forEach(cleanup => cleanup()),
    fail: () => { assert.ok(fail); fail(new Error('Respuesta de sesión anterior')); },
    revoke: () => { granted = false; }, clear: () => { reception = { ...reception, pendingCount: 0 }; supplier = { ...supplier, pendingCount: 0 }; },
    offline: () => { commercial = { ...commercial, online: false }; } };
}

test('el modal global muestra pendientes de ambos módulos y reintenta todas las colas sin doble envío', async () => {
  const app = screen(); let rendered = app.render();
  assert.equal(rendered.wrapper.props.status.pending, 3);
  rendered.nodes.find(node => node.props.accessibilityLabel?.includes('Ver sincronización')).props.onPress();
  rendered = app.render(); const modal = rendered.nodes.find(node => node.type === 'Modal');
  assert.equal(modal.props.visible, true);
  const text = rendered.nodes.filter(node => node.type === 'Text').map(node => JSON.stringify(node.props.children)).join(' ');
  assert.match(text, /Recepción/); assert.match(text, /Mi catálogo/);
  modal.props.footer.props.onPress(); modal.props.footer.props.onPress(); await settle();
  assert.deepEqual(app.retries, ['commercial', 'catalog', 'profile', 'reception']);
  app.unmount(); app.fail(); await settle();
  assert.deepEqual(app.feedback, [], 'an old retry cannot display an error in a new account');
});

test('revocar Recepción oculta su cola; confirmar todas oculta el icono; Novaled no mezcla módulos Lumis', () => {
  const app = screen(); app.revoke(); assert.equal(app.render().wrapper.props.status.pending, 2);
  app.clear(); assert.equal(app.render().wrapper, null);
  app.offline(); assert.equal(app.render().wrapper.props.status.pending, 0);
  assert.equal(screen(true).render().wrapper, null);
});
