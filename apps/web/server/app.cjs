const http = require('node:http');
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');
const { createApiProxy, isApiRequest, json, requestUrl } = require('./api-proxy.cjs');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.pdf': 'application/pdf' };

function createServer(options = {}) {
  const root = path.resolve(options.root || path.join(__dirname, '../public'));
  const proxy = createApiProxy(options);
  const inside = file => file.startsWith(root + path.sep);
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const pdfViewer = ['/pdf/viewer.html','/pdf/raster.html'].includes(req.url?.split('?')[0]);
    res.setHeader('X-Frame-Options', pdfViewer ? 'SAMEORIGIN' : 'DENY');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; frame-src 'self' blob:; frame-ancestors " + (pdfViewer ? "'self'" : "'none'") + "; base-uri 'self'; form-action 'self'; object-src 'none'");
    try {
      const url = requestUrl(req.url);
      if (isApiRequest(url.pathname)) return await proxy(req, res);
      if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, 'Método no permitido.', 'METHOD_NOT_ALLOWED');
      if (url.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: true, service: 'lumis-web' }));
        return;
      }
      if (url.pathname.split('/').some(segment => segment.startsWith('.'))) return json(res, 404, 'Archivo no encontrado.', 'NOT_FOUND');
      let file = path.resolve(root, '.' + url.pathname);
      if (file !== root && !inside(file)) return json(res, 404, 'Archivo no encontrado.', 'NOT_FOUND');
      let stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) {
        if (path.extname(url.pathname)) return json(res, 404, 'Archivo no encontrado.', 'NOT_FOUND');
        file = path.join(root, 'index.html'); stat = await fs.stat(file);
      }
      if (!inside(await fs.realpath(file))) return json(res, 404, 'Archivo no encontrado.', 'NOT_FOUND');
      res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
      res.setHeader('Content-Length', stat.size);
      const immutable = /[/\\](?:_expo[/\\]static|assets)[/\\].*[a-f0-9]{16,}/i.test(file);
      res.setHeader('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      if (req.method === 'HEAD') return res.end();
      await pipeline(createReadStream(file), res);
    } catch (error) {
      if (res.headersSent) return res.destroy();
      json(res, error instanceof URIError ? 400 : 503, 'No se pudo abrir esta página. Intenta nuevamente.', 'WEB_UNAVAILABLE');
    }
  });
  server.requestTimeout = 30000;
  return server;
}

module.exports = { createServer };
