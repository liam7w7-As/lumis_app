import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createReceptionSync } from '../../apps/recepcion/src/lib/sync';
import { moduleCatalogScope } from '../../apps/mobile/src/receptionModule/session';

const settle = () => new Promise(resolve => setImmediate(resolve));
function integrated(options: { failRead?: boolean; novaled?: boolean } = {}) {
  const hooks: any[] = [], effects: (() => void)[] = [], cleanup: (() => void)[] = [], routes: string[] = [], calls: string[] = [];
  let cursor = 0, tree: any, failRead = options.failRead ?? false;
  let pending: any = { id: 'stored-preference', value: 'large' };
  const auth = { token: 'main-lumis-token', user: { id: 17, businessId: 9, role: 'admin' } };
  const session = { memberId: 55, businessId: 9, business: { nombre: 'Empresa actual', moneda: '$' },
    user: { name: 'Usuario Lumis', username: 'usuario' }, role: 'admin', textSize: 'normal', readOnly: false,
    permissions: { markArt: true, writeCatalog: true } };
  const module = { session, status: 'offline', refresh: async () => { calls.push('module-refresh'); } };
  const jsx = (type: any, props: any) => ({ type, props });
  const effect = (callback: () => void | (() => void), deps: unknown[]) => {
    const index = cursor++, previous = hooks[index];
    if (previous && deps.every((value, dep) => Object.is(value, previous[dep]))) return;
    hooks[index] = deps;
    effects.push(() => { cleanup[index]?.(); const stop = callback(); cleanup[index] = stop ?? (() => {}); });
  };
  const modules: Record<string, any> = {
    react: {
      useState(initial: any) { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial;
        return [hooks[index], (value: any) => { hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }]; },
      useRef(initial: any) { const index = cursor++; if (!(index in hooks)) hooks[index] = { current: initial }; return hooks[index]; },
      useMemo(fn: () => any, deps: unknown[]) { const index = cursor++, previous = hooks[index];
        if (!previous || !deps.every((value, dep) => Object.is(value, previous.deps[dep]))) hooks[index] = { deps, value: fn() }; return hooks[index].value; },
      useCallback(fn: any, deps: unknown[]) { return modules.react.useMemo(() => fn, deps); }, useEffect: effect, useLayoutEffect: effect,
    },
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-native': { ActivityIndicator: 'ActivityIndicator', Text: 'Text', View: 'View', StyleSheet: { create: (value: any) => value } },
    'expo-router': { router: { replace: (path: string) => routes.push(path) } }, 'expo-network': { useNetworkState: () => ({ isConnected: false, isInternetReachable: false }) },
    '../../../recepcion/src/context/ReceptionSessionProvider': { ReceptionSessionBridge: 'ReceptionSessionBridge' },
    '../../../recepcion/src/context/ReceptionCatalogProvider': { ReceptionCatalogProvider: 'ReceptionCatalogProvider' },
    '../../../recepcion/src/context/ReceptionVoiceProvider': { ReceptionVoiceProvider: 'ReceptionVoiceProvider' },
    '../../../recepcion/src/ui/ReceptionHost': { ReceptionHostProvider: 'ReceptionHostProvider' },
    '../../../recepcion/src/lib/sync': { createReceptionSync },
    '../../../recepcion/src/lib/sqlite': { openReceptionSyncStore: async () => {
      calls.push('open-preferences'); return { readPending: async (scope: string) => { calls.push(scope); if (failRead) throw new Error('SQLite temporal'); return pending; },
        writePending: async (_scope: string, value: any) => { pending = value; }, acknowledge: async () => { pending = null; } };
    } },
    './client': { createReceptionModuleClient: () => ({ session: async () => { calls.push('network-session'); return session; }, preferences: async () => { throw Error('No network offline'); } }) },
    './session': { moduleCatalogScope }, './catalogClient': { createReceptionCatalogClient: () => ({}), moduleAccessRevoked: () => false },
    './ReceptionModuleProvider': { useReceptionModule: () => module }, '../context/AuthContext': { useAuth: () => auth },
    '../lib/backend': { API_URL: 'https://api.example', IS_NOVALED: options.novaled ?? false }, '../lib/api': { mediaUrl: (value: unknown) => value, requestOnline() { throw Error('No network offline'); } },
    '../lib/remoteImage': { loadRemoteImage() { throw Error('No branded image in this test'); } },
    '../components/PrimaryButton': { PrimaryButton: 'PrimaryButton' }, '../theme/ThemeContext': { useTheme: () => ({ colors: {} }) },
  };
  const source = readFileSync(new URL('../../apps/mobile/src/receptionModule/IntegratedReceptionProvider.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports: any = {};
  runInNewContext(code, { exports, Error, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; } });
  const render = () => { cursor = 0; effects.length = 0; tree = exports.ReceptionEmbeddedDataProvider({ children: 'navigator' }); effects.forEach(run => run()); };
  render();
  return { calls, routes, auth, render, context: () => tree.props.value, recover() { failRead = false; }, unmount() { cleanup.forEach(fn => fn?.()); } };
}

test('preferencias integradas restauran pendientes offline y volver al dashboard conserva la sesión de Lumis', async () => {
  const screen = integrated(); await settle(); screen.render();
  assert.equal(screen.context().snapshot.user.textSize, 'large');
  await screen.context().changeTextSize('huge'); screen.render(); assert.equal(screen.context().snapshot.user.textSize, 'huge');
  await screen.context().logout(); assert.deepEqual(screen.routes, ['/dashboard']); assert.equal(screen.auth.token, 'main-lumis-token');
  assert.equal(screen.calls.includes('network-session'), false);
  assert.ok(screen.calls.some(value => value.includes('lumis-reception') && value.endsWith(':preferences')));
  screen.unmount();
});

test('fallo de lectura SQLite offline se informa y puede reintentarse sin una promesa rechazada sin manejar', async () => {
  const screen = integrated({ failRead: true }); await settle(); screen.render();
  assert.match(screen.context().notice, /preferencias/);
  await assert.rejects(screen.context().changeTextSize('huge'), /Espera/);
  screen.recover(); await screen.context().refresh(); screen.render(); await settle(); screen.render();
  assert.equal(screen.context().notice, null); assert.equal(screen.context().snapshot.user.textSize, 'large');
  assert.equal(screen.calls.filter(value => value === 'open-preferences').length, 2);
  screen.unmount();
});

test('Novaled App no abre preferencias ni adopta la identidad independiente de Recepción', async () => {
  const screen = integrated({ novaled: true }); await settle(); screen.render();
  assert.equal(screen.context().snapshot, null); assert.equal(screen.calls.includes('open-preferences'), false);
  screen.unmount();
});
