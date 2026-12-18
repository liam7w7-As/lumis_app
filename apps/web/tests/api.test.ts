import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebApi, WebApiError } from '../src/lib/api';
import { browserCapabilities } from '../src/lib/capabilities';

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

test('el transporte conserva los contratos de la API y las versiones de sincronización', async () => {
  let sent: RequestInit | undefined;
  const api = createWebApi(async (path, options) => {
    assert.equal(path, '/api/quotes/12'); sent = options;
    return reply({ id: 12 }, 200, { 'x-lumis-document-version': 'version-2', 'x-lumis-operation-replayed': '1' });
  });
  api.changeSession(1);
  const result = await api.request<{ id: number }>('/api/quotes/12', {
    method: 'PATCH', body: { notes: 'Prueba' }, operationId: 'operation-1', baseVersion: 'version-1', assistantTaskId: 'task-1',
  });
  assert.equal(result.data.id, 12);
  assert.equal(result.headers.get('x-lumis-document-version'), 'version-2');
  assert.equal(result.headers.get('x-lumis-operation-replayed'), '1');
  assert.equal(sent?.credentials, 'same-origin'); assert.equal(sent?.cache, 'no-store');
  assert.equal(sent?.redirect, 'error');
  assert.deepEqual(sent?.headers, { Accept: 'application/json', 'X-Lumis-Account-Id': '1', 'Content-Type': 'application/json',
    'X-Lumis-Operation-Id': 'operation-1', 'X-Lumis-Base-Version': 'version-1', 'X-Lumis-Assistant-Task': 'task-1' });
  assert.deepEqual(JSON.parse(String(sent?.body)), { notes: 'Prueba' });
});

test('una licencia o validación rechazada conserva el mensaje y el código reales del servidor', async () => {
  const api = createWebApi(async () => reply({ error: 'La licencia está vencida.', code: 'LICENSE_READ_ONLY', details: { name: ['Revisa el nombre.'] } }, 403));
  await assert.rejects(api.request('/api/sales'), error => {
    assert.ok(error instanceof WebApiError); assert.equal(error.status, 403); assert.equal(error.code, 'LICENSE_READ_ONLY');
    assert.equal(error.message, 'La licencia está vencida.'); assert.deepEqual(error.details, { name: ['Revisa el nombre.'] }); return true;
  });
});

test('la comprobación detecta una API equivocada, HTML de error y respuestas incompletas', async () => {
  assert.equal((await createWebApi(async () => reply({ ok: true, service: 'lumis-api' })).health()).service, 'lumis-api');
  await assert.rejects(createWebApi(async () => reply({ ok: true, service: 'another-service' })).health(), { code: 'INVALID_SERVICE' });
  await assert.rejects(createWebApi(async () => new Response('<h1>Error</h1>', { headers: { 'content-type': 'text/html' } })).health(), { code: 'INVALID_RESPONSE' });
  await assert.rejects(createWebApi(async () => new Response('{', { headers: { 'content-type': 'application/json' } })).health(), { code: 'INVALID_RESPONSE' });
  await assert.rejects(createWebApi(async () => reply(null)).health(), { code: 'INVALID_SERVICE' });
});

test('los errores de red, tiempos agotados y cancelación se distinguen sin reintentar escrituras', async () => {
  let calls = 0;
  const network = createWebApi(async () => { calls++; throw Error('private technical detail'); });
  await assert.rejects(network.request('/api/clients', { method: 'POST', body: {} }), { code: 'NETWORK_ERROR' });
  assert.equal(calls, 1);
  const pending = createWebApi(async (_path, options) => new Promise((_resolve, reject) => {
    const cancel = () => reject(new DOMException('Aborted', 'AbortError'));
    if (options?.signal?.aborted) cancel(); else options?.signal?.addEventListener('abort', cancel, { once: true });
  }));
  await assert.rejects(pending.request('/api/clients', { timeoutMs: 10 }), { code: 'API_TIMEOUT' });
  const cancelled = new AbortController(); const operation = pending.request('/api/clients', { signal: cancelled.signal }); cancelled.abort();
  await assert.rejects(operation, { name: 'AbortError' });
  await assert.rejects(pending.request('/api/clients', { signal: cancelled.signal }), { name: 'AbortError' });
});

test('no envía credenciales a URLs arbitrarias y acepta una eliminación sin contenido', async () => {
  let calls = 0;
  const api = createWebApi(async () => { calls++; return new Response(null, { status: 204 }); });
  for (const path of ['https://example.test/api/clients', '//example.test/api/clients', '/api/../platform', '/api/%2fplatform', '/api/clients#token']) {
    await assert.rejects(api.request(path), { code: 'INVALID_PATH' });
  }
  assert.equal(calls, 0);
  assert.equal((await api.request('/api/clients/12', { method: 'DELETE' })).data, undefined);
});

test('importar la base web sin DOM no abre almacenamiento ni solicita permisos', () => {
  assert.deepEqual(browserCapabilities(), { files: false, indexedDb: false, voice: false, camera: false });
});
