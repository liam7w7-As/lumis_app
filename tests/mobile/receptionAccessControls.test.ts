import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { ReceptionModuleAccess, ReceptionModuleMember } from '../../apps/api/src/contracts/receptionModule';

class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}
const initialMembers: ReceptionModuleMember[] = [
  { accountId: 1, name: 'Administradora', username: 'admin', role: 'admin', enabled: true, access: 'admin' },
  { accountId: 2, name: 'Vendedora', username: 'vendedora', role: 'seller', enabled: true, access: 'none' },
];
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
type Request = { path: string; method: string; token: string; body?: { access: ReceptionModuleAccess } };
type Put = (accountId: number, access: ReceptionModuleAccess) => Promise<{ users: ReceptionModuleMember[] }>;

// Run both actual components with native primitives replaced by inspectable nodes.
function harness(options: {
  novaled?: boolean;
  members?: ReceptionModuleMember[];
  put?: Put;
  get?: () => Promise<{ users: ReceptionModuleMember[] }>;
  role?: 'admin' | 'seller';
} = {}) {
  const state: any[] = [];
  let cursor = 0, tree: any, effects: (() => void)[] = [];
  let remote = clone(options.members ?? initialMembers);
  let session = { token: 'company-session', user: { id: 1, businessId: 11, role: options.role ?? 'admin' } };
  let commercialReads = 0, creations = 0, refreshed = 0;
  const requests: Request[] = [], alerts: { title: string; message: string }[] = [];
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes)
    : node?.props ? [node, ...nodes(node.props.children)] : [];
  const jsx = (type: any, props: any) => typeof type === 'function' ? type(props) : { type, props };
  const modules: Record<string, unknown> = {
    react: {
      useState(initial: unknown) {
        const index = cursor++;
        if (!(index in state)) state[index] = initial;
        return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
      },
      useRef(initial: unknown) { const index = cursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
      useCallback(callback: unknown, deps: unknown[]) {
        const index = cursor++, previous = state[index];
        if (!previous || deps.length !== previous.deps.length || deps.some((entry, position) => entry !== previous.deps[position])) {
          state[index] = { callback, deps };
        }
        return state[index].callback;
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { Pressable: 'Pressable', Text: 'Text', TextInput: 'TextInput', View: 'View', StyleSheet: { create: (styles: unknown) => styles } },
    'expo-router': {
      useFocusEffect(callback: () => (() => void) | undefined) {
        const index = cursor++, previous = state[index];
        if (previous?.callback === callback) return;
        const next = { callback, cleanup: undefined as (() => void) | undefined };
        state[index] = next;
        effects.push(() => { previous?.cleanup?.(); next.cleanup = callback(); });
      },
    },
    '../lib/api': {
      ApiError,
      async requestOnline(path: string, input: { method?: string; token: string; body?: { access: ReceptionModuleAccess } }) {
        requests.push({ path, method: input.method ?? 'GET', token: input.token, body: input.body });
        assert.equal(options.novaled ?? false, false, 'Novaled must not call the Lumis module');
        if (!input.method || input.method === 'GET') return { data: options.get ? await options.get() : { users: clone(remote) } };
        assert.equal(input.method, 'PUT');
        const accountId = Number(path.split('/').at(-1));
        const access = input.body!.access;
        if (options.put) return { data: await options.put(accountId, access) };
        remote = remote.map(member => member.accountId === accountId ? { ...member, access } : member);
        return { data: { users: clone(remote) } };
      },
      api: {
        async users() { commercialReads++; return { users: remote.map(member => ({ ...member, id: member.accountId })) }; },
        async createUser(body: { name: string; username: string; password: string }, token: string) {
          assert.equal(token, session.token);
          creations++;
          const member: ReceptionModuleMember = {
            accountId: 20 + creations, name: body.name, username: body.username, role: 'seller', enabled: true, access: 'none',
          };
          remote.push(member);
          return { user: { id: member.accountId, name: member.name, username: member.username, role: 'seller', businessId: session.user.businessId } };
        },
      },
    },
    '../lib/backend': { IS_NOVALED: options.novaled ?? false },
    '../context/AuthContext': { useAuth: () => session },
    '../theme/ThemeContext': { useTheme: () => ({ colors: {} }) },
    '../lib/feedback': { feedback: { alert: (title: string, message: string) => alerts.push({ title, message }) } },
    './FormModal': { FormModal: 'FormModal' },
    './PrimaryButton': { PrimaryButton: 'PrimaryButton' },
  };
  function compile(file: string) {
    const source = readFileSync(new URL('../../apps/mobile/src/components/' + file, import.meta.url), 'utf8');
    const exports: any = {};
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    runInNewContext(outputText, { exports, Error, require(name: string) { assert.ok(name in modules, name); return modules[name]; } });
    return exports;
  }
  modules['./ReceptionAccessControls'] = compile('ReceptionAccessControls.tsx');
  const { TeamUsers } = compile('TeamUsers.tsx');
  function render() {
    cursor = 0;
    tree = TeamUsers({ onCreated: () => { refreshed++; } });
    const pending = effects; effects = [];
    pending.forEach(effect => effect());
  }
  const find = (type: string, label?: string) => {
    const node = nodes(tree).find(entry => entry.type === type && (!label || entry.props.accessibilityLabel === label));
    assert.ok(node, type + ' ' + label);
    return node.props;
  };
  render();
  return {
    requests, alerts, render,
    refocus() {
      const effect = state.find(entry => entry && typeof entry === 'object' && 'cleanup' in entry);
      effect?.cleanup?.();
      if (effect) effect.cleanup = effect.callback();
    },
    visible: () => tree !== null,
    commercialReads: () => commercialReads,
    creations: () => creations,
    refreshed: () => refreshed,
    texts: () => nodes(tree).filter(entry => entry.type === 'Text').map(entry => entry.props.children).flat(Infinity).join(' '),
    radios: () => nodes(tree).filter(entry => entry.props.accessibilityRole === 'radio'),
    radio: (label: string, name = 'Vendedora') => find('Pressable', `${label} en Recepción para ${name}`),
    async settle() { await new Promise<void>(resolve => setImmediate(resolve)); render(); },
    setMembers(members: ReceptionModuleMember[]) { remote = clone(members); },
    setSession(next: typeof session) { session = next; render(); },
    async create() {
      for (const [label, value] of [['Nombre del vendedor', 'Nueva'], ['Usuario del vendedor', 'nueva'], ['Contraseña del vendedor', 'test-only-12345']]) {
        find('TextInput', label).onChangeText(value);
      }
      render();
      await find('PrimaryButton').onPress();
      render();
    },
  };
}

test('el administrador carga permisos Lumis del servidor y los controles son solo para vendedores', async () => {
  const app = harness(); await app.settle();
  assert.equal(app.commercialReads(), 0);
  assert.deepEqual(app.requests.map(request => [request.path, request.method, request.token]), [
    ['/api/modules/recepcion/access', 'GET', 'company-session'],
  ]);
  assert.equal(app.radios().length, 3);
  assert.equal(app.radio('Sin acceso').accessibilityState.checked, true);
  assert.match(app.texts(), /Recepción · Acceso completo/);
  const seller = harness({ role: 'seller' }); await seller.settle();
  assert.equal(seller.visible(), false);
  assert.equal(seller.requests.length, 0);
});

test('un permiso no cambia mientras el servidor no confirma y los toques repetidos envían una sola escritura', async () => {
  let finish!: (result: { users: ReceptionModuleMember[] }) => void;
  const app = harness({ put: async () => new Promise(resolve => { finish = resolve; }) });
  await app.settle();
  const consultation = app.radio('Consulta'), design = app.radio('Diseño');
  consultation.onPress(); design.onPress(); app.render();
  assert.equal(app.requests.filter(request => request.method === 'PUT').length, 1);
  assert.equal(app.radio('Sin acceso').accessibilityState.checked, true);
  assert.equal(app.radio('Consulta').accessibilityState.disabled, true);
  assert.equal(app.alerts.length, 0);
  finish({ users: initialMembers.map(member => member.accountId === 2 ? { ...member, access: 'view' } : member) });
  await app.settle();
  assert.equal(app.radio('Consulta').accessibilityState.checked, true);
  assert.equal(app.radio('Consulta').accessibilityState.disabled, false);
  assert.equal(app.alerts[0].title, 'Acceso actualizado');
});

for (const failure of [new ApiError(0, 'No hay conexión.', 'NETWORK_ERROR'), new ApiError(403, 'Tu licencia venció.', 'LICENSE_EXPIRED')]) {
  test('un rechazo conserva la selección y muestra el error sin éxito: ' + failure.code, async () => {
    const app = harness({ put: async () => { throw failure; } }); await app.settle();
    app.radio('Diseño').onPress(); await app.settle();
    assert.equal(app.radio('Sin acceso').accessibilityState.checked, true);
    assert.equal(app.alerts.length, 1);
    assert.equal(app.alerts[0].title, 'No se pudo actualizar el acceso');
    assert.equal(app.alerts[0].message, failure.message);
    assert.deepEqual(app.requests.map(request => request.method), ['GET', 'PUT', 'GET']);
  });
}

test('revocar recarga los permisos y permite quitar el acceso de un usuario deshabilitado', async () => {
  const members = initialMembers.map(member => member.accountId === 2 ? { ...member, enabled: false, access: 'design' as const } : member);
  const app = harness({ members }); await app.settle();
  assert.match(app.texts(), /Deshabilitado/);
  assert.equal(app.radio('Consulta').disabled, true);
  assert.equal(app.radio('Sin acceso').disabled, false);
  app.radio('Sin acceso').onPress(); await app.settle();
  assert.equal(app.radio('Sin acceso').accessibilityState.checked, true);
  assert.deepEqual(app.requests.map(request => request.method), ['GET', 'PUT', 'GET']);
});

test('crear un vendedor vuelve a consultar la lista y conserva el permiso inicial sin acceso', async () => {
  const app = harness(); await app.settle();
  await app.create();
  assert.equal(app.creations(), 1);
  assert.equal(app.refreshed(), 1);
  assert.equal(app.radio('Sin acceso', 'Nueva').accessibilityState.checked, true);
  assert.deepEqual(app.requests.map(request => request.method), ['GET', 'GET']);
});

test('una respuesta tardía de otra cuenta no modifica los permisos de la sesión nueva', async () => {
  let finish!: (result: { users: ReceptionModuleMember[] }) => void;
  const app = harness({ put: async () => new Promise(resolve => { finish = resolve; }) }); await app.settle();
  app.radio('Consulta').onPress();
  app.setMembers([{ accountId: 7, name: 'Otro negocio', username: 'otro', role: 'admin', enabled: true, access: 'admin' }]);
  app.setSession({ token: 'different-session', user: { id: 7, businessId: 30, role: 'admin' } });
  await app.settle();
  finish({ users: initialMembers.map(member => member.accountId === 2 ? { ...member, access: 'view' } : member) });
  await app.settle();
  assert.match(app.texts(), /Otro negocio/);
  assert.equal(app.radios().length, 0);
  assert.equal(app.alerts.length, 0);
});

test('Novaled conserva el listado comercial y no solicita permisos de Recepción', async () => {
  const app = harness({ novaled: true }); await app.settle();
  assert.equal(app.commercialReads(), 1);
  assert.equal(app.requests.length, 0);
  assert.equal(app.radios().length, 0);
  await app.create();
  assert.equal(app.creations(), 1);
  assert.equal(app.commercialReads(), 2);
  assert.equal(app.requests.length, 0);
});

for (const status of [0, 404]) {
  test('red o servidor anterior conserva usuarios sin simular permisos: ' + status, async () => {
    const app = harness({ get: async () => { throw new ApiError(status, 'Permisos no disponibles.', status === 0 ? 'NETWORK_ERROR' : undefined); } });
    await app.settle();
    assert.equal(app.commercialReads(), 1);
    assert.match(app.texts(), /Vendedora/);
    assert.equal(app.radios().length, 0);
    assert.equal(app.alerts[0].title, 'Permisos de Recepción');
    assert.doesNotMatch(app.texts(), /Acceso completo/);
    assert.equal(app.requests.filter(request => request.method === 'PUT').length, 0);
  });
}

for (const status of [401, 403]) {
  test('una revocación no utiliza el listado comercial ni muestra miembros anteriores: ' + status, async () => {
    let revoked = false;
    const app = harness({ get: async () => {
      if (revoked) throw new ApiError(status, 'Tu acceso cambió.');
      return { users: clone(initialMembers) };
    } });
    await app.settle();
    assert.match(app.texts(), /Vendedora/);
    revoked = true;
    app.refocus(); await app.settle();
    assert.equal(app.commercialReads(), 0);
    assert.equal(app.radios().length, 0);
    assert.doesNotMatch(app.texts(), /Vendedora/);
    assert.equal(app.alerts[0].message, 'Tu acceso cambió.');
  });
}
