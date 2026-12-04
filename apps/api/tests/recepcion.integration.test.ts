import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { ResultSetHeader } from 'mysql2/promise';
import type { ReceptionSheetReader } from '../src/lib/recepcionVision';

test('Recepción inicia sesión con su rol, sincroniza sus datos y aísla cada empresa', {
  skip: process.env.LUMIS_INTEGRATION_TEST !== '1', timeout: 120000,
}, async t => {
  await import('dotenv/config');
  const host = process.env.DB_HOST || 'localhost';
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(host));
  const database = 'lumis_recepcion_test_' + process.pid + '_' + Date.now();
  process.env.DB_NAME = database;
  process.env.JWT_SECRET = 'recepcion-test-only-' + database;
  const { config } = await import('../src/config');
  const mysql = await import('mysql2/promise');
  const db = await mysql.createConnection({ host, port: config.db.port, user: config.db.user, password: config.db.password });
  let closeServer: (() => Promise<void>) | undefined;
  let closePool: (() => Promise<void>) | undefined;
  t.after(async () => {
    await closeServer?.();
    await closePool?.();
    assert.match(database, /^lumis_recepcion_test_\d+_\d+$/);
    await db.query('DROP DATABASE IF EXISTS ' + database);
    await db.end();
  });

  const { runMigrations } = await import('../src/db/migrate');
  await runMigrations();
  await db.changeUser({ database });
  const { pool } = await import('../src/db/pool');
  closePool = () => pool.end();
  const { createApp } = await import('../src/app');
  let scanReader: ReceptionSheetReader = async () => { throw new Error('Lector de prueba sin configurar'); };
  const server = createApp({ receptionSheetReader: image => scanReader(image) }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  closeServer = () => new Promise<void>((resolve, reject) => {
    server.closeAllConnections();
    server.close(error => error ? reject(error) : resolve());
  });
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  const call = async (path: string, status = 200, options: {
    method?: string; body?: unknown; token?: string;
  } = {}) => {
    const response = await fetch(base + path, {
      method: options.method ?? 'GET',
      headers: {
        ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}),
        'Content-Type': 'application/json',
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    if (path.startsWith('/api/recepcion/')) assert.equal(response.headers.get('Cache-Control'), 'no-store');
    return result;
  };

  await t.test('crea el primer administrador sin credenciales de fábrica ni duplicados al reiniciar', async () => {
    const { bootstrapRecepcionAdmin } = await import('../src/lib/recepcionBootstrap');
    const { getRecepcionLogin } = await import('../src/lib/recepcionAccounts');
    const { verifyPassword } = await import('../src/lib/password');
    const [before] = await db.query<import('mysql2/promise').RowDataPacket[]>('SELECT COUNT(*) AS total FROM business');
    assert.equal(await bootstrapRecepcionAdmin({}), false);
    await assert.rejects(bootstrapRecepcionAdmin({ RECEPCION_BOOTSTRAP_USERNAME: 'first_admin' }), /Configura RECEPCION_BOOTSTRAP/);
    const [after] = await db.query<import('mysql2/promise').RowDataPacket[]>('SELECT COUNT(*) AS total FROM business');
    assert.equal(after[0].total, before[0].total);

    const environment = {
      RECEPCION_BOOTSTRAP_USERNAME: ' FIRST_ADMIN ',
      RECEPCION_BOOTSTRAP_PASSWORD: 'bootstrap-test-only',
      RECEPCION_BOOTSTRAP_BUSINESS_NAME: 'Empresa inicial de Recepción',
    };
    const results = await Promise.all([bootstrapRecepcionAdmin(environment), bootstrapRecepcionAdmin(environment)]);
    assert.deepEqual(results.sort(), [false, true]);
    const created = await getRecepcionLogin('first_admin');
    assert.ok(created);
    assert.equal(created.user.businessName, environment.RECEPCION_BOOTSTRAP_BUSINESS_NAME);
    assert.equal(created.user.role, 'admin');
    assert.ok(await verifyPassword(environment.RECEPCION_BOOTSTRAP_PASSWORD, created.passwordHash));
    assert.notEqual(created.passwordHash, environment.RECEPCION_BOOTSTRAP_PASSWORD);
    assert.equal(await bootstrapRecepcionAdmin({ ...environment, RECEPCION_BOOTSTRAP_PASSWORD: 'another-test-password' }), false);
    const unchanged = await getRecepcionLogin('first_admin');
    assert.equal(unchanged?.user.id, created.user.id);
    assert.equal(unchanged?.passwordHash, created.passwordHash);
    const [final] = await db.query<import('mysql2/promise').RowDataPacket[]>('SELECT COUNT(*) AS total FROM business');
    assert.equal(final[0].total, before[0].total + 1);
  });

  const [businessA] = await db.execute<ResultSetHeader>('INSERT INTO business (nombre) VALUES (?)', ['Recepción A']);
  const [businessB] = await db.execute<ResultSetHeader>('INSERT INTO business (nombre) VALUES (?)', ['Recepción B']);
  const password = 'solo-prueba-recepcion';
  const provision = (id: number, username: string) => [
    '--import', 'tsx', 'src/scripts/provisionRecepcionAdmin.ts', String(id), username, 'Administrador de prueba',
  ];
  for (const [id, username] of [[businessA.insertId, 'ALMACEN_A'], [businessB.insertId, 'almacen_b']] as const) {
    const output = execFileSync(process.execPath, provision(id, username), {
      input: password + '\n', encoding: 'utf8',
    });
    assert.match(output, /Administrador de Recepción creado/);
    assert.ok(!output.includes(password));
  }
  const duplicate = spawnSync(process.execPath, provision(businessA.insertId, 'almacen_a'), {
    input: 'contraseña-de-prueba-distinta\n', encoding: 'utf8',
  });
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.stderr, /ya existe/);

  const prefix = '/api/recepcion';
  const login = (username: string, secret = password, status = 200) =>
    call(prefix + '/login', status, { method: 'POST', body: { username, password: secret } });
  const admin = await login('  ALMACEN_A  ');
  assert.equal(admin.user.role, 'admin');
  assert.equal(admin.user.businessName, 'Recepción A');
  assert.equal(admin.user.businessId, businessA.insertId);
  assert.equal(admin.user.username, 'almacen_a');
  assert.ok(Date.parse(admin.expiresAt) > Date.now());
  assert.deepEqual((await call(prefix + '/me', 200, { token: admin.token })).user, admin.user);
  assert.deepEqual(Object.keys(admin.user).sort(),
    ['businessId', 'businessName', 'id', 'name', 'role', 'textSize', 'username'].sort());

  const designerInput = { username: 'DISEÑO', name: 'Diseñador A', role: 'designer', password };
  const create = (body: unknown, token: string, status = 201) =>
    call(prefix + '/users', status, { method: 'POST', body, token });
  await create(designerInput, admin.token, 400);
  const designerData = { ...designerInput, username: 'DISENO_A' };
  await create({ ...designerData, businessId: businessB.insertId }, admin.token, 400);
  const { user: created } = await create(designerData, admin.token);
  assert.equal(created.businessId, admin.user.businessId);
  const designer = await login('diseno_a');
  assert.equal(designer.user.role, 'designer');
  await call(prefix + '/users', 403, { token: designer.token });
  await create({ ...designerData, username: 'otro' }, designer.token, 403);

  const preferences = { method: 'PUT', token: designer.token, body: { textSize: 'very-large' } };
  assert.equal((await call(prefix + '/preferences', 200, preferences)).user.textSize, 'very-large');
  const repeat = await call(prefix + '/preferences', 200, preferences);
  assert.equal(repeat.user.textSize, 'very-large');
  await call(prefix + '/preferences', 400, { ...preferences, body: { textSize: 'huge', role: 'admin' } });
  assert.equal((await login('diseno_a')).user.textSize, 'very-large');
  assert.equal((await call(prefix + '/me', 200, { token: admin.token })).user.textSize, 'normal');

  const adminB = await login('almacen_b');
  const { users } = await call(prefix + '/users', 200, { token: adminB.token });
  assert.deepEqual(users.map((user: { username: string }) => user.username), ['almacen_b']);

  await t.test('registra productos y lotes, y sincroniza el arte con permisos por empresa', async () => {
    const photo = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==';
    const catalog = prefix + '/catalog';
    const send = (body: unknown, token: string = admin.token, status = 200) =>
      call(catalog + '/sync', status, { method: 'POST', body, token });
    const read = (token: string = admin.token) => call(catalog, 200, { token });
    const category = { id: randomUUID(), name: 'Iluminación' };
    const supplier = { id: randomUUID(), name: 'Proveedor', phone: '70123456', nit: '12345', address: '', contact: 'Amelia' };
    const product = {
      id: randomUUID(), name: 'Plafón', subtitle: 'Luz de techo', description: 'Exclusivo para interiores',
      categoryId: category.id, finishes: [{ name: 'Purpura', color: '#523DF2' }],
      sizes: [{ diameterCm: 20, powerW: 5.5, measureMm: null }], tones: ['Cálida'], salePrice: 45.05,
    };
    const initialLot = {
      id: randomUUID(), productId: product.id, supplierId: supplier.id, receivedOn: '2026-11-20',
      quantity: 10, unitCost: 30,
    };
    const createdOn = '2026-12-01';
    const registerProduct = { id: randomUUID(), kind: 'save-product', product, createdOn, photo, firstLot: initialLot, category, supplier };
    const photoPath = catalog + '/products/' + product.id + '/photo';
    await call(catalog, 401);
    await send(registerProduct, designer.token, 403);
    await send({ ...registerProduct, photo: undefined }, admin.token, 400);
    await send({ ...registerProduct, photo: Buffer.alloc(500_001).toString('base64') }, admin.token, 400);
    await send({ ...registerProduct, createdOn: '2026-02-30' }, admin.token, 400);
    await send({ ...registerProduct, firstLot: { ...initialLot, receivedOn: '2026-02-30' } }, admin.token, 400);
    await send({ ...registerProduct, supplier: undefined }, admin.token, 404);
    assert.deepEqual(await read(), { role: 'admin', categories: [], suppliers: [], products: [], lots: [], units: [], costings: [] });

    assert.deepEqual(await send(registerProduct), { ok: true });
    assert.deepEqual(await send(registerProduct), { ok: true });
    await send({ ...registerProduct, product: { ...product, salePrice: 40 } }, admin.token, 409);
    const secondLot = { ...initialLot, id: randomUUID(), receivedOn: '2026-11-27', quantity: 5, unitCost: 36 };
    const registerLot = { id: randomUUID(), kind: 'add-lot', lot: secondLot };
    await send(registerLot, designer.token, 403);
    await Promise.all([send(registerLot), send(registerLot)]);
    await send({ ...registerLot, id: randomUUID() });
    await send({ ...registerLot, id: randomUUID(), lot: { ...secondLot, quantity: 4 } }, admin.token, 409);
    await send({ ...registerLot, id: randomUUID(), lot: { ...secondLot, unitCost: 27.005 } }, admin.token, 400);
    await send({ ...registerLot, id: randomUUID(), lot: { ...secondLot, quantity: 0 } }, admin.token, 400);

    const data = await read();
    assert.deepEqual(data.categories, [category]);
    assert.deepEqual(data.suppliers, [supplier]);
    assert.deepEqual(data.products, [{ ...product, unit: 'Unidad', measurements: [], createdOn, artDone: false, photoVersion: registerProduct.id }]);
    assert.deepEqual(data.lots, [secondLot, initialLot].map(lot => ({ ...lot, unit: 'Unidad' })));
    const weightedCost = data.lots.reduce((sum: number, lot: typeof initialLot) => sum + lot.quantity * lot.unitCost, 0);
    const received = data.lots.reduce((sum: number, lot: typeof initialLot) => sum + lot.quantity, 0);
    assert.equal(weightedCost / received, 32);

    const edit = { id: randomUUID(), kind: 'save-product', product: { ...product, name: 'Plafón para sala', salePrice: 46.1 } };
    await send(edit);
    assert.deepEqual((await read()).products, [{ ...edit.product, unit: 'Unidad', measurements: [], createdOn, artDone: false, photoVersion: registerProduct.id }]);
    assert.deepEqual(await call(photoPath, 200, { token: admin.token }), { base64: photo, version: registerProduct.id });
    const replacePhoto = { ...edit, id: randomUUID(), photo };
    await send(replacePhoto);
    const designerView = await read(designer.token);
    assert.equal(designerView.role, 'designer');
    assert.deepEqual(designerView.categories, [category]);
    assert.equal(designerView.products[0].name, edit.product.name);
    assert.equal('salePrice' in designerView.products[0], false);
    assert.equal('createdOn' in designerView.products[0], false);
    assert.deepEqual(designerView.suppliers, []);
    assert.deepEqual(designerView.lots, []);
    assert.deepEqual(await call(photoPath, 200, { token: designer.token }), { base64: photo, version: replacePhoto.id });

    assert.deepEqual(await read(adminB.token), { role: 'admin', categories: [], suppliers: [], products: [], lots: [], units: [], costings: [] });
    await call(photoPath, 404, { token: adminB.token });
    await send(registerLot, adminB.token, 404);
    await call(photoPath, 401);

    const designerBAccount = { ...designerData, username: 'DISENO_B' };
    await create(designerBAccount, adminB.token);
    const designerB = await login('diseno_b');
    const markArt = { id: randomUUID(), kind: 'set-art', productId: product.id, done: true };
    await send(markArt, designerB.token, 404);
    const reset = { ...markArt, id: randomUUID(), done: false };
    await send(reset, designer.token, 403);
    await Promise.all([send(markArt, designer.token), send(markArt, designer.token)]);
    assert.equal((await read()).products[0].artDone, true);
    await send({ ...edit, id: randomUUID() });
    assert.equal((await read(designer.token)).products[0].artDone, true);
    await send(reset);
    await send(markArt, designer.token);
    assert.equal((await read()).products[0].artDone, false, 'Reenviar una marca aceptada no revierte el restablecimiento posterior');
    await send({ ...markArt, id: randomUUID() }, designer.token);
    assert.equal((await read(designer.token)).products[0].artDone, true);

    const legacyProduct = { ...product, id: randomUUID(), name: 'Plafón previo' };
    const legacyLot = { ...initialLot, id: randomUUID(), productId: legacyProduct.id };
    const legacyOperation = { ...registerProduct, id: randomUUID(), product: legacyProduct, createdOn: undefined, firstLot: legacyLot };
    await send(legacyOperation);
    const legacyInCatalog = async () => (await read()).products.find((item: { id: string }) => item.id === legacyProduct.id);
    assert.equal((await legacyInCatalog()).createdOn, legacyLot.receivedOn);
    await db.execute('UPDATE recepcion_products SET created_on = NULL WHERE business_id = ? AND id = ?', [businessA.insertId, legacyProduct.id]);
    const migration = '033_recepcion_product_registration_date';
    await db.execute('DELETE FROM schema_migrations WHERE version = ?', [migration]);
    assert.deepEqual(await runMigrations(), [migration]);
    await send({ ...registerLot, id: randomUUID(), lot: { ...legacyLot, id: randomUUID(), receivedOn: '2026-10-04' } });
    await send(legacyOperation);
    assert.equal((await legacyInCatalog()).createdOn, legacyLot.receivedOn);
  });

  await t.test('sincroniza unidades y costos, conserva medidas y evita mezclar unidades del PPP', async () => {
    const catalog = prefix + '/catalog';
    const read = (token = admin.token) => call(catalog, 200, { token });
    const send = (body: unknown, token = admin.token, status = 200) => call(catalog + '/sync', status, { method: 'POST', token, body });
    const unitOperation = { id: randomUUID(), kind: 'save-unit', name: 'Fardo' };
    await send(unitOperation, designer.token, 403);
    await send(unitOperation);
    await send(unitOperation);
    await send({ ...unitOperation, id: randomUUID(), name: 'FARDO' });
    await send({ ...unitOperation, id: randomUUID(), name: 'x'.repeat(21) }, admin.token, 400);
    assert.equal((await read()).units.filter((name: string) => name.toLowerCase() === 'fardo').length, 1);

    const initial = await read();
    const source = initial.products[0];
    const image = await call(catalog + '/products/' + source.id + '/photo', 200, { token: admin.token });
    const product = { id: randomUUID(), name: 'Harina', subtitle: '', description: '', categoryId: source.categoryId,
      finishes: [], sizes: [], tones: [], salePrice: 8, unit: 'Kg',
      measurements: [{ name: 'Peso del saco', value: 25, unit: 'Kg' }, { name: 'Temperatura', value: -5.5, unit: '°C' }] };
    const lot = { id: randomUUID(), productId: product.id, supplierId: initial.suppliers[0].id,
      receivedOn: '2026-12-04', quantity: 10, unitCost: 2.5, unit: 'Kg' };
    const register = { id: randomUUID(), kind: 'save-product', product, photo: image.base64, firstLot: lot };
    await send({ ...register, firstLot: { ...lot, unit: 'Caja' } }, admin.token, 400);
    assert.equal((await read()).products.some((item: { id: string }) => item.id === product.id), false);
    await send(register);
    await send({ id: randomUUID(), kind: 'add-lot', lot: { ...lot, id: randomUUID(), quantity: 5, unitCost: 4, unit: 'Caja' } }, admin.token, 400);
    await send({ id: randomUUID(), kind: 'add-lot', lot: { ...lot, id: randomUUID(), quantity: 5, unitCost: 4 } });
    await send({ id: randomUUID(), kind: 'save-product', product: { ...product, unit: 'Litro' } }, admin.token, 400);
    const { unit: _unit, measurements: _measurements, ...legacyProduct } = product;
    await send({ id: randomUUID(), kind: 'save-product', product: { ...legacyProduct, description: 'Actualizado desde una versión anterior' } });
    const updated = (await read()).products.find((item: { id: string }) => item.id === product.id);
    assert.equal(updated.unit, 'Kg');
    assert.deepEqual(updated.measurements, product.measurements);

    const costing = { id: randomUUID(), name: 'Pan artesanal', quantityProduced: 4, unit: 'Unidad',
      materials: [{ id: randomUUID(), name: 'Harina', productId: product.id, quantity: 2, unit: 'Kg', unitCost: 3 }],
      labor: [{ id: randomUUID(), name: 'Trabajo', amount: 4 }],
      expenses: [{ id: randomUUID(), name: 'Energía', amount: 2 }] };
    const operation = { id: randomUUID(), kind: 'save-costing', costing };
    await send(operation, designer.token, 403);
    await send({ ...operation, costing: { ...costing, totals: { total: 0 } } }, admin.token, 400);
    await send(operation);
    await send(operation);
    const saved = await read();
    assert.equal(saved.costings.length, 1);
    assert.deepEqual(saved.costings[0].totals, { materials: 6, labor: 4, expenses: 2, total: 12, unitCost: 3 });
    assert.deepEqual((await read(designer.token)).costings, []);
    await send({ ...operation, id: randomUUID(), costing: { ...costing, quantityProduced: 6 } });
    assert.equal((await read()).costings[0].totals.unitCost, 2);
    assert.equal((await read()).lots.length, saved.lots.length, 'Calcular producción no registra ni consume lotes.');
    await send({ ...operation, id: randomUUID() }, adminB.token, 400);
    assert.deepEqual((await read(adminB.token)).costings, []);
    assert.deepEqual((await read(adminB.token)).units, []);
  });

  await t.test('la lectura de fichas exige administrador, aísla empresas y recupera reintentos sin duplicar llamadas de IA', async () => {
    const photo = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
    const sheet = { name: 'Plafón escaneado', subtitle: null, description: null, category: null,
      finishes: [], sizes: [], tones: [], unitCost: null, salePrice: null, quantity: null, supplier: null };
    const body = { scanId: randomUUID(), base64: photo };
    const scan = (input: unknown, token: string | undefined = admin.token, status = 200) =>
      call(prefix + '/scan', status, { method: 'POST', body: input, token });
    let calls = 0;
    let release!: () => void;
    let started!: () => void;
    const didStart = new Promise<void>(resolve => { started = resolve; });
    const unblock = new Promise<void>(resolve => { release = resolve; });
    scanReader = async image => { calls++; assert.equal(image.ext, 'png'); started(); await unblock; return sheet; };
    await call(prefix + '/scan', 401, { method: 'POST', body });
    await scan(body, designer.token, 403);
    await scan({ ...body, base64: 'no-es-una-imagen' }, admin.token, 400);
    await scan({ ...body, businessId: businessB.insertId }, admin.token, 400);
    assert.equal(calls, 0);
    const before = await call(prefix + '/catalog', 200, { token: admin.token });
    const first = scan(body);
    await didStart;
    try { await scan(body, admin.token, 409); } finally { release(); }
    assert.deepEqual(await first, { sheet });
    assert.deepEqual(await scan(body), { sheet });
    assert.equal(calls, 1);
    await scan({ ...body, base64: Buffer.from([255, 216, 255, 1]).toString('base64') }, admin.token, 409);
    assert.equal(calls, 1);
    assert.deepEqual(await call(prefix + '/catalog', 200, { token: admin.token }), before, 'La lectura no registra productos ni lotes.');
    assert.deepEqual(await scan(body, adminB.token), { sheet });
    assert.equal(calls, 2, 'Cada empresa tiene su propio resultado.');

    const retry = { ...body, scanId: randomUUID() };
    const { ApiError } = await import('../src/middlewares/errorHandler');
    scanReader = async () => { calls++; throw new ApiError(503, 'El lector no está disponible.'); };
    await scan(retry, admin.token, 503);
    scanReader = async () => { calls++; return sheet; };
    assert.deepEqual(await scan(retry), { sheet });
    assert.equal(calls, 4);
    assert.deepEqual(await scan(retry), { sheet });
    assert.equal(calls, 4);

    // Una conexión interrumpida puede recuperar una reserva cuyo plazo ya terminó.
    const expired = randomUUID();
    const { createHash } = await import('node:crypto');
    await db.execute(`INSERT INTO recepcion_sheet_scans
      (business_id,user_id,scan_id,image_hash,state,lease_token,started_at)
      VALUES (?,?,?,?,'pending',?,UTC_TIMESTAMP() - INTERVAL 121 SECOND)`,
    [businessA.insertId, admin.user.id, expired, createHash('sha256').update(Buffer.from(photo, 'base64')).digest('hex'), randomUUID()]);
    assert.deepEqual(await scan({ ...body, scanId: expired }), { sheet });
    assert.equal(calls, 5);
  });

  const lumis = await call('/api/auth/register', 201, {
    method: 'POST', body: { name: 'Usuario Lumis', username: 'solo_lumis', password },
  });
  await call('/api/auth/me', 401, { token: designer.token });
  await call('/api/auth/me', 401, { token: admin.token });
  await call(prefix + '/me', 401, { token: lumis.token });
  await login('solo_lumis', password, 401);
  await login('diseno_a', 'contraseña-incorrecta', 401);
  await db.execute('UPDATE recepcion_users SET enabled = 0 WHERE id = ?', [designer.user.id]);
  await call(prefix + '/me', 401, { token: designer.token });
  await login('diseno_a', password, 401);

  // La ventana de intentos limita el acceso y se recupera al terminar el plazo.
  await db.execute('UPDATE recepcion_users SET login_attempts = 10, login_window_started = UTC_TIMESTAMP() WHERE id = ?', [adminB.user.id]);
  await login('almacen_b', password, 429);
  await db.execute('UPDATE recepcion_users SET login_window_started = UTC_TIMESTAMP() - INTERVAL 16 MINUTE WHERE id = ?', [adminB.user.id]);
  await login('almacen_b');
});
