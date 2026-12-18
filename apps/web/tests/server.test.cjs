const assert = require('node:assert/strict');
const test = require('node:test');
const http = require('node:http');
const { mkdtemp, writeFile, rm, mkdir } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createServer } = require('../server/app.cjs');
const { configuration } = require('../server/config.cjs');
const token = [Buffer.from('{}').toString('base64url'), Buffer.from(JSON.stringify({ sub: 1, exp: Math.floor(Date.now() / 1000) + 86400 })).toString('base64url'), 'signature'].join('.');
const sessionHeaders = { Cookie: '__Host-lumis-web=' + token, 'X-Lumis-Account-Id': '1' };

async function fixture(t, handler, options = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'lumis-web-'));
  await writeFile(path.join(root, 'index.html'), '<!doctype html><html lang="es"><title>Lumis</title><body>Prueba</body></html>');
  await writeFile(path.join(root, 'entry.js'), 'console.log("Lumis")');
  const upstream = http.createServer(handler || ((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true,"service":"lumis-api"}'); }));
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const server = createServer({ root, apiUrl: 'http://127.0.0.1:' + upstream.address().port, origin: 'https://app.example.test', ...options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await Promise.all([new Promise(resolve => server.close(resolve)), new Promise(resolve => upstream.close(resolve))]);
    await rm(root, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  return { root, server, upstream, base, request: (url, init = {}) => fetch(base + url, { ...init, headers: { ...sessionHeaders, ...init.headers } }) };
}

test('solo el visor y el lector PDF permiten marcos del mismo origen; los módulos no se pueden embeber', async t => {
  const f = await fixture(t);
  await mkdir(path.join(f.root, 'pdf'));
  for (const name of ['viewer.html', 'raster.html']) await writeFile(path.join(f.root, 'pdf', name), '<!doctype html><title>PDF</title>');
  await writeFile(path.join(f.root, 'pdf', 'pdf.worker.mjs'), 'export const worker = true;');
  const page = await f.request('/quotes/7');
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  for (const name of ['viewer.html', 'raster.html']) {
    const viewer = await f.request('/pdf/' + name);
    assert.equal(viewer.status, 200);
    assert.equal(viewer.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.match(viewer.headers.get('content-security-policy'), /frame-ancestors 'self'/);
    assert.match(viewer.headers.get('content-security-policy'), /script-src 'self';/);
  }
  assert.equal((await f.request('/pdf/pdf.worker.mjs')).headers.get('content-type'), 'text/javascript; charset=utf-8');
});

test('sirve SPA y enlaces directos; archivos ausentes y privados nunca reciben index.html', async t => {
  const f = await fixture(t);
  const html = await f.request('/quotes/17');
  assert.equal(html.status, 200); assert.match(await html.text(), /<title>Lumis/);
  assert.equal(html.headers.get('cache-control'), 'no-cache');
  assert.match(html.headers.get('content-security-policy'), /script-src 'self';/);
  assert.match(html.headers.get('permissions-policy'), /microphone=\(self\)/);
  assert.equal((await f.request('/entry.js')).headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal((await f.request('/missing.js')).status, 404);
  assert.equal((await f.request('/.env')).status, 404);
  assert.equal((await f.request('/entry.js', { method: 'HEAD' })).status, 200);
  assert.equal(await (await f.request('/', { method: 'HEAD' })).text(), '');
  assert.deepEqual(await (await f.request('/health')).json(), { ok: true, service: 'lumis-web' });
});

test('consulta la API actual y separa sus rutas del panel administrativo y de Recepción independiente', async t => {
  const received = [];
  const f = await fixture(t, (req, res) => {
    received.push({ url: req.url, authorization: req.headers.authorization });
    res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true,"service":"lumis-api"}');
  });
  assert.equal((await f.request('/api/health?unused=1', { headers: { Authorization: 'Bearer not-needed' } })).status, 200);
  assert.deepEqual(received, [{ url: '/health', authorization: undefined }]);
  for (const url of ['/api/platform', '/api/platform/login', '/api/recepcion/auth/login', '/api/unknown', '/uploads']) {
    assert.equal((await f.request(url)).status, 404, url);
  }
  assert.equal((await f.request('/api/modules/recepcion/session')).status, 200);
  assert.equal(received.length, 2);
});

test('las escrituras exigen el origen de la web y conservan autorización, cuerpo e idempotencia', async t => {
  let received;
  const f = await fixture(t, async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    received = { body: JSON.parse(Buffer.concat(chunks).toString()), authorization: req.headers.authorization,
      cookie: req.headers.cookie, operation: req.headers['x-lumis-operation-id'], version: req.headers['x-lumis-base-version'] };
    res.setHeader('Content-Type', 'application/json'); res.setHeader('Set-Cookie', 'private=not-forwarded');
    res.setHeader('X-Lumis-Document-Version', 'new-version'); res.setHeader('X-Lumis-Operation-Replayed', '1');
    res.writeHead(409); res.end('{"error":"Documento actualizado","code":"OFFLINE_CONFLICT"}');
  });
  for (const origin of [undefined, 'https://evil.test', 'null']) {
    const response = await f.request('/api/quotes/1', { method: 'PATCH', headers: origin ? { Origin: origin } : {} });
    assert.equal(response.status, 403);
  }
  const response = await f.request('/api/quotes/1', { method: 'PATCH', headers: {
    Origin: 'https://app.example.test', Authorization: 'Bearer ignored-token', Cookie: '__Host-lumis-web=' + token + '; lumis_admin=private',
    'Content-Type': 'application/json', 'X-Lumis-Operation-Id': 'operation-id', 'X-Lumis-Base-Version': 'old-version',
  }, body: JSON.stringify({ name: 'Producto' }) });
  assert.equal(response.status, 409); assert.equal((await response.json()).code, 'OFFLINE_CONFLICT');
  assert.deepEqual(received, { body: { name: 'Producto' }, authorization: 'Bearer ' + token, cookie: undefined, operation: 'operation-id', version: 'old-version' });
  assert.equal(response.headers.get('set-cookie'), null); assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-lumis-document-version'), 'new-version');
  assert.equal(response.headers.get('x-lumis-operation-replayed'), '1');
});

test('rechaza rutas codificadas, traversal y solicitudes absolutas antes de tocar la API', async t => {
  let touched = false;
  const f = await fixture(t, (_req, res) => { touched = true; res.end(); });
  for (const target of ['/api/auth/../platform', '/api/%2fplatform/login', '/api/%252fplatform/login', '//evil.test/api/auth/me', 'https://evil.test/api/auth/me']) {
    const status = await new Promise((resolve, reject) => {
      const req = http.request(f.base, { path: target }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject); req.end();
    });
    assert.equal(status, 400, target);
  }
  assert.equal(touched, false);
});

test('limita archivos también si llegan por partes y no permite redirecciones del servicio', async t => {
  let touched = 0;
  const f = await fixture(t, (_req, res) => { touched++; res.writeHead(302, { location: 'https://other.test/' }); res.end(); }, { maxBodyBytes: 8 });
  const large = await f.request('/api/clients', { method: 'POST', headers: { Origin: 'https://app.example.test' }, body: '123456789' });
  assert.equal(large.status, 413); assert.equal(touched, 0);
  const chunked = await new Promise((resolve, reject) => {
    const req = http.request(f.base + '/api/clients', { method: 'POST', headers: { ...sessionHeaders, Origin: 'https://app.example.test', 'Transfer-Encoding': 'chunked' } }, res => {
      res.resume(); res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject); req.write('12345'); req.end('6789');
  });
  assert.equal(chunked, 413); assert.equal(touched, 0);
  const redirect = await f.request('/api/clients');
  assert.equal(redirect.status, 502); assert.equal((await redirect.json()).code, 'UPSTREAM_REDIRECT'); assert.equal(touched, 1);
});

test('un servicio lento devuelve un mensaje concreto y no detalles internos', async t => {
  const f = await fixture(t, () => {}, { timeoutMs: 35 });
  const response = await f.request('/api/health'); assert.equal(response.status, 504);
  assert.equal((await response.json()).code, 'API_TIMEOUT');
});

test('el servidor inicia al importarse, como requiere Hostinger', () => {
  const entry = path.resolve(__dirname, '../server.cjs');
  const result = spawnSync(process.execPath, ['-e', `const http=require('node:http');const listen=http.Server.prototype.listen;http.Server.prototype.listen=function(...args){this.once('listening',()=>{console.log('LISTEN_CALLED');this.close()});return listen.apply(this,args)};require(${JSON.stringify(entry)});`],
    { encoding: 'utf8', timeout: 3000, env: { ...process.env, PORT: '0', LUMIS_API_URL: 'https://lumis.novaledbolivia.com', PUBLIC_ORIGIN: 'https://app-lumis.novaledbolivia.com' } });
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /LISTEN_CALLED/);
});

test('la configuración evita URLs con credenciales, destinos inseguros y bucles', () => {
  for (const apiUrl of ['http://example.test', 'https://user:password@example.test', 'https://example.test/api', 'https://example.test?key=secret']) {
    assert.throws(() => configuration({ apiUrl }));
  }
  assert.throws(() => configuration({ apiUrl: 'https://same.test', origin: 'https://same.test' }));
  assert.throws(() => configuration({ origin: 'https://web.test/path' }));
  assert.equal(configuration({ apiUrl: 'http://127.0.0.1:3039' }).apiUrl, 'http://127.0.0.1:3039');
});
