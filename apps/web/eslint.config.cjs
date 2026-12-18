const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
module.exports = defineConfig([
  expoConfig,
  { ignores: ['dist/**', '.expo/**', 'node_modules/**', 'public/brand/**', 'public/pdf/pdf.mjs', 'public/pdf/pdf.worker.mjs', 'public/pdf/wasm/**', 'public/pdf/cmaps/**', 'public/pdf/standard_fonts/**'] },
  { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs', globals: { __dirname: 'readonly', Buffer: 'readonly' } } },
]);
