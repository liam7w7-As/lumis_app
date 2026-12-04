const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('pdfjs');
config.cacheVersion = [config.cacheVersion ?? '', process.env.EXPO_PUBLIC_RECEPCION_API_URL ?? ''].join(':');

module.exports = config;
