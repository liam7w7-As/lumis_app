const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server/app.cjs');
const { sessionCookies } = require('../server/session.cjs');
const user = { id: 7, businessId: 21, name: 'Prueba', username: 'prueba', email: null, role: 'admin', themeMode: 'system' };
const jwt = (id, exp = Math.floor(Date.now() / 1000) + 86400) => [Buffer.from('{}').toString('base64url'), Buffer.from(JSON.stringify({ sub: id, exp })).toString('base64url'), 'test-signature'].join('.');

async function fixture(t) {
  const requests = [];
  let rejectLogin = false, invalidToken = false;
  const upstream = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    requests.push({ path: req.url, authorization: req.headers.authorization, cookie: req.headers.cookie, body: chunks.length ? JSON.parse(Buffer.concat(chunks)) : null });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/auth/login' || req.url === '/api/auth/register') {
      if (rejectLogin) { res.writeHead(401); res.end('{"error":"Usuario o contraseña incorrectos"}'); }
      else res.end(JSON.stringify({ user, token: jwt(invalidToken ? 99 : user.id) }));
    } else if (req.headers.authorization === 'Bearer ' + jwt(user.id)) res.end(JSON.stringify({ user }));
    else { res.writeHead(401); res.end('{"error":"Token inválido o expirado"}'); }
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const server = createServer({ apiUrl: 'http://127.0.0.1:' + upstream.address().port, origin: 'https://app.example.test' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await Promise.all([new Promise(resolve => server.close(resolve)), new Promise(resolve => upstream.close(resolve))]); });
  const base = 'http://127.0.0.1:' + server.address().port;
  return { base, requests, setReject: value => { rejectLogin = value; }, setInvalid: value => { invalidToken = value; },
    login: (remember = true) => fetch(base + '/api/auth/login', { method: 'POST', headers: { Origin: 'https://app.example.test', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'prueba', password: 'test-password', remember }) }) };
}

test('iniciar sesión devuelve solo el usuario y conserva el JWT en cookie HttpOnly de ese host', async t => {
  const f = await fixture(t), response = await f.login();
  assert.deepEqual(await response.json(), { user });
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /^__Host-lumis-web=/); assert.match(cookie, /HttpOnly/); assert.match(cookie, /Secure/); assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Path=\//); assert.match(cookie, /Max-Age=/); assert.doesNotMatch(cookie, /Domain=/);
  assert.deepEqual(f.requests[0].body, { username: 'prueba', password: 'test-password' });
  const me = await fetch(f.base + '/api/auth/me', { headers: { Cookie: cookie.split(';')[0] } });
  assert.deepEqual(await me.json(), { user }); assert.equal(f.requests.at(-1).authorization, 'Bearer ' + jwt(user.id)); assert.equal(f.requests.at(-1).cookie, undefined);
  const transient = await f.login(false); assert.doesNotMatch(transient.headers.get('set-cookie'), /Max-Age=/);
});

test('el proxy exige sesión para rutas privadas y no acepta un Bearer enviado desde JavaScript', async t => {
  const f = await fixture(t);
  for (const headers of [{}, { Authorization: 'Bearer ' + jwt(user.id) }, { Cookie: 'lumis_admin=test' }]) {
    const response = await fetch(f.base + '/api/business', { headers }); assert.equal(response.status, 401);
  }
  assert.equal(f.requests.length, 0);
  const duplicated = await fetch(f.base + '/api/auth/me', { headers: { Cookie: '__Host-lumis-web=' + jwt(7) + '; __Host-lumis-web=' + jwt(9) } });
  assert.equal(duplicated.status, 401);
});

test('una pestaña de otra cuenta no puede leer ni guardar en la sesión nueva', async t => {
  const f = await fixture(t), cookie = '__Host-lumis-web=' + jwt(user.id);
  for (const method of ['GET', 'PATCH']) {
    const response = await fetch(f.base + '/api/business', { method, headers: { Cookie: cookie, Origin: 'https://app.example.test', 'X-Lumis-Account-Id': '99' }, ...(method === 'PATCH' ? { body: '{}' } : {}) });
    assert.equal(response.status, 409); assert.equal((await response.json()).code, 'SESSION_CHANGED');
  }
  assert.equal(f.requests.length, 0);
  const deniedLogout = await fetch(f.base + '/api/auth/logout', { method: 'POST', headers: { Cookie: cookie, Origin: 'https://app.example.test', 'X-Lumis-Account-Id': '99' } });
  assert.equal(deniedLogout.status, 409); assert.equal(deniedLogout.headers.get('set-cookie'), null);
  const logout = await fetch(f.base + '/api/auth/logout', { method: 'POST', headers: { Cookie: cookie, Origin: 'https://app.example.test', 'X-Lumis-Account-Id': String(user.id) } });
  assert.equal(logout.status, 200); assert.match(logout.headers.get('set-cookie'), /Max-Age=0/); assert.equal(f.requests.length, 0);
});

test('errores de acceso, JWT malformados y solicitudes de otro origen no abren una sesión', async t => {
  const f = await fixture(t); f.setReject(true);
  const failed = await f.login(); assert.equal(failed.status, 401); assert.equal(failed.headers.get('set-cookie'), null);
  assert.equal((await failed.json()).error, 'Usuario o contraseña incorrectos');
  f.setReject(false); f.setInvalid(true);
  const invalid = await f.login(); assert.equal(invalid.status, 502); assert.equal((await invalid.json()).code, 'INVALID_SESSION_RESPONSE'); assert.equal(invalid.headers.get('set-cookie'), null);
  const cross = await fetch(f.base + '/api/auth/login', { method: 'POST', headers: { Origin: 'https://evil.test' }, body: '{}' }); assert.equal(cross.status, 403);
  const expired = await fetch(f.base + '/api/auth/me', { headers: { Cookie: '__Host-lumis-web=' + jwt(999) } });
  assert.equal(expired.status, 401); assert.equal(expired.headers.get('set-cookie'), null, 'Una respuesta tardía no borra la cookie de un nuevo login.');
});

test('las cookies locales no se mezclan entre puertos y recordar nunca supera la expiración del JWT', () => {
  const a = sessionCookies('http://127.0.0.1:3041'), b = sessionCookies('http://127.0.0.1:3042');
  const cookie = a.set(jwt(7), true, 7);
  assert.doesNotMatch(cookie, /; Secure/); assert.equal(b.read(cookie.split(';')[0]), null);
  assert.equal(a.read(cookie.split(';')[0]).accountId, 7);
  assert.throws(() => a.set(jwt(7, 1), true, 7)); assert.throws(() => a.set(jwt(7), true, 9));
});
