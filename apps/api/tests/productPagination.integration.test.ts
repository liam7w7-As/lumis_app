import test from 'node:test';
import assert from 'node:assert/strict';

test('el catálogo pagina más de 100 productos sin perder los repetidos ni mezclar empresas', {
  skip: process.env.LUMIS_INTEGRATION_TEST !== '1', timeout: 180000,
}, async t => {
  await import('dotenv/config');
  const host = process.env.DB_HOST || 'localhost';
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(host));
  const database = 'lumis_product_pages_' + process.pid + '_' + Date.now();
  process.env.DB_NAME = database; process.env.JWT_SECRET = 'test-only-' + database;
  const { config } = await import('../src/config');
  const mysql = await import('mysql2/promise');
  const db = await mysql.createConnection({ host, port: config.db.port, user: config.db.user, password: config.db.password });
  let closeServer: (() => Promise<void>) | undefined, closePool: (() => Promise<void>) | undefined;
  t.after(async () => {
    await closeServer?.(); await closePool?.();
    assert.match(database, /^lumis_product_pages_\d+_\d+$/);
    await db.query('DROP DATABASE IF EXISTS ' + database); await db.end();
  });
  const { runMigrations } = await import('../src/db/migrate');
  await runMigrations(); await db.changeUser({ database });
  const { pool } = await import('../src/db/pool'); closePool = () => pool.end();
  const { createApp } = await import('../src/app'); const server = createApp().listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  closeServer = () => new Promise<void>((resolve, reject) => {
    server.closeAllConnections(); server.close(error => error ? reject(error) : resolve());
  });
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  const call = async (path: string, token?: string, method = 'GET', body?: unknown, status = 200) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json(); assert.equal(response.status, status, JSON.stringify(result)); return result;
  };
  const signup = (username: string) => call('/api/auth/register', undefined, 'POST', { username, name: username, password: 'test-only-12345' }, 201);
  const a = await signup('product_pages_a'), b = await signup('product_pages_b');
  const values = Array.from({ length: 230 }, (_, index) => [a.user.businessId, a.user.id,
    index < 220 ? 'Producto ' + String(index).padStart(3, '0') : 'Repetido', index, 1, 'Unidad']);
  await db.query('INSERT INTO products(business_id,user_id,name,price,stock,unit) VALUES ?', [values]);
  await db.query('INSERT INTO products(business_id,user_id,name,price,stock,unit) VALUES (?,?,?,?,?,?)',
    [b.user.businessId, b.user.id, 'Producto secreto', 999, 1, 'Unidad']);

  const legacy = await call('/api/products', a.token);
  assert.equal(legacy.products.length, 100); assert.equal(legacy.meta, undefined);
  const all: { id: number; name: string }[] = [];
  for (let page = 1; page <= 5; page++) {
    const response = await call('/api/products?page=' + page, a.token);
    assert.deepEqual(response.meta, { currentPage: page, lastPage: 5, total: 230 });
    assert.equal(response.products.length, page === 5 ? 30 : 50);
    all.push(...response.products);
  }
  assert.equal(new Set(all.map(product => product.id)).size, 230);
  assert.equal(all.filter(product => product.name === 'Repetido').length, 10);
  assert.ok(all.some(product => product.name === 'Producto 219'));
  assert.ok(!all.some(product => product.name === 'Producto secreto'));
  const repeated = await call('/api/products?page=1&search=Repetido', a.token);
  assert.equal(repeated.products.length, 10); assert.equal(repeated.meta.total, 10);
  assert.equal((await call('/api/products?page=100', a.token)).products.length, 0);
  const hidden = await call('/api/products?page=1&businessId=' + a.user.businessId, b.token);
  assert.equal(hidden.meta.total, 1); assert.equal(hidden.products[0].name, 'Producto secreto');
  for (const query of ['page=0', 'page=-1', 'page=1.2', 'page=abc', 'page=1000001', 'search=' + 'x'.repeat(151)])
    await call('/api/products?' + query, a.token, 'GET', undefined, 400);
  await call('/api/products?page=1', undefined, 'GET', undefined, 401);
});
