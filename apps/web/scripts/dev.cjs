const { spawn } = require('node:child_process');
require('./assets.cjs').prepareAssets();
const port = Number(process.env.WEB_DEV_PORT || 8091);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('WEB_DEV_PORT no es válido.');
const child = spawn(process.execPath, [require.resolve('expo/bin/cli'), 'start', '--web', '--localhost', '--port', String(port)], {
  stdio: 'inherit', env: { ...process.env, PUBLIC_ORIGIN: `http://localhost:${port}` },
});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
