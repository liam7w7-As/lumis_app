const { getDefaultConfig } = require('expo/metro-config');
const { createApiProxy, isApiRequest, requestUrl } = require('./server/api-proxy.cjs');
const config = getDefaultConfig(__dirname);
// tslib's modules/index.js imports a default from its UMD file. Metro's ES-module
// interop makes that default undefined. Use the browser ESM helpers consistently.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && moduleName === 'tslib') return { type:'sourceFile', filePath:require.resolve('tslib/tslib.es6.mjs') };
  return context.resolveRequest(context, moduleName, platform);
};
config.server.enhanceMiddleware = middleware => {
  const proxy = createApiProxy();
  return (req, res, next) => {
    try { if (isApiRequest(requestUrl(req.url).pathname)) return void proxy(req, res); } catch { /* Metro handles malformed non-API URLs. */ }
    return middleware(req, res, next);
  };
};
module.exports = config;
