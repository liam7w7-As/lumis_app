import assert from 'node:assert/strict';
import test from 'node:test';
import { createReceptionModuleClient, type ReceptionModuleSession } from '../../apps/mobile/src/receptionModule/client';
import { createReceptionModuleSession, moduleCacheKey, moduleCatalogScope, type ModuleIdentity } from '../../apps/mobile/src/receptionModule/session';

const identity: ModuleIdentity = { apiUrl: 'https://example.test', accountId: 17, businessId: 4, role: 'admin' };
const clock = Date.parse('2026-12-07T18:00:00Z');
const session = (patch: Partial<ReceptionModuleSession> = {}): ReceptionModuleSession => ({
  version: 1, source: 'lumis', accountId: 17, businessId: 4, memberId: 55, role: 'admin',
  user: { name: 'Admin', username: 'admin', role: 'admin' },
  business: { id: 4, nombre: 'Empresa', color_primario: '#5C3BFE', moneda: 'Bs.', logo_url: '/uploads/logo.png', sello_url: null },
  themeMode: 'dark', textSize: 'normal', readOnly: false,
  permissions: { readCatalog: true, writeCatalog: true, viewCosts: true, markArt: true, manageAccess: true, scan: false },
  license: { plan: 'pro', state: 'active', expiresAt: '2027-01-07T04:00:00Z' },
  expiresAt: '2026-12-14T18:00:00Z', ...patch,
});
const networkError = (status = 0, code = 'NETWORK_ERROR') => Object.assign(new Error('No disponible'), { status, code });
function fixture() {
  let raw: string | null = null;
  let current = session();
  let failure: Error | null = null;
  let now = clock;
  const io = {
    read: async () => raw,
    write: async (value: string) => { raw = value; },
    remove: async () => { raw = null; },
    fetchSession: async () => { if (failure) throw failure; return current; },
    now: () => now,
  };
  return {
    io, raw: () => raw, fail: (value: Error | null) => { failure = value; },
    response: (value: ReceptionModuleSession) => { current = value; },
    time: (value: number) => { now = value; }, corrupt: (value: string) => { raw = value; },
    create: (scope = identity) => createReceptionModuleSession(scope, io),
  };
}

test('el cliente integrado usa una sola sesión y el transporte directo para todas sus rutas', async () => {
  const requests: { path: string; token: string; method?: string; body?: unknown }[] = [];
  const api = createReceptionModuleClient(async <T>(path: string, options: { token: string; method?: string; body?: unknown }) => {
    requests.push({ path, ...options });
    return { data: { session: session(), users: [] } as T };
  }, 'main-session-token');
  await api.session(); await api.preferences('large'); await api.members(); await api.access(29, 'view');
  assert.deepEqual(requests.map(request => request.path), [
    '/api/modules/recepcion/session', '/api/modules/recepcion/preferences', '/api/modules/recepcion/access', '/api/modules/recepcion/access/29',
  ]);
  assert.ok(requests.every(request => request.token === 'main-session-token'));
  assert.deepEqual(requests[3].body, { access: 'view' });
});

test('el caché se separa por servidor, empresa, cuenta, rol y miembro de Recepción', () => {
  const key = moduleCacheKey(identity);
  for (const patch of [{ apiUrl: 'https://other.test' }, { businessId: 5 }, { accountId: 18 }, { role: 'seller' as const }])
    assert.notEqual(moduleCacheKey({ ...identity, ...patch }), key);
  assert.equal(moduleCacheKey({ ...identity, apiUrl: identity.apiUrl + '/' }), key);
  assert.notEqual(moduleCatalogScope(identity, session()), moduleCatalogScope(identity, session({ memberId: 17 })));
  assert.notEqual(moduleCatalogScope(identity, session()), moduleCatalogScope(identity, session({ role: 'designer' })));
});

test('se restaura offline después de verificar el acceso una vez; no se duplica el token', async () => {
  const f = fixture();
  await f.create().refresh();
  assert.ok(f.raw());
  assert.ok(!f.raw()!.includes('token'));
  f.fail(networkError());
  const reopened = f.create();
  await reopened.refresh();
  assert.equal(reopened.getSnapshot().status, 'offline');
  assert.equal(reopened.getSnapshot().session?.memberId, 55);
  assert.equal(reopened.getSnapshot().session?.permissions.writeCatalog, true);
});

test('otro usuario, empresa o rol nunca recupera permisos del mismo caché', async () => {
  const f = fixture(); await f.create().refresh(); f.fail(networkError());
  for (const patch of [{ accountId: 18 }, { businessId: 9 }, { role: 'seller' as const }, { apiUrl: 'https://other.test' }]) {
    const other = f.create({ ...identity, ...patch }); await other.refresh();
    assert.equal(other.getSnapshot().session, null);
  }
  f.corrupt('{broken');
  const corrupt = f.create(); await corrupt.refresh();
  assert.equal(corrupt.getSnapshot().session, null);
});

test('un perfil de vendedor malformado no puede elevar los permisos del catálogo', async () => {
  const f = fixture(), seller = { ...identity, role: 'seller' as const };
  f.response(session({ role: 'viewer', user: { name: 'Vendedor', username: 'ventas', role: 'seller' },
    permissions: { readCatalog: true, writeCatalog: false, viewCosts: false, markArt: false, manageAccess: false, scan: false } }));
  await f.create(seller).refresh();
  const original = f.raw()!;
  for (const capability of ['writeCatalog', 'viewCosts', 'markArt', 'manageAccess', 'scan']) {
    const profile = JSON.parse(original); profile.session.permissions[capability] = true;
    f.corrupt(JSON.stringify(profile)); f.fail(networkError());
    const poisoned = f.create(seller); await poisoned.refresh();
    assert.equal(poisoned.getSnapshot().session, null, capability);
  }
});

test('el vencimiento de la sesión impide extender el acceso desde disco', async () => {
  const f = fixture(); await f.create().refresh();
  f.time(Date.parse(session().expiresAt)); f.fail(networkError());
  const old = f.create(); await old.refresh();
  assert.equal(old.getSnapshot().session, null);
});

test('la sesión y la licencia se cierran al cumplir su plazo sin esperar otro sondeo HTTP', async () => {
  const f = fixture(), store = f.create();
  f.response(session({ license: { plan: 'pro', state: 'active', expiresAt: '2026-12-08T04:00:00Z' } }));
  await store.refresh();
  f.time(Date.parse('2026-12-08T04:00:00Z')); store.checkExpiry();
  assert.equal(store.getSnapshot().session?.readOnly, true);
  f.time(Date.parse(session().expiresAt)); store.checkExpiry();
  assert.equal(store.getSnapshot().session, null); assert.equal(store.getSnapshot().status, 'expired');
});

test('al vencer la licencia offline se conserva consulta y se bloquean escrituras', async () => {
  const f = fixture();
  f.response(session({ license: { plan: 'pro', state: 'active', expiresAt: '2026-12-08T04:00:00Z' } }));
  await f.create().refresh(); f.time(Date.parse('2026-12-09T04:00:00Z')); f.fail(networkError());
  const expired = f.create(); await expired.refresh();
  const value = expired.getSnapshot().session!;
  assert.ok(value); assert.equal(value.readOnly, true);
  assert.equal(value.permissions.readCatalog, true); assert.equal(value.permissions.writeCatalog, false);
  assert.equal(value.permissions.markArt, false); assert.equal(value.permissions.scan, false);
  assert.equal(value.permissions.manageAccess, true, 'La licencia vencida no impide revocar el acceso de un vendedor.');
});

for (const failure of [networkError(401, 'UNAUTHORIZED'), networkError(403, 'RECEPTION_ACCESS_DENIED')]) {
  test('una revocación remota borra el acceso recordado: ' + failure.code, async () => {
    const f = fixture(), store = f.create(); await store.refresh();
    f.fail(failure); await store.refresh();
    assert.equal(store.getSnapshot().session, null); assert.equal(store.getSnapshot().status, 'denied');
    assert.equal(f.raw(), null);
    f.fail(networkError()); const reopened = f.create(); await reopened.refresh();
    assert.equal(reopened.getSnapshot().session, null);
  });
}

test('un 403 de licencia no se confunde con revocación ni borra la sesión offline', async () => {
  const f = fixture(), store = f.create(); await store.refresh();
  f.fail(networkError(403, 'LICENSE_EXPIRED')); await store.refresh();
  assert.equal(store.getSnapshot().session?.readOnly, true);
  assert.equal(store.getSnapshot().session?.permissions.manageAccess, true);
  assert.ok(f.raw()); assert.notEqual(store.getSnapshot().status, 'denied');
  f.fail(networkError()); const reopened = f.create(); await reopened.refresh();
  assert.equal(reopened.getSnapshot().session?.readOnly, true);
});

test('una respuesta pendiente no puede reactivar una sesión cerrada o escribir en su caché', async () => {
  let complete!: (value: ReceptionModuleSession) => void;
  let writes = 0;
  const store = createReceptionModuleSession(identity, {
    read: async () => null, remove: async () => {}, write: async () => { writes++; }, now: () => clock,
    fetchSession: () => new Promise(resolve => { complete = resolve; }),
  });
  const pending = store.refresh();
  await new Promise<void>(resolve => setImmediate(resolve));
  store.dispose(); complete(session()); await pending;
  assert.equal(store.getSnapshot().session, null); assert.equal(writes, 0);
});

test('los sondeos simultáneos se comparten y no cambian datos por errores transitorios', async () => {
  const f = fixture(), store = f.create();
  const first = store.refresh(), second = store.refresh();
  assert.equal(first, second); await first;
  f.fail(networkError(503, 'SERVER_ERROR')); await store.refresh();
  assert.equal(store.getSnapshot().session?.business.nombre, 'Empresa');
  assert.equal(store.getSnapshot().status, 'offline');
});

test('una limpieza y reanudación de React no adopta la respuesta de la suscripción anterior', async () => {
  const pending: ((value: ReceptionModuleSession) => void)[] = [];
  const store = createReceptionModuleSession(identity, {
    read: async () => null, remove: async () => {}, write: async () => {}, now: () => clock,
    fetchSession: () => new Promise(resolve => { pending.push(resolve); }),
  });
  const old = store.refresh(); await new Promise<void>(resolve => setImmediate(resolve));
  store.dispose(); store.resume();
  const fresh = store.refresh(); await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(pending.length, 2);
  pending[1](session({ textSize: 'large' })); await fresh;
  pending[0](session({ textSize: 'small' })); await old;
  assert.equal(store.getSnapshot().session?.textSize, 'large');
});
