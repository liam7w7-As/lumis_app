const { createServer } = require('./server/app.cjs');
// Hostinger imports this entry point: listen must run immediately, without a require.main guard.
createServer().listen(Number(process.env.PORT || 3041), () => console.log('Lumis web iniciado'));
