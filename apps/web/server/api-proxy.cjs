const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { configuration } = require('./config.cjs');
const { sessionCookies } = require('./session.cjs');

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
const API_PATH = /^\/api\/(?:auth|license|tutorials|agents|business|branches|clients|dashboard|products|product-media|voice|assistant|catalog|quotes|sales)(?:\/|$)/;
const REQUEST_HEADERS = ['accept', 'content-type', 'x-lumis-operation-id', 'x-lumis-base-version', 'x-lumis-assistant-task'];
const RESPONSE_HEADERS = ['content-type', 'content-disposition', 'retry-after', 'x-lumis-offline-version', 'x-lumis-document-version', 'x-lumis-operation-replayed'];

function json(res, status, error, code) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify({ error, code }));
}

function requestUrl(raw) {
  if (!raw?.startsWith('/') || raw.startsWith('//') || /[\\\0]/.test(raw)) throw new URIError('Invalid request target');
  const path = raw.split('?')[0];
  // API identifiers are numeric/UUID/ASCII. Reject encoded separators and traversal before URL normalization.
  if (path.includes('%') || path.split('/').some(segment => segment === '.' || segment === '..')) throw new URIError('Noncanonical path');
  return new URL(raw, 'http://web.internal');
}

function isApiRequest(path) {
  return path === '/api' || path.startsWith('/api/') || path === '/uploads' || path.startsWith('/uploads/');
}

function readBody(req, signal, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    const cleanup = () => {
      req.off('data', data); req.off('end', end); req.off('error', failed); req.off('aborted', aborted);
      signal.removeEventListener('abort', aborted);
    };
    const fail = error => { cleanup(); req.resume(); reject(error); };
    const failed = error => fail(error);
    const aborted = () => fail(Object.assign(new Error('Request interrupted'), { name: 'AbortError' }));
    const data = chunk => {
      length += chunk.length;
      if (length > limit) return fail(Object.assign(new Error('Body limit'), { status: 413 }));
      chunks.push(chunk);
    };
    const end = () => { cleanup(); resolve(Buffer.concat(chunks)); };
    if (signal.aborted) return aborted();
    req.on('data', data); req.once('end', end); req.once('error', failed); req.once('aborted', aborted);
    signal.addEventListener('abort', aborted, { once: true });
  });
}

function createApiProxy(options = {}) {
  const config = configuration(options);
  const cookies = sessionCookies(config.publicOrigin);
  return async (req, res) => {
    let url;
    try { url = requestUrl(req.url); } catch { return json(res, 400, 'La dirección solicitada no es válida.', 'INVALID_PATH'); }
    const health = url.pathname === '/api/health';
    const media = /^\/uploads\/[a-zA-Z0-9_/-]+\.[a-zA-Z0-9]+$/.test(url.pathname);
    const allowed = health || media || API_PATH.test(url.pathname) || /^\/api\/modules\/recepcion(?:\/|$)/.test(url.pathname);
    if (!allowed) return json(res, 404, 'Ruta no disponible en Lumis web.', 'NOT_FOUND');
    if (!METHODS.has(req.method) || (health || media) && !['GET', 'HEAD'].includes(req.method)) {
      return json(res, 405, 'Método no permitido.', 'METHOD_NOT_ALLOWED');
    }
    const mutation = !['GET', 'HEAD'].includes(req.method);
    if (mutation && req.headers.origin !== config.publicOrigin) return json(res, 403, 'La solicitud debe realizarse desde Lumis web.', 'ORIGIN_NOT_ALLOWED');
    const signIn = ['/api/auth/login', '/api/auth/register'].includes(url.pathname) && req.method === 'POST';
    const bootstrap = url.pathname === '/api/auth/me' && req.method === 'GET';
    const logout = url.pathname === '/api/auth/logout' && req.method === 'POST';
    const session = cookies.read(req.headers.cookie);
    if (!health && !signIn && !logout && !session) return json(res, 401, 'Inicia sesión para continuar.', 'SESSION_REQUIRED');
    if (session && !health && !signIn && !bootstrap && !media && !(logout && !req.headers['x-lumis-account-id']) && String(session.accountId) !== req.headers['x-lumis-account-id']) {
      return json(res, 409, 'La cuenta cambió en otra pestaña. Vuelve a cargar tu sesión antes de continuar.', 'SESSION_CHANGED');
    }
    if (logout) {
      res.setHeader('Set-Cookie', cookies.clear());
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end('{"ok":true}'); return;
    }
    const declaredLength = Number(req.headers['content-length'] || 0);
    if (declaredLength > config.maxBodyBytes) {
      req.resume(); return json(res, 413, 'El archivo o la solicitud supera el tamaño permitido.', 'PAYLOAD_TOO_LARGE');
    }
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, health ? Math.min(config.timeoutMs, 8000) : config.timeoutMs);
    timer.unref();
    const disconnected = () => { if (!res.writableFinished) controller.abort(); };
    res.once('close', disconnected);
    try {
      let body = mutation ? await readBody(req, controller.signal, signIn ? Math.min(65536, config.maxBodyBytes) : config.maxBodyBytes) : undefined;
      let remember = false;
      if (signIn) {
        let input;
        try { input = JSON.parse(body.toString('utf8')); } catch { return json(res, 400, 'Revisa los datos de acceso.', 'INVALID_CREDENTIALS_FORMAT'); }
        if (!input || typeof input !== 'object' || Array.isArray(input)) return json(res, 400, 'Revisa los datos de acceso.', 'INVALID_CREDENTIALS_FORMAT');
        remember = input.remember === true;
        delete input.remember;
        body = JSON.stringify(input);
      }
      const headers = { accept: 'application/json' };
      if (!health) for (const key of REQUEST_HEADERS) {
        if (typeof req.headers[key] === 'string') headers[key] = req.headers[key];
      }
      if (signIn) headers['content-type'] = 'application/json';
      else if (session && !health) headers.authorization = 'Bearer ' + session.token;
      const response = await fetch(new URL(health ? '/health' : url.pathname + url.search, config.apiUrl), {
        method: req.method, headers, ...(mutation ? { body } : {}), redirect: 'manual', signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        return json(res, 502, 'El servicio no pudo atender la solicitud. Intenta nuevamente.', 'UPSTREAM_REDIRECT');
      }
      res.statusCode = response.status;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      for (const key of RESPONSE_HEADERS) {
        const value = response.headers.get(key);
        if (value !== null) res.setHeader(key, value);
      }
      if (signIn && response.ok) {
        const data = await response.json();
        if (!data?.user || !Number.isSafeInteger(data.user.id) || !Number.isSafeInteger(data.user.businessId)) {
          return json(res, 502, 'No se pudo comprobar tu cuenta. Intenta nuevamente.', 'INVALID_SESSION_RESPONSE');
        }
        let cookie;
        try { cookie = cookies.set(data.token, remember, data.user.id); }
        catch { return json(res, 502, 'No se pudo comprobar tu cuenta. Intenta nuevamente.', 'INVALID_SESSION_RESPONSE'); }
        res.setHeader('Set-Cookie', cookie);
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ user: data.user })); return;
      }
      // fetch decompresses responses. Do not forward Content-Length/Encoding, cookies or CORS headers.
      if (req.method === 'HEAD' || !response.body) { await response.body?.cancel(); res.end(); }
      else await pipeline(Readable.fromWeb(response.body), res);
    } catch (error) {
      if (res.headersSent) { res.destroy(); return; }
      json(res, error.status === 413 ? 413 : timedOut ? 504 : 502,
        error.status === 413 ? 'El archivo o la solicitud supera el tamaño permitido.'
          : timedOut ? 'El servicio está tardando más de lo esperado. Intenta nuevamente.' : 'No se pudo conectar con Lumis. Revisa tu conexión e intenta nuevamente.',
        error.status === 413 ? 'PAYLOAD_TOO_LARGE' : timedOut ? 'API_TIMEOUT' : 'API_UNAVAILABLE');
    } finally {
      clearTimeout(timer); res.off('close', disconnected);
    }
  };
}

module.exports = { createApiProxy, isApiRequest, json, requestUrl };
