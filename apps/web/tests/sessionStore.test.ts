import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebApi } from '../src/lib/api';
import { createSessionStore } from '../src/lib/sessionStore';
import { workspacePolicy, type User, type CompanyLicense } from '../src/lib/models';
import { createSettingsForm } from '../src/lib/settingsForm';
const user: User = { id: 7, businessId: 21, name: 'Prueba', username: 'prueba', email: null, role: 'admin', themeMode: 'system' };
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

test('restaura por la API, no por datos locales, y solo cierra sesión tras confirmación del servidor', async () => {
  let signedIn = false, logoutFailure = false;
  const api = createWebApi(async (path, options) => {
    if (path === '/api/auth/login') { signedIn = true; assert.equal(JSON.parse(String(options?.body)).remember, true); return reply({ user }); }
    if (path === '/api/auth/logout') { if (logoutFailure) throw Error('Network'); signedIn = false; return reply({ ok: true }); }
    return signedIn ? reply({ user }) : reply({ error: 'Inicia sesión' }, 401);
  });
  const store = createSessionStore(api);
  await store.refresh(); assert.equal(store.getSnapshot().status, 'guest');
  await store.login(' prueba ', 'password', true); assert.equal(store.getSnapshot().user?.businessId, 21);
  const restored = createSessionStore(api); await restored.refresh(); assert.equal(restored.getSnapshot().user?.id, 7);
  logoutFailure = true; await assert.rejects(store.logout()); assert.equal(store.getSnapshot().status, 'ready');
  logoutFailure = false; await store.logout(); assert.equal(store.getSnapshot().user, null); await restored.refresh(); assert.equal(restored.getSnapshot().status, 'guest');
});

test('una respuesta anterior al logout o al cambio de cuenta no restaura datos privados', async () => {
  let resolve: (value: Response) => void = () => {};
  const api = createWebApi(async path => path === '/api/auth/me' ? new Promise<Response>(done => { resolve = done; }) : reply({ ok: true }));
  const store = createSessionStore(api), first = store.refresh();
  await store.logout(); resolve(reply({ user })); await first;
  assert.equal(store.getSnapshot().user, null); assert.equal(store.getSnapshot().status, 'guest');
});

test('los errores de una cuenta vieja y sus escrituras en cola no afectan a otra cuenta', async () => {
  let resolve: (value: Response) => void = () => {}, calls = 0, notifications = 0;
  const api = createWebApi(async () => { calls++; return new Promise<Response>(done => { resolve = done; }); });
  api.subscribeErrors(() => { notifications++; }); api.changeSession(7);
  const pending = api.request('/api/business', { accountId: 7 });
  api.changeSession(9); resolve(reply({ error: 'Expired' }, 401)); await assert.rejects(pending);
  assert.equal(notifications, 0);
  await assert.rejects(api.request('/api/business', { method: 'PUT', accountId: 7, body: { nombre: 'Old account' } }), { code: 'SESSION_CHANGED' });
  assert.equal(calls, 1);
});

test('no confunde fallo de conexión con credenciales inválidas', async () => {
  const store = createSessionStore(createWebApi(async () => { throw Error('offline'); }));
  await store.refresh(); assert.equal(store.getSnapshot().status, 'unavailable'); assert.equal(store.getSnapshot().user, null);
});

test('los permisos dependen del rol y del estado del plan; la gestión de acceso sigue disponible en consulta', () => {
  const license = { state: 'active', readOnly: false, hasSeat: true, features: { brandColors: false }, users: { enabled: 1, limit: 2 } } as CompanyLicense;
  assert.deepEqual(workspacePolicy(user, license), { admin: true, writable: true, company: true, color: false, users: true, receptionAccess: true });
  const seller = workspacePolicy({ ...user, role: 'seller' }, license); assert.equal(seller.company, false); assert.equal(seller.receptionAccess, false);
  for (const plan of [null, { ...license, readOnly: true }, { ...license, state: 'expired' as const }, { ...license, hasSeat: false }]) {
    const policy = workspacePolicy(user, plan); assert.equal(policy.writable, false); assert.equal(policy.receptionAccess, true);
  }
  assert.equal(workspacePolicy(user, license, 'No verificado').writable, false);
  assert.equal(workspacePolicy(user, { ...license, users: { enabled: 2, limit: 2 } }).users, false);
});

test('el guardado al salir del campo conserva texto nuevo y serializa cambios de distintos campos', async () => {
  const initial = { nombre: 'Empresa', email: '', telefono: '', nit: '', moneda: 'Bs.', redes_sociales: '', website: '', direccion: '', ciudad: '', color_primario: '#5842f4' };
  const form = createSettingsForm(initial), writes: string[] = [];
  form.setWriter(async (key, value) => { writes.push(key + ':' + value); return value ?? ''; });
  form.change('nombre', 'Empresa nueva'); form.change('ciudad', 'La Paz');
  await Promise.all([form.save('nombre'), form.save('ciudad')]); assert.deepEqual(writes, ['nombre:Empresa nueva', 'ciudad:La Paz']);
  form.change('telefono', '123'); form.reset({ ...initial, nombre: 'Empresa nueva' }); assert.equal(form.value('telefono'), '123');
  form.change('nombre', ''); assert.equal(await form.save('nombre'), false); assert.equal(form.getSnapshot().states.nombre?.status, 'error');
});
