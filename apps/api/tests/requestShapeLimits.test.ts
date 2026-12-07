import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import express from 'express';
import { z } from 'zod';
import { errorHandler } from '../src/middlewares/errorHandler';
import { assertRequestShape, REQUEST_SHAPE_LIMITS, requestShapeLimits } from '../src/middlewares/requestShapeLimits';
import { supplierCatalogOperationSchema } from '../src/lib/supplierCatalogSchema';

function completeCatalogUpdate() {
  const catalogId = randomUUID();
  return {
    id: randomUUID(), kind: 'update-list', catalogId, expectedVersion: 0,
    source: { type: 'xlsx', name: 'Catálogo completo.xlsx' },
    items: Array.from({ length: 2000 }, (_, index) => ({
      id: randomUUID(), catalogId, sku: 'SKU-' + index, name: 'Artículo ' + index,
      description: 'á'.repeat(1000), unit: 'Unidad', brand: 'Marca', origin: 'Bolivia',
      supplierPrice: 10, salePrice: 15, pricingRule: { mode: 'markup', percent: 50, rounding: 'cent' }, active: true,
    })),
    inactiveItemIds: Array.from({ length: 2000 }, () => randomUUID()),
  };
}

test('límites estructurales: profundidad, objetos anchos y amplificación anidada se rechazan antes de Zod', () => {
  assert.throws(() => assertRequestShape({ items: Array(2001).fill(null) }), /demasiados datos/);
  assert.throws(() => assertRequestShape(Object.fromEntries(Array.from({ length: 129 }, (_, i) => ['key' + i, 0]))), /demasiados datos/);
  let deep: unknown = {};
  for (let i = 0; i < REQUEST_SHAPE_LIMITS.depth + 2; i++) deep = { child: deep };
  assert.throws(() => assertRequestShape(deep), /demasiados datos/);
  // Each individual array is below its cap; together they exceed the node budget.
  const expanded = Array.from({ length: 100 }, () => Array(1000).fill(null));
  assert.throws(() => assertRequestShape(expanded), /demasiados datos/);
});

test('HTTP: un lote excesivo no llega al parser y 2.000 artículos completos + 2.000 inactivos sí', async t => {
  let parses = 0;
  const app = express();
  app.use(express.json({ limit: '6mb' }), requestShapeLimits);
  app.post('/catalog', (req, res, next) => {
    try {
      parses++;
      const operation = supplierCatalogOperationSchema.parse(req.body);
      assert.equal(operation.kind, 'update-list');
      res.json({ ok: true });
    } catch (error) { next(error); }
  });
  app.post('/invalid', (req, res, next) => {
    try { z.object({ name: z.string().min(1) }).parse(req.body); res.json({ ok: true }); }
    catch (error) { next(error); }
  });
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise<void>(resolve => server.close(() => resolve())); });
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  const post = (path: string, body: unknown) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const oversized = await post('/catalog', { items: Array(100_000).fill(null) });
  assert.equal(oversized.status, 413);
  assert.equal(oversized.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Object.keys(await oversized.json()).sort(), ['code', 'error']);
  assert.equal(parses, 0, 'No se generó un error por cada elemento inválido');
  const valid = await post('/catalog', completeCatalogUpdate());
  assert.equal(valid.status, 200, await valid.text());
  assert.equal(parses, 1);
  const invalid = await post('/invalid', {});
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { error: 'Completa el campo nombre.', details: { name: ['Completa el campo nombre.'] }, code: 'VALIDATION_ERROR' });
});

test('app real: el guard cubre todas las ramas antes de autenticación, sin reducir límites de imagen/JSON', async t => {
  // This HTTP suite uses no database or real OpenAI endpoint.
  process.env.JWT_SECRET = 'request-shape-test-only';
  process.env.DB_HOST = '127.0.0.1'; process.env.DB_PORT = '1'; process.env.DB_NAME = 'request_shape_no_database';
  const { createApp } = await import('../src/app');
  const { pool } = await import('../src/db/pool');
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await pool.end(); });
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  const post = (path: string, body: unknown) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  for (const path of ['/api/catalog/sync', '/api/quotes', '/api/sales', '/api/modules/recepcion/sync', '/api/recepcion/sync', '/api/auth/login']) {
    const response = await post(path, { items: Array(2001).fill(null) });
    assert.equal(response.status, 413, path);
    assert.equal(response.headers.get('cache-control'), 'no-store', path);
    assert.equal((await response.json()).code, 'REQUEST_STRUCTURE_TOO_LARGE', path);
  }
  // Images remain bounded by existing byte limits, not by their character count.
  const imageBody = { base64: 'A'.repeat(2 * 1024 * 1024) };
  for (const path of ['/api/business', '/api/quotes/scan', '/api/sales', '/api/catalog/scan']) {
    const response = await post(path, imageBody);
    assert.equal(response.status, 401, path + ' conserva el margen para imágenes antes de autenticar');
  }
  assert.equal((await post('/api/auth/login', imageBody)).status, 413, 'La rama general conserva el límite de 1 MiB');
  assert.equal((await post('/api/catalog/scan', { base64: 'A'.repeat(7 * 1024 * 1024) })).status, 413,
    'El catálogo conserva el límite de 6 MiB');
  const normal = await post('/api/auth/login', {});
  assert.equal(normal.status, 400);
  assert.equal((await normal.json()).code, 'VALIDATION_ERROR');
  const health = await fetch(base + '/health');
  assert.equal(health.status, 200, 'La API sigue disponible tras rechazar las solicitudes');
});
