import test from 'node:test';
import assert from 'node:assert/strict';

test('las guías web usan el avance de la cuenta y conservan separación de empresas y usuarios', {
  skip: process.env.LUMIS_INTEGRATION_TEST !== '1', timeout: 120000,
}, async t => {
  const database = 'lumis_tutorial_test_' + process.pid + '_' + Date.now();
  process.env.DB_HOST = '127.0.0.1'; process.env.DB_NAME = database;
  process.env.JWT_SECRET = 'test-only-' + database;
  const { config } = await import('../src/config');
  const { createConnection } = await import('mysql2/promise');
  const db = await createConnection({ host: '127.0.0.1', port: config.db.port, user: config.db.user, password: config.db.password });
  const { runMigrations } = await import('../src/db/migrate');
  await runMigrations(); await db.changeUser({ database });
  const { pool } = await import('../src/db/pool');
  const { createApp } = await import('../src/app');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(async () => {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end(); assert.match(database, /^lumis_tutorial_test_\d+_\d+$/);
    await db.query('DROP DATABASE IF EXISTS ' + database); await db.end();
  });
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  async function call(path: string, token?: string, body?: unknown, status = 200) {
    const response = await fetch(url + path, { method: body ? path.startsWith('/api/auth') ? 'POST' : 'PUT' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data;
  }
  const account = (username: string) => call('/api/auth/register', undefined, { name: username, username, password: 'test-only-123456' }, 201);
  const a = await account('guide_admin_a'), b = await account('guide_admin_b');
  await call('/api/auth/users', a.token, { name: 'Vendedor', username: 'guide_seller', password: 'test-only-123456' }, 201);
  const seller = await call('/api/auth/login', undefined, { username: 'guide_seller', password: 'test-only-123456' });
  for (const guide of ['dashboard', 'reception', 'supplier-catalog']) {
    const data = await call('/api/tutorials/' + guide, a.token, { version: 1, status: 'completed', stepId: 'final' });
    assert.equal(data.progress.guide, guide); assert.equal(data.progress.status, 'completed');
  }
  assert.equal((await call('/api/tutorials', a.token)).progress.length, 3);
  assert.equal((await call('/api/tutorials', b.token)).progress.length, 0);
  assert.equal((await call('/api/tutorials', seller.token)).progress.length, 0);
  await call('/api/tutorials/reception', seller.token, { version: 1, status: 'in_progress', stepId: 'products' });
  assert.equal((await call('/api/tutorials', a.token)).progress.find((row: { guide: string }) => row.guide === 'reception').status, 'completed');
  await call('/api/tutorials', undefined, undefined, 401);
  await call('/api/tutorials/arbitrary', a.token, { version: 1, status: 'completed', stepId: null }, 400);
});
