const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function origin(value, name) {
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash
    || !(url.protocol === 'https:' || url.protocol === 'http:' && LOOPBACK.has(url.hostname))) {
    throw new Error(name + ' debe ser un origen HTTPS, o HTTP de localhost para pruebas.');
  }
  return url.origin;
}

function configuration(options = {}) {
  const apiUrl = origin(options.apiUrl || process.env.LUMIS_API_URL || 'https://lumis.novaledbolivia.com', 'LUMIS_API_URL');
  const publicOrigin = origin(options.origin || process.env.PUBLIC_ORIGIN || 'https://app-lumis.novaledbolivia.com', 'PUBLIC_ORIGIN');
  if (apiUrl === publicOrigin) throw new Error('La API y la web deben tener orígenes diferentes para evitar un bucle.');
  return { apiUrl, publicOrigin, timeoutMs: options.timeoutMs ?? 120000, maxBodyBytes: options.maxBodyBytes ?? 12 * 1024 * 1024 };
}

module.exports = { configuration };
