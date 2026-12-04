import assert from 'node:assert/strict';
import test from 'node:test';
import { createReceptionSync, type PendingTextSize, type ReceptionSyncStore } from '../../apps/recepcion/src/lib/sync';
import type { ReceptionUser, TextSize } from '../../apps/recepcion/src/lib/types';

const user: ReceptionUser = {
  id: 5, businessId: 12, name: 'Ana', username: 'ana', businessName: 'Empresa',
  role: 'admin', textSize: 'normal',
};
const scope = JSON.stringify(['https://lumis.novaledbolivia.com', user.businessId, user.id]);

function storeFixture() {
  const rows = new Map<string, PendingTextSize>();
  const store: ReceptionSyncStore = {
    async readPending(key) { return rows.get(key) ?? null; },
    async writePending(key, pending) { rows.set(key, pending); },
    async acknowledge(key, id) { if (rows.get(key)?.id === id) rows.delete(key); },
  };
  return { rows, store };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('Recepción conserva la preferencia sin conexión y la envía al reabrir y reconectar', async () => {
  const { store, rows } = storeFixture();
  const sent: TextSize[] = [];
  const options = {
    scope, initialUser: user, store, me: async () => user,
    saveTextSize: async (textSize: TextSize) => {
      sent.push(textSize);
      return { ...user, role: 'designer' as const, textSize };
    },
  };
  const offline = createReceptionSync(options);
  await offline.initialize();
  await offline.setTextSize('large');
  assert.equal(offline.snapshot().status, 'offline');
  assert.equal(offline.snapshot().user.textSize, 'large');
  assert.deepEqual(sent, []);
  offline.stop();

  const other = createReceptionSync({
    ...options, scope: JSON.stringify(['https://lumis.novaledbolivia.com', 12, 6]),
    initialUser: { ...user, id: 6 },
  });
  await other.initialize();
  assert.equal(other.snapshot().user.textSize, 'normal');

  const restored = createReceptionSync(options);
  await restored.initialize();
  assert.equal(restored.snapshot().user.textSize, 'large');
  restored.setOnline(true);
  await restored.refresh();
  assert.deepEqual(sent, ['large']);
  assert.equal(rows.size, 0);
  assert.equal(restored.snapshot().user.role, 'designer');
  assert.equal(restored.snapshot().status, 'online');
});

test('la respuesta de un envío anterior no descarta una preferencia editada mientras sincroniza', async () => {
  const { store, rows } = storeFixture();
  const first = deferred<ReceptionUser>();
  const started = deferred<void>();
  const sent: TextSize[] = [];
  const engine = createReceptionSync({
    scope, initialUser: user, store, me: async () => ({ ...user, textSize: sent.at(-1) ?? 'normal' }),
    saveTextSize: async (textSize) => {
      sent.push(textSize);
      if (sent.length === 1) {
        started.resolve();
        return first.promise;
      }
      return { ...user, textSize };
    },
  });
  await engine.initialize();
  await engine.setTextSize('large');
  engine.setOnline(true);
  const refresh = engine.refresh();
  await started.promise;
  await engine.setTextSize('huge');
  first.resolve({ ...user, textSize: 'large' });
  await refresh;
  assert.deepEqual(sent, ['large', 'huge']);
  assert.equal(engine.snapshot().user.textSize, 'huge');
  assert.equal(rows.size, 0);
});

test('un fallo de red deja la preferencia pendiente y se reintenta al reconectar', async () => {
  const { store, rows } = storeFixture();
  let attempts = 0;
  const engine = createReceptionSync({
    scope, initialUser: user, store, me: async () => user,
    saveTextSize: async (textSize) => {
      if (++attempts === 1) throw new Error('network');
      return { ...user, textSize };
    },
  });
  await engine.initialize();
  await engine.setTextSize('very-large');
  engine.setOnline(true);
  await engine.refresh();
  assert.equal(engine.snapshot().status, 'pending');
  assert.equal(rows.get(scope)?.value, 'very-large');
  assert.equal(attempts, 1);
  engine.setOnline(false);
  engine.setOnline(true);
  await engine.refresh();
  assert.equal(attempts, 2);
  assert.equal(rows.size, 0);
  assert.equal(engine.snapshot().error, null);
});

test('una reconexión durante el primer envío fallido vuelve a intentar la preferencia', async () => {
  const { store, rows } = storeFixture();
  const first = deferred<ReceptionUser>();
  const started = deferred<void>();
  let attempts = 0;
  const engine = createReceptionSync({
    scope, initialUser: user, store, me: async () => user,
    saveTextSize: async (textSize) => {
      if (++attempts === 1) {
        started.resolve();
        return first.promise;
      }
      return { ...user, textSize };
    },
  });
  await engine.initialize();
  await engine.setTextSize('small');
  engine.setOnline(true);
  const refresh = engine.refresh();
  await started.promise;
  engine.setOnline(false);
  engine.setOnline(true);
  first.reject(new Error('network'));
  await refresh;
  assert.equal(attempts, 2);
  assert.equal(rows.size, 0);
  assert.equal(engine.snapshot().user.textSize, 'small');
});

test('la sesión rechazada deja de sincronizar y conserva la escritura para la misma cuenta', async () => {
  const { store, rows } = storeFixture();
  let expired = 0;
  let attempts = 0;
  const engine = createReceptionSync({
    scope, initialUser: user, store, me: async () => user,
    saveTextSize: async () => {
      ++attempts;
      throw Object.assign(new Error('Token expirado'), { status: 401 });
    },
    sessionExpired: () => { ++expired; },
  });
  await engine.initialize();
  await engine.setTextSize('large');
  engine.setOnline(true);
  await engine.refresh();
  await engine.refresh();
  assert.equal(expired, 1);
  assert.equal(attempts, 1);
  assert.equal(rows.get(scope)?.value, 'large');
});

test('cerrar la sesión impide que una respuesta tardía publique datos o borre la escritura pendiente', async () => {
  const { store, rows } = storeFixture();
  const response = deferred<ReceptionUser>();
  const started = deferred<void>();
  let publications = 0;
  const engine = createReceptionSync({
    scope, initialUser: user, store, me: async () => user,
    async saveTextSize() {
      started.resolve();
      return response.promise;
    },
    changed: () => { ++publications; },
  });
  await engine.initialize();
  await engine.setTextSize('large');
  engine.setOnline(true);
  const refresh = engine.refresh();
  await started.promise;
  engine.stop();
  const before = publications;
  response.resolve({ ...user, textSize: 'large' });
  await refresh;
  assert.equal(publications, before);
  assert.equal(rows.get(scope)?.value, 'large');
});
