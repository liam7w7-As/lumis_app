import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { ReceptionSheet, ReceptionSheetReader } from '../src/lib/recepcionVision';
import type { QuoteImageReader } from '../src/lib/quoteVision';

const sheet = (name = 'Ficha revisada'): ReceptionSheet => ({
  name, subtitle: null, description: 'Datos visibles', category: null, finishes: [], sizes: [], tones: [],
  unit: 'Caja', measurements: [{ name: 'Peso', value: 0, unit: 'kg' }],
  unitCost: null, salePrice: 0, quantity: null, supplier: null,
});
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test('el escaneo de Recepción integrada comparte cupos, reservas y sesiones con Lumis', {
  skip: process.env.LUMIS_INTEGRATION_TEST !== '1', timeout: 180000,
}, async t => {
  await import('dotenv/config');
  const host = process.env.DB_HOST || 'localhost';
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(host), 'Esta prueba solo admite MySQL local.');
  const database = 'lumis_reception_scan_test_' + process.pid + '_' + Date.now();
  process.env.DB_NAME = database;
  process.env.JWT_SECRET = 'reception-scan-test-only-' + database;
  process.env.OPENAI_API_KEY = 'fake-test-key-never-sent';
  const { config } = await import('../src/config');
  const mysql = await import('mysql2/promise');
  const db = await mysql.createConnection({ host, port: config.db.port, user: config.db.user,
    password: config.db.password, multipleStatements: true });
  let closeServer: (() => Promise<void>) | undefined;
  let closePool: (() => Promise<void>) | undefined;
  const gates = new Set<() => void>();
  t.after(async () => {
    gates.forEach(release => release());
    await closeServer?.();
    await closePool?.();
    assert.match(database, /^lumis_reception_scan_test_\d+_\d+$/);
    await db.query('DROP DATABASE IF EXISTS ' + database);
    await db.end();
  });
  const { runMigrations } = await import('../src/db/migrate');
  await runMigrations();
  await db.changeUser({ database });
  const { pool } = await import('../src/db/pool');
  closePool = () => pool.end();
  const { hashPassword } = await import('../src/lib/password');
  const { signToken } = await import('../src/lib/jwt');
  const { createRecepcionUser } = await import('../src/lib/recepcionAccounts');
  const { monthKey } = await import('../src/lib/plans');
  const { ApiError } = await import('../src/middlewares/errorHandler');
  const { createApp } = await import('../src/app');
  let receptionReads = 0, quoteReads = 0, chatReads = 0;
  let receptionReader: ReceptionSheetReader = async () => sheet();
  let quoteReader: QuoteImageReader = async () => [{ name: 'Artículo', quantity: 1, unit: null, unitPrice: 0, codigoInterno: null }];
  const server = createApp({
    receptionSheetReader: async image => { receptionReads++; return receptionReader(image); },
    assistantChatReader: async (input, _canImport, accountName) => {
      chatReads++;
      if (input.businessTools) return { text: 'Voy a buscar focos.', action: 'none', mode: null, percent: null, exportPdf: false,
        task: { kind: 'find_products', query: 'foco' } };
      if (input.photo) {
        assert.equal(input.attachment, 'photo');
        assert.equal(input.photo.ext, 'png');
        assert.equal(accountName, 'Ana Pérez');
        return { text: 'Veo la foto, Ana.', action: 'product', mode: null, percent: null, exportPdf: false };
      }
      return { text: 'Puedo preparar ese catálogo.', action: 'catalog', mode: 'markup', percent: 20, exportPdf: input.attachment === 'excel' };
    },
    quoteImageReader: async image => { quoteReads++; return quoteReader(image); },
  }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  closeServer = () => new Promise<void>((resolve, reject) => {
    server.closeAllConnections();
    server.close(error => error ? reject(error) : resolve());
  });
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  const prefix = '/api/modules/recepcion';
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]).toString('base64');
  const otherImage = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 2]).toString('base64');
  const call = async (route: string, token?: string, method = 'GET', body?: unknown, status = 200) => {
    const response = await fetch(base + route, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json();
    assert.equal(response.status, status, route + ': ' + JSON.stringify(result));
    if (route.startsWith(prefix)) assert.equal(response.headers.get('Cache-Control'), 'no-store');
    return result;
  };
  const business = async (name: string) => {
    const [row] = await db.execute<ResultSetHeader>('INSERT INTO business (nombre) VALUES (?)', [name]);
    return row.insertId;
  };
  const businessA = await business('Escaneo Lumis A'), businessB = await business('Escaneo Lumis B');
  const legacyBusiness = await business('Recepción independiente');
  const password = 'scan-integration-test-only';
  const passwordHash = await hashPassword(password);
  const account = async (businessId: number, username: string, role = 'admin') => {
    const [row] = await db.execute<ResultSetHeader>(
      'INSERT INTO users (business_id,name,username,email,password_hash,role) VALUES (?,?,?,?,?,?)',
      [businessId, username, username, null, passwordHash, role]);
    return { id: row.insertId, token: signToken(row.insertId) };
  };
  const admin = await account(businessA, 'scan_owner'), other = await account(businessB, 'scan_other');
  const seller = await account(businessA, 'scan_seller', 'seller');
  await db.execute("INSERT INTO business_licenses (business_id,plan) VALUES (?,'free'),(?,'free')", [businessA, businessB]);
  const legacy = await createRecepcionUser(legacyBusiness, { name: 'Legacy', username: 'scan_legacy', password, role: 'admin' });
  assert.ok(legacy);
  const legacySession = await call('/api/recepcion/login', undefined, 'POST', { username: 'scan_legacy', password });
  const session = (await call(prefix + '/session', admin.token)).session;
  assert.notEqual(session.memberId, admin.id, 'La licencia usa el ID Lumis, no el ID de miembro.');
  const scan = (scanId = randomUUID(), status = 200, token = admin.token, base64 = image) =>
    call(prefix + '/scan', token, 'POST', { scanId, base64 }, status);
  const quote = (scanId = randomUUID(), status = 200) =>
    call('/api/quotes/scan', admin.token, 'POST', { scanId, base64: image }, status);
  const usage = async (businessId = businessA, period = 'lifetime') => {
    const [rows] = await db.query<RowDataPacket[]>(
      "SELECT used FROM license_usage WHERE business_id=? AND meter='scans' AND period_key=?", [businessId, period]);
    return Number(rows[0]?.used ?? 0);
  };
  const reset = async (used = 0) => {
    await db.execute("UPDATE business_licenses SET plan='free',status='active',expires_at=NULL WHERE business_id=?", [businessA]);
    await db.execute("INSERT INTO license_usage (business_id,meter,period_key,used) VALUES (?,'scans','lifetime',?) ON DUPLICATE KEY UPDATE used=VALUES(used)", [businessA, used]);
    receptionReader = async () => sheet();
    quoteReader = async () => [{ name: 'Artículo', quantity: 1, unit: null, unitPrice: 0, codigoInterno: null }];
  };
  const waitReader = (kind: 'reception' | 'quote') => {
    const started = deferred(), finish = deferred();
    gates.add(finish.resolve);
    if (kind === 'reception') receptionReader = async () => { started.resolve(); await finish.promise; return sheet(); };
    else quoteReader = async () => { started.resolve(); await finish.promise; return [{ name: 'Artículo', quantity: 1, unit: null, unitPrice: 0, codigoInterno: null }]; };
    return { started: started.promise, finish: finish.resolve };
  };

  await t.test('solo acepta administradores Lumis y valida fotos antes de usar IA', async () => {
    await call(prefix + '/scan', undefined, 'POST', { scanId: randomUUID(), base64: image }, 401);
    await scan(randomUUID(), 401, legacySession.token);
    await call('/api/recepcion/scan', admin.token, 'POST', { scanId: randomUUID(), base64: image }, 401);
    await scan(randomUUID(), 403, seller.token);
    for (const access of ['view', 'design']) {
      await call(prefix + '/access/' + seller.id, admin.token, 'PUT', { access });
      assert.equal((await scan(randomUUID(), 403, seller.token)).code, 'RECEPTION_ACTION_DENIED');
    }
    await call(prefix + '/scan', admin.token, 'POST', { scanId: randomUUID(), base64: image, businessId: businessB }, 400);
    await scan(randomUUID(), 400, admin.token, 'archivo-invalido');
    const oversized = Buffer.alloc(500001); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(oversized);
    await scan(randomUUID(), 413, admin.token, oversized.toString('base64'));
    assert.equal(receptionReads, 0);
    assert.equal((await call(prefix + '/session', admin.token)).session.permissions.scan, true);
  });

  await t.test('cobra una sola vez, conserva campos vacíos y recupera la lectura con el cupo agotado', async () => {
    const id = randomUUID(), before = receptionReads;
    const first = await scan(id);
    assert.deepEqual(first.sheet, sheet());
    assert.equal(await usage(), 1);
    await reset(5);
    assert.deepEqual(await scan(id), first);
    assert.equal(receptionReads, before + 1);
    assert.equal((await scan(id, 409, admin.token, otherImage)).code, 'SCAN_ID_REUSED');
    assert.equal((await scan(randomUUID(), 403)).code, 'PLAN_LIMIT_REACHED');
    assert.equal((await call(prefix + '/session', admin.token)).session.permissions.scan, false);
    assert.equal(await usage(), 5);
    const isolated = await scan(id, 200, other.token);
    assert.deepEqual(isolated.sheet, sheet());
    assert.equal(await usage(businessB), 1);
    const [products] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM recepcion_products WHERE business_id=?', [businessA]);
    assert.equal(Number(products[0].total), 0, 'Escanear no registra mercadería sin confirmación.');
  });

  await t.test('la última reserva de Recepción bloquea cotizaciones y lecturas duplicadas', async () => {
    await reset(4);
    const gate = waitReader('reception'), id = randomUUID(), quoteBefore = quoteReads;
    const running = scan(id);
    await gate.started;
    assert.equal((await scan(id, 409)).code, 'SCAN_PENDING');
    assert.equal((await scan(randomUUID(), 409)).code, 'SCAN_PENDING');
    assert.equal((await quote(randomUUID(), 409)).code, 'SCAN_PENDING');
    assert.equal(quoteReads, quoteBefore);
    gate.finish(); await running;
    assert.equal(await usage(), 5);
  });

  await t.test('la reserva de cotización también protege el último cupo frente a Recepción', async () => {
    await reset(4);
    const gate = waitReader('quote'), before = receptionReads;
    const running = quote();
    await gate.started;
    assert.equal((await scan(randomUUID(), 409)).code, 'SCAN_PENDING');
    assert.equal(receptionReads, before);
    gate.finish(); await running;
    assert.equal(await usage(), 5);
  });

  await t.test('dos módulos pueden consumir las dos últimas reservas sin sobrepasar el cupo', async () => {
    await reset(3);
    const receptionGate = waitReader('reception'), quoteGate = waitReader('quote');
    const first = scan(); await receptionGate.started;
    const second = quote(); await quoteGate.started;
    await scan(randomUUID(), 409);
    receptionGate.finish(); quoteGate.finish(); await Promise.all([first, second]);
    assert.equal(await usage(), 5);
  });

  await t.test('el fallo del proveedor libera reserva y no cobra hasta que el mismo escaneo finaliza', async () => {
    await reset(4);
    const id = randomUUID();
    receptionReader = async () => { throw new ApiError(503, 'Proveedor no disponible', 'SCAN_PROVIDER_UNAVAILABLE'); };
    await scan(id, 503);
    assert.equal(await usage(), 4);
    const [rows] = await db.query<RowDataPacket[]>('SELECT state FROM recepcion_sheet_scans WHERE business_id=? AND user_id=? AND scan_id=?', [businessA, session.memberId, id]);
    assert.equal(rows[0].state, 'failed');
    receptionReader = async () => sheet('Recuperada');
    assert.equal((await scan(id)).sheet.name, 'Recuperada');
    assert.equal(await usage(), 5);
  });

  await t.test('una respuesta vieja no pisa una lectura recuperada ni consume dos veces', async () => {
    await reset();
    const id = randomUUID(), gate = waitReader('reception');
    const old = scan(id, 409); await gate.started;
    await db.execute('UPDATE recepcion_sheet_scans SET started_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 121 SECOND) WHERE business_id=? AND user_id=? AND scan_id=?', [businessA, session.memberId, id]);
    receptionReader = async () => sheet('Resultado nuevo');
    const current = await scan(id);
    gate.finish();
    assert.equal((await old).code, 'SCAN_PENDING');
    assert.deepEqual(await scan(id), current);
    assert.equal(await usage(), 1);
  });

  await t.test('deshabilitar o bajar el rol durante la lectura impide entregar o cobrar el resultado', async () => {
    for (const change of ['disabled', 'role'] as const) {
      await reset();
      const gate = waitReader('reception');
      const running = scan(randomUUID(), change === 'disabled' ? 401 : 403); await gate.started;
      if (change === 'disabled') await db.execute('UPDATE users SET enabled=0 WHERE id=?', [admin.id]);
      else await db.execute("UPDATE users SET role='seller' WHERE id=?", [admin.id]);
      gate.finish(); await running;
      assert.equal(await usage(), 0);
      await db.execute("UPDATE users SET enabled=1,role='admin' WHERE id=?", [admin.id]);
    }
  });

  await t.test('al vencer la licencia durante IA el resultado queda sin cargo y la sesión permite consulta', async () => {
    await reset();
    await db.execute("UPDATE business_licenses SET plan='pro',expires_at='2099-01-01' WHERE business_id=?", [businessA]);
    const before = await usage(businessA, monthKey());
    const gate = waitReader('reception'), running = scan(randomUUID(), 403); await gate.started;
    await db.execute("UPDATE business_licenses SET expires_at='2000-01-01' WHERE business_id=?", [businessA]);
    gate.finish(); assert.equal((await running).code, 'LICENSE_EXPIRED');
    assert.equal(await usage(businessA, monthKey()), before);
    const readonly = (await call(prefix + '/session', admin.token)).session;
    assert.equal(readonly.readOnly, true); assert.equal(readonly.permissions.scan, false);
  });

  await t.test('los periodos mensuales se respetan y Recepción independiente sigue sin licencia ni cupos', async () => {
    await reset(5);
    await db.execute("UPDATE business_licenses SET plan='pro',expires_at='2099-01-01' WHERE business_id=?", [businessB]);
    await db.execute("INSERT INTO license_usage (business_id,meter,period_key,used) VALUES (?,'scans','1900-01',50)", [businessB]);
    await scan(randomUUID(), 200, other.token);
    assert.equal(await usage(businessB, monthKey()), 1);
    receptionReader = async () => sheet();
    for (let i = 0; i < 6; i++) await call('/api/recepcion/scan', legacySession.token, 'POST', { scanId: randomUUID(), base64: image });
    assert.equal(await usage(legacyBusiness), 0);
    const [rows] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM recepcion_sheet_scans WHERE business_id=? AND period_key IS NULL', [legacyBusiness]);
    assert.equal(Number(rows[0].total), 6);
    assert.equal(await usage(), 5);
    const sql = await fs.readFile(path.join(process.cwd(), 'migrations', '038_recepcion_scan_reservations.sql'), 'utf8');
    await db.query(sql); await db.query(sql);
    assert.equal(await usage(), 5);
  });

  await t.test('el asistente exige acceso individual y guarda una sola vez por ficha', async () => {
    await reset();
    const prefix = '/api/assistant';
    const scanId = randomUUID();
    const read = (id: string, status = 200) => call(prefix + '/product-sheet', admin.token, 'POST', { scanId: id, base64: image }, status);
    const save = (token: string, body: object, status = 200) => call(prefix + '/products', token, 'POST', body, status);
    const { adminOrigin, cookieName, newSession, sessionHash } = await import('../src/lib/platformAuth');
    const [operator] = await db.execute<ResultSetHeader>(
      'INSERT INTO platform_admins(username,name,password_hash) VALUES (?,?,?)',
      ['qa-beta-panel', 'QA Beta', passwordHash],
    );
    const sessionToken = newSession();
    await db.execute('INSERT INTO platform_sessions(token_hash,admin_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 HOUR))',
      [sessionHash(sessionToken), operator.insertId]);
    const toggle = async (company: number, user: number, enabled: boolean, status = 200, authenticated = true) => {
      const response = await fetch(base + '/api/platform/businesses/' + company + '/users/' + user + '/assistant-beta', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: adminOrigin(),
          ...(authenticated ? { Cookie: cookieName() + '=' + sessionToken } : {}) },
        body: JSON.stringify({ enabled }),
      });
      assert.equal(response.status, status, await response.text());
    };
    assert.equal((await call(prefix + '/access', admin.token)).enabled, false);
    const chat = (token: string, status = 200) => call(prefix + '/chat', token, 'POST',
      { turns: [{ role: 'user', text: 'Súmale 20 por ciento y pásame el PDF' }], attachment: 'excel' }, status);
    assert.equal((await chat(admin.token, 403)).code, 'ASSISTANT_DISABLED');
    assert.equal(chatReads, 0);
    assert.equal((await read(scanId, 403)).code, 'ASSISTANT_DISABLED');
    await toggle(businessA, admin.id, true, 401, false);
    await toggle(businessB, admin.id, true, 404);
    await toggle(businessA, admin.id, true);
    await toggle(businessB, other.id, true);
    assert.equal((await call(prefix + '/access', admin.token)).enabled, true);
    assert.equal((await call(prefix + '/access', seller.token)).enabled, false);
    const reply = await chat(admin.token);
    await db.execute('UPDATE users SET name=? WHERE id=?', ['Ana Pérez', admin.id]);
    const photoReply = await call(prefix + '/chat', admin.token, 'POST', {
      turns: [{ role: 'user', text: 'Te envío esta foto.' }], attachment: 'photo', photoBase64: image,
    });
    assert.equal(photoReply.text, 'Veo la foto, Ana.');
    assert.equal(photoReply.action, 'product');
    assert.deepEqual(reply.pricing, { mode: 'markup', percent: 20, rounding: 'cent' });
    assert.equal(reply.action, 'catalog');
    assert.equal(reply.exportPdf, true);
    await toggle(businessA, seller.id, true);
    assert.equal((await chat(seller.token)).action, 'none');
    assert.equal(await usage(), 0, 'Conversar no consume una lectura de ficha ni guarda datos.');
    await toggle(businessA, seller.id, false);
    receptionReader = async () => ({ ...sheet('Plafón de prueba'), salePrice: null, unitCost: 12 });
    const before = receptionReads;
    await read(scanId);
    await read(scanId);
    assert.equal(await usage(), 1);
    assert.equal(receptionReads, before + 1);
    await save(other.token, { scanId }, 404);
    const review = await save(admin.token, { scanId });
    assert.equal(review.state, 'review');
    assert.equal(review.price, null, 'El costo no puede rellenar el precio de venta.');
    const created = await save(admin.token, { scanId, price: 0 }, 201);
    assert.equal(created.product.price, 0);
    assert.equal(created.product.unit, 'Caja');
    assert.match(created.product.description, /Peso: 0 kg/);
    const list = await call('/api/products?search=' + encodeURIComponent(created.product.name), admin.token);
    assert.deepEqual(list.products.map((row: RowDataPacket) => row.id), [created.product.id]);
    assert.equal((await save(admin.token, { scanId, price: 10 })).product.id, created.product.id);
    const duplicate = randomUUID();
    receptionReader = async () => sheet(created.product.name);
    await read(duplicate);
    assert.equal((await save(admin.token, { scanId: duplicate })).candidates[0].id, created.product.id);
    const fresh = randomUUID();
    receptionReader = async () => sheet('Otra ficha con precio');
    await read(fresh);
    const preview = await save(admin.token, { scanId: fresh, preview: true });
    assert.equal(preview.state, 'review');
    const beforeConfirm = await call('/api/products?search=' + encodeURIComponent('Otra ficha con precio'), admin.token);
    assert.equal(beforeConfirm.products.length, 0);
    assert.equal((await save(admin.token, { scanId: fresh }, 201)).state, 'saved');

    await reset(4);
    const gate = waitReader('reception');
    const running = read(randomUUID(), 403);
    await gate.started;
    try {
      assert.equal((await quote(randomUUID(), 409)).code, 'SCAN_PENDING');
      await toggle(businessA, admin.id, false);
      assert.equal((await save(admin.token, { scanId: duplicate }, 403)).code, 'ASSISTANT_DISABLED');
    } finally { gate.finish(); }
    assert.equal((await running).code, 'ASSISTANT_DISABLED');
    assert.equal(await usage(), 4);
  });

  await t.test('las herramientas del chat aíslan empresas, confirman cambios una sola vez y dejan auditoría', async () => {
    await reset();
    const tasks = '/api/assistant/tasks';
    await call(tasks + '/products?search=foco', admin.token, 'GET', undefined, 403);
    await db.execute('UPDATE users SET assistant_beta=1 WHERE id IN (?,?,?)', [admin.id, other.id, seller.id]);
    assert.deepEqual(await call('/api/assistant/access?capabilities=1', admin.token), { enabled: true, businessTools: true });
    const intent = await call('/api/assistant/chat', admin.token, 'POST', {
      turns: [{ role: 'user', text: 'Muéstrame los focos' }], attachment: null, businessTools: true,
    });
    assert.deepEqual(intent.task, { kind: 'find_products', query: 'foco' });
    const insertProduct = async (businessId: number, userId: number, name: string, description: string) =>
      (await db.execute<ResultSetHeader>('INSERT INTO products (business_id,user_id,name,description,price,stock,unit) VALUES (?,?,?,?,12,0,?)',
        [businessId, userId, name, description, 'Unidad']))[0].insertId;
    const first = await insertProduct(businessA, admin.id, 'Foco cálido', 'LED 12 W');
    const second = await insertProduct(businessA, admin.id, 'Foco frío', 'LED 18 W');
    const foreign = await insertProduct(businessB, other.id, 'Foco privado', 'LED 12 W');
    const found = await call(tasks + '/products?search=foco%20LED%2012', admin.token);
    assert.deepEqual(found.products.map((product: RowDataPacket) => product.id), [first]);
    assert.equal((await call(tasks + '/products?search=%25', admin.token)).total, 0);
    const price = (token: string, body: unknown, status = 200) => call(tasks + '/prices', token, 'POST', body, status);
    const changes = [{ id: first, previous: 12, price: 15 }, { id: second, previous: 12, price: 21 }];
    await price(seller.token, { operationId: randomUUID(), changes }, 403);
    await price(admin.token, { operationId: randomUUID(), changes: [changes[0], { id: foreign, previous: 12, price: 99 }] }, 404);
    assert.equal((await call(tasks + '/products?ids=' + first, admin.token)).products[0].price, 12);
    await price(admin.token, { operationId: randomUUID(), changes: [changes[0], { ...changes[1], previous: 9 }] }, 409);
    const operationId = randomUUID();
    const updated = await price(admin.token, { operationId, changes });
    assert.deepEqual((await price(admin.token, { operationId, changes })).products, updated.products);
    assert.deepEqual(updated.products.map((row: RowDataPacket) => row.price), [15, 21]);

    const [client] = await db.execute<ResultSetHeader>('INSERT INTO clients (business_id,user_id,name) VALUES (?,?,?)', [businessA, admin.id, 'Cliente del asistente']);
    const [sale] = await db.execute<ResultSetHeader>(
      "INSERT INTO sales (business_id,user_id,client_id,total,estado_pago,metodo_pago) VALUES (?,?,?,100,'por_cobrar','por_pagar')",
      [businessA, admin.id, client.insertId]);
    const id = sale.insertId;
    assert.equal((await call(tasks + '/sales?pending=1&search=asistente', admin.token)).sales[0].balance, 100);
    assert.equal((await call(tasks + '/sales?id=' + id, other.token)).count, 0);
    const confirm = async (route: string, task: string, key: string, body: unknown, status: number, token = admin.token) => {
      const response = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token, 'X-Lumis-Assistant-Task': task, 'X-Lumis-Operation-Id': key }, body: JSON.stringify(body) });
      const result = await response.json();
      assert.equal(response.status, status, JSON.stringify(result));
      return result;
    };
    const paymentId = randomUUID(), route = '/api/sales/' + id + '/payments';
    await confirm(route, 'add_payment', randomUUID(), { monto: 105 }, 409);
    const paid = await confirm(route, 'add_payment', paymentId, { monto: 25 }, 201);
    assert.deepEqual(await confirm(route, 'add_payment', paymentId, { monto: 25 }, 201), paid);
    assert.equal(paid.saldo, 75);
    assert.deepEqual(await call(tasks + '/receipts/' + paymentId, admin.token), { task: 'add_payment', quoteId: null, saleId: id });
    await call(tasks + '/receipts/' + paymentId, seller.token, 'GET', undefined, 404);
    const summary = await call(tasks + '/sales?period=mes', admin.token);
    assert.equal(summary.sold, 100);
    assert.equal(summary.receivable, 75);
    const draftId = randomUUID();
    const draft = await confirm('/api/quotes', 'draft_quote', draftId, {
      clientId: client.insertId, solicitud_id: draftId,
      items: [{ productId: first, description: 'Foco cálido', quantity: 2, unit: 'Unidad', unitPrice: 15 }],
    }, 201);
    assert.equal(draft.quote.total, 30);
    await confirm('/api/sales/' + id + '/deliver', 'delivery', randomUUID(), {}, 200);

    const categoryId = randomUUID(), receptionProduct = randomUUID(), supplierId = randomUUID(), lotId = randomUUID();
    await db.execute('INSERT INTO recepcion_categories (business_id,id,name) VALUES (?,?,?)', [businessA, categoryId, 'Focos']);
    await db.execute(`INSERT INTO recepcion_products
      (business_id,id,category_id,name,subtitle,description,finishes,sizes,tones,sale_price,photo,photo_version)
      VALUES (?,?,?,?,'','','[]','[]','[]',18,?,?)`,
    [businessA, receptionProduct, categoryId, 'Foco de Recepción', Buffer.from([255, 216, 255, 224, 255, 217]), randomUUID()]);
    const lot = { id: lotId, kind: 'add-lot', lot: { id: randomUUID(), productId: receptionProduct, supplierId, receivedOn: '2026-12-11', quantity: 2, unitCost: 10, unit: 'Unidad' },
      supplier: { id: supplierId, name: 'Proveedor', phone: '', nit: '', address: '', contact: '' } };
    await confirm(prefix + '/catalog/sync', 'receive_lot', lotId, lot, 200);
    await confirm(prefix + '/catalog/sync', 'receive_lot', lotId, lot, 200);
    const [audit] = await db.query<RowDataPacket[]>('SELECT task,user_id FROM assistant_business_audit WHERE business_id=? ORDER BY task', [businessA]);
    assert.deepEqual(audit.map(row => row.task), ['add_payment', 'change_prices', 'delivery', 'draft_quote', 'receive_lot']);
    assert.ok(audit.every(row => row.user_id === admin.id));
    await db.execute('UPDATE users SET assistant_beta=0 WHERE id=?', [admin.id]);
    await confirm(route, 'add_payment', paymentId, { monto: 25 }, 403);
  });

});
