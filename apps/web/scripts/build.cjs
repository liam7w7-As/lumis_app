const { spawnSync } = require('node:child_process');
const { cpSync, copyFileSync, writeFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
require('./assets.cjs').prepareAssets();
const result = spawnSync(process.execPath, [require.resolve('expo/bin/cli'), 'export', '--platform', 'web', '--output-dir', 'dist/public'], {
  cwd: root, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production', EXPO_NO_DOTENV: '1' },
});
if (result.status !== 0) process.exit(result.status ?? 1);
mkdirSync(path.join(root, 'dist'), { recursive: true });
cpSync(path.join(root, 'server'), path.join(root, 'dist/server'), { recursive: true });
copyFileSync(path.join(root, 'server.cjs'), path.join(root, 'dist/server.cjs'));
writeFileSync(path.join(root, 'dist/package.json'), JSON.stringify({ name: 'lumis-web-runtime', private: true, scripts: { start: 'node server.cjs' } }, null, 2) + '\n');
