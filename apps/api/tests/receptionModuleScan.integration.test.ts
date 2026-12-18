import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { ReceptionSheet, ReceptionSheetReader } from '../src/lib/recepcionVision';
import type { QuoteImageReader } from '../src/lib/quoteVision';
import type { AssistantChatTools } from '../src/lib/assistantArticleSearch';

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
  let chatTools: AssistantChatTools | undefined;
  let receptionReader: ReceptionSheetReader = async () => sheet();
  let quoteReader: QuoteImageReader = async () => [{ name: 'Artículo', quantity: 1, unit: null, unitPrice: 0, codigoInterno: null }];
  const server = createApp({
    receptionSheetReader: async image => { receptionReads++; return receptionReader(image); },
    assistantChatReader: async (input, _canImport, accountName, tools) => {
      chatTools = tools;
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
    assert.deepEqual(await call('/api/assistant/access?capabilities=1', admin.token), { enabled: true, businessTools: true, historySync: true, documentTools: true, productSheets: true, workflows: true, inventoryTools: true, fileImports:true, voice:true, stateful:true });
    const intent = await call('/api/assistant/chat', admin.token, 'POST', {
      turns: [{ role: 'user', text: 'Muéstrame los focos' }], attachment: null, businessTools: true,
    });
    assert.deepEqual(intent.task, { kind: 'find_products', query: 'foco' });
    const liveArticles = chatTools!;
    assert.ok(liveArticles);
    const insertProduct = async (businessId: number, userId: number, name: string, description: string) =>
      (await db.execute<ResultSetHeader>('INSERT INTO products (business_id,user_id,name,description,price,stock,unit) VALUES (?,?,?,?,12,0,?)',
        [businessId, userId, name, description, 'Unidad']))[0].insertId;
    const first = await insertProduct(businessA, admin.id, 'Foco cálido', 'LED 12 W');
    const second = await insertProduct(businessA, admin.id, 'Foco frío', 'LED 18 W');
    const foreign = await insertProduct(businessB, other.id, 'Foco privado', 'LED 12 W');
    const observed = await liveArticles.searchArticles({ query: 'foco', ids: [], page: 1 });
    assert.equal(observed.source, 'articles');
    assert.deepEqual(observed.products.map(product => product.id).sort((a, b) => a - b), [first, second]);
    assert.equal((await liveArticles.searchArticles({ query: '', ids: [foreign], page: 1 })).total, 0);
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
    assert.equal((await liveArticles.searchArticles({ query: 'Foco de Recepción', ids: [], page: 1 })).total, 0,
      'Los artículos del chat no mezclan los productos independientes de Recepción.');
    const lot = { id: lotId, kind: 'add-lot', lot: { id: randomUUID(), productId: receptionProduct, supplierId, receivedOn: '2026-12-11', quantity: 2, unitCost: 10, unit: 'Unidad' },
      supplier: { id: supplierId, name: 'Proveedor', phone: '', nit: '', address: '', contact: '' } };
    await confirm(prefix + '/catalog/sync', 'receive_lot', lotId, lot, 200);
    await confirm(prefix + '/catalog/sync', 'receive_lot', lotId, lot, 200);
    const [audit] = await db.query<RowDataPacket[]>('SELECT task,user_id FROM assistant_business_audit WHERE business_id=? ORDER BY task', [businessA]);
    assert.deepEqual(audit.map(row => row.task), ['add_payment', 'change_prices', 'create_product', 'create_product', 'delivery', 'draft_quote', 'receive_lot']);
    assert.ok(audit.every(row => row.user_id === admin.id));
    await db.execute('UPDATE users SET assistant_beta=0 WHERE id=?', [admin.id]);
    await assert.rejects(liveArticles.searchArticles({ query: '', ids: [], page: 1 }), /beta|asistente/i);
    await confirm(route, 'add_payment', paymentId, { monto: 25 }, 403);
  });

  await t.test('los documentos del asistente se crean y editan de forma atómica con licencia, versión y confirmación', async () => {
    await db.execute('UPDATE users SET assistant_beta=1 WHERE id IN (?,?,?)', [admin.id, other.id, seller.id]);
    await db.execute("UPDATE business_licenses SET plan='pro',status='active',expires_at=DATE_ADD(UTC_TIMESTAMP(),INTERVAL 2 DAY) WHERE business_id=?", [businessA]);
    const doc = async (route: string, options: { method?: string; body?: unknown; task?: string; operation?: string; version?: string; status?: number; token?: string } = {}) => {
      const response = await fetch(base + route, { method: options.method ?? 'GET',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (options.token ?? admin.token),
          ...(options.task ? { 'X-Lumis-Assistant-Task': options.task } : {}),
          ...(options.operation ? { 'X-Lumis-Operation-Id': options.operation } : {}), ...(options.version ? { 'X-Lumis-Base-Version': options.version } : {}) },
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      });
      const data = await response.json();
      assert.equal(response.status, options.status ?? 200, route + ': ' + JSON.stringify(data));
      return { data, version: response.headers.get('X-Lumis-Document-Version')!, replayed: response.headers.get('X-Lumis-Operation-Replayed') };
    };
    const [client] = await db.execute<ResultSetHeader>('INSERT INTO clients(business_id,user_id,name,phone) VALUES (?,?,?,?)', [businessA, admin.id, 'David catálogo', '70000000']);
    const insertProduct = async (businessId: number, userId: number) => (await db.execute<ResultSetHeader>(
      "INSERT INTO products(business_id,user_id,name,price,stock,unit,marca,procedencia) VALUES (?,?,?,10,0,'Unidad','Original','China')", [businessId, userId, 'Producto fase 2']))[0].insertId;
    const productId = await insertProduct(businessA, admin.id), foreignProduct = await insertProduct(businessB, other.id);
    const customers = await call('/api/assistant/tasks/clients?id=' + client.insertId, admin.token);
    assert.equal(customers.clients[0].name, 'David catálogo');
    assert.equal((await call('/api/assistant/tasks/clients?id=' + client.insertId, other.token)).clients.length, 0);
    const details = { name: 'Universidad', phone: '71111111', email: null, address: 'La Paz', nit: '1234' };
    const quoteBody = { clientId: client.insertId, clientDetails: details, notes: 'Original', showNotes: true,
      items: [{ productId, description: 'Foco especial', quantity: 2, unit: 'Unidad', unitPrice: 18 }] };
    const createId = randomUUID();
    const created = await doc('/api/quotes', { method: 'POST', body: quoteBody, task: 'draft_quote', operation: createId, status: 201 });
    const quoteId = created.data.quote.id;
    const replay = await doc('/api/quotes', { method: 'POST', body: quoteBody, task: 'draft_quote', operation: createId, status: 201 });
    assert.equal(replay.data.quote.id, quoteId);
    assert.equal(replay.replayed, '1');
    let quote = (await doc('/api/quotes/' + quoteId)).data.quote;
    assert.equal(quote.clientName, 'Universidad');
    assert.equal(quote.total, 36);
    assert.equal((await call('/api/assistant/tasks/quotes?search=Universidad', admin.token)).quotes[0].id, quoteId);
    await doc('/api/quotes/' + quoteId, { token: other.token, status: 404 });
    const editRoute = '/api/quotes/' + quoteId + '/assistant-edit';
    const firstVersion = (await doc('/api/quotes/' + quoteId)).version;
    const changes = { patch: { clientDetails: { ...details, name: 'UMSA' }, notes: 'Cambió' }, changes: [
      { action: 'update', id: quote.items[0].id, fields: { description: 'Foco nuevo', quantity: 3, unitPrice: 20, marca: 'Otra', procedencia: 'Bolivia' } },
      { action: 'add', item: { description: 'Instalación', quantity: 1, unit: 'Servicio', unitPrice: 5 } },
    ] };
    // Failure of the second line rolls back the first line AND the header.
    await doc(editRoute, { method: 'POST', task: 'edit_quote', version: firstVersion, operation: randomUUID(), status: 404,
      body: { ...changes, changes: [changes.changes[0], { action: 'remove', id: 9999999 }] } });
    quote = (await doc('/api/quotes/' + quoteId)).data.quote;
    assert.equal(quote.total, 36);
    assert.equal(quote.notes, 'Original');
    await doc(editRoute, { method: 'POST', task: 'edit_quote', operation: randomUUID(), body: changes, status: 400 });
    const editId = randomUUID();
    await doc(editRoute, { method: 'POST', task: 'edit_quote', operation: editId, body: changes, version: firstVersion });
    assert.equal((await doc(editRoute, { method: 'POST', task: 'edit_quote', operation: editId, body: changes, version: firstVersion })).replayed, '1');
    await doc(editRoute, { method: 'POST', task: 'edit_quote', operation: randomUUID(), body: changes, version: firstVersion, status: 409 });
    const edited = await doc('/api/quotes/' + quoteId);
    assert.equal(edited.data.quote.total, 65);
    assert.equal(edited.data.quote.items.length, 2);
    assert.equal(edited.data.quote.clientName, 'UMSA');
    const [unchanged] = await db.query<RowDataPacket[]>('SELECT name,phone FROM clients WHERE id=?', [client.insertId]);
    assert.equal(unchanged[0].name, 'David catálogo');
    assert.equal(unchanged[0].phone, '70000000');
    const [catalog] = await db.query<RowDataPacket[]>('SELECT price,marca FROM products WHERE id=?', [productId]);
    assert.equal(Number(catalog[0].price), 10);
    assert.equal(catalog[0].marca, 'Original');
    const convertId = randomUUID();
    const converted = await doc('/api/sales/from-quote', { method: 'POST', task: 'convert_quote', operation: convertId,
      version: edited.version, body: { quoteId, metodoPago: 'qr' }, status: 201 });
    const convertedSale = (await doc('/api/sales/' + converted.data.sale.id)).data.sale;
    assert.equal(convertedSale.total, 65);
    assert.equal(convertedSale.metodoPago, 'qr');
    assert.equal(convertedSale.estadoPago, 'pagado');
    assert.equal(convertedSale.clientDetails.name, 'UMSA');
    await doc(editRoute, { method: 'POST', task: 'edit_quote', operation: randomUUID(), version: (await doc('/api/quotes/' + quoteId)).version,
      body: { patch: { notes: 'No permitir' }, changes: [] }, status: 409 });
    const saleBody = { clientId: client.insertId, metodoPago: 'por_pagar', pagoInicial: 5,
      items: [{ productId, description: 'Foco', quantity: 2, unit: 'Unidad', unitPrice: 10 }] };
    const saleOp = randomUUID();
    const createdSale = await doc('/api/sales', { method: 'POST', task: 'draft_sale', operation: saleOp, body: saleBody, status: 201 });
    const saleId = createdSale.data.sale.id;
    await doc('/api/sales', { method: 'POST', task: 'draft_sale', operation: saleOp, body: saleBody, status: 201 });
    let sale = await doc('/api/sales/' + saleId);
    assert.equal(sale.data.sale.payments.length, 1);
    assert.equal(sale.data.sale.totalPagado, 5);
    const saleRoute = '/api/sales/' + saleId + '/assistant-edit';
    await doc(saleRoute, { method: 'POST', task: 'edit_sale', operation: randomUUID(), version: sale.version,
      body: { patch: {}, changes: [{ action: 'update', id: sale.data.sale.items[0].id, fields: { unitPrice: 1 } }] }, status: 409 });
    assert.equal((await doc('/api/sales/' + saleId)).data.sale.total, 20);
    await doc(saleRoute, { method: 'POST', task: 'edit_sale', operation: randomUUID(), version: sale.version,
      body: { patch: {}, changes: [{ action: 'add', item: { productId: foreignProduct, description: 'Ajeno', quantity: 1, unit: 'Unidad', unitPrice: 2 } }] }, status: 404 });
    await doc(saleRoute, { method: 'POST', task: 'edit_sale', operation: randomUUID(), version: sale.version,
      body: { patch: { clientDetails: details }, changes: [{ action: 'update', id: sale.data.sale.items[0].id, fields: { unitPrice: 12 } }] } });
    sale = await doc('/api/sales/' + saleId);
    assert.equal(sale.data.sale.total, 24);
    assert.equal(sale.data.sale.totalPagado, 5);
    assert.equal(sale.data.sale.estadoPago, 'por_cobrar');
    await db.execute("UPDATE business_licenses SET plan='free' WHERE business_id=?", [businessA]);
    const denied = await doc(saleRoute, { method: 'POST', task: 'edit_sale', operation: randomUUID(), version: sale.version,
      body: { patch: { notes: 'Sin plan' }, changes: [] }, status: 403 });
    assert.equal(denied.data.code, 'PLAN_FEATURE_REQUIRED');
    await db.execute("UPDATE business_licenses SET plan='pro' WHERE business_id=?", [businessA]);
    await db.execute('UPDATE users SET assistant_beta=0 WHERE id=?', [admin.id]);
    await doc('/api/sales', { method: 'POST', task: 'draft_sale', operation: saleOp, body: saleBody, status: 403 });
    const [audit] = await db.query<RowDataPacket[]>('SELECT task FROM assistant_business_audit WHERE operation_id IN (?,?,?,?)', [createId, editId, convertId, saleOp]);
    assert.deepEqual(audit.map(row => row.task).sort(), ['convert_quote', 'draft_quote', 'draft_sale', 'edit_quote']);
  });

  await t.test('la ficha comercial solo lee datos de la empresa y respeta el acceso y los precios de Recepción', async () => {
    await db.execute('UPDATE users SET assistant_beta=1 WHERE id IN (?,?,?)', [admin.id, seller.id, other.id]);
    await reset();
    const [article] = await db.execute<ResultSetHeader>(
      "INSERT INTO products(business_id,user_id,name,description,price,stock,unit,marca,procedencia,codigo_interno) VALUES (?,?,?,'Descripción real',49,123,'Caja','Marca real','Bolivia','FICHA-1')",
      [businessA, admin.id, 'Producto ficha comercial']);
    const categoryId = randomUUID(), productId = randomUUID(), photoVersion = randomUUID();
    await db.execute('INSERT INTO recepcion_categories(business_id,id,name) VALUES (?,?,?)', [businessA, categoryId, 'Categoría ficha']);
    const photo = Buffer.from([255, 216, 255, 224, 255, 217]);
    await db.execute(`INSERT INTO recepcion_products(business_id,id,category_id,name,subtitle,description,finishes,sizes,tones,sale_price,photo,photo_version,additional_photos,unit,measurements)
      VALUES (?,?,?,?,'Subtítulo real','Descripción técnica real',?,?,?,95,?,?,?,'Caja',?)`,
    [businessA, productId, categoryId, 'Producto ficha comercial', JSON.stringify([{ name: 'Blanco', color: '#ffffff' }]),
      JSON.stringify([{ diameterCm: 20, powerW: 12, measureMm: null }]), JSON.stringify(['Cálido']), photo, photoVersion,
      JSON.stringify([photo.toString('base64')]), JSON.stringify([{ name: 'Peso', value: 1.25, unit: 'kg' }])]);
    const usageBefore = await usage();
    const source = '/api/assistant/tasks/product-sheet?source=';
    const articlePath = source + 'products&id=' + article.insertId, receptionPath = source + 'reception&id=' + productId;
    const commercial = await call(articlePath, admin.token);
    assert.equal(commercial.product.price, 49);
    assert.equal(commercial.product.attributes.find((field: { label: string }) => field.label === 'Marca').value, 'Marca real');
    assert.equal(commercial.product.stock, undefined);
    assert.match(commercial.version, /^[a-f0-9]{64}$/);
    await call(articlePath, other.token, 'GET', undefined, 404);
    const detailed = await call(receptionPath, admin.token);
    assert.equal(detailed.product.price, 95);
    assert.equal(detailed.product.photoCount, 2);
    assert.equal(detailed.product.photoVersion, photoVersion);
    assert.equal(detailed.product.attributes.find((field: { label: string }) => field.label === 'Peso').value, '1,25 kg');
    assert.doesNotMatch(JSON.stringify(detailed), /unitCost|unit_cost|stock|supplier|PPP/);
    await call(receptionPath, other.token, 'GET', undefined, 404);
    const matches = await call('/api/assistant/tasks/sheet-products?search=Producto%20ficha%20comercial', admin.token);
    assert.deepEqual(matches.candidates.map((row: { source: string }) => row.source).sort(), ['products', 'reception']);
    await call(prefix + '/access/' + seller.id, admin.token, 'PUT', { access: 'none' });
    assert.equal((await call(receptionPath, seller.token, 'GET', undefined, 403)).code, 'RECEPTION_ACCESS_DENIED');
    const limited = await call('/api/assistant/tasks/sheet-products?search=Producto%20ficha%20comercial', seller.token);
    assert.ok(limited.candidates.every((row: { source: string }) => row.source === 'products'));
    await call(prefix + '/access/' + seller.id, admin.token, 'PUT', { access: 'view' });
    const viewer = await call(receptionPath, seller.token);
    assert.equal(viewer.product.price, null);
    assert.notEqual(viewer.version, detailed.version);
    assert.equal((await call(prefix + '/catalog/products/' + productId + '/photo?index=1', seller.token)).base64, photo.toString('base64'));
    await db.execute('UPDATE products SET price=50 WHERE id=?', [article.insertId]);
    assert.notEqual((await call(articlePath, admin.token)).version, commercial.version);
    await db.execute("UPDATE business_licenses SET plan='pro',expires_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 DAY) WHERE business_id=?", [businessA]);
    assert.equal((await call(articlePath, admin.token)).product.price, 50, 'El modo consulta conserva exportación.');
    assert.equal(await usage(), usageBefore, 'Preparar fichas no consume escaneos.');
    await db.execute('UPDATE users SET assistant_beta=0 WHERE id=?', [admin.id]);
    await call(articlePath, admin.token, 'GET', undefined, 403);
  });

  await t.test('el historial privado conserva revisiones, separa usuarios y rechaza acciones ejecutables', async () => {
    const route = '/api/assistant/history';
    await db.execute('UPDATE users SET assistant_beta=0 WHERE id=?', [admin.id]);
    await call(route, admin.token, 'GET', undefined, 403);
    await db.execute('UPDATE users SET assistant_beta=1 WHERE id IN (?,?,?)', [admin.id, other.id, seller.id]);
    const conversation = { id: randomUUID(), changeId: randomUUID(), title: 'Cotización UMSA',
      turns: [{ role: 'user', text: 'Cotiza tres focos para UMSA.' }],
      memory: { lastTask: { kind: 'draft_quote', client: 'UMSA' }, taskStatus: 'review' } };
    const body = { baseRevision: 0, conversation };
    const saved = await call(route, admin.token, 'PUT', body);
    assert.equal(saved.state, 'saved');
    assert.equal(saved.thread.revision, 1);
    assert.equal((await call(route, admin.token)).threads[0].title, conversation.title);
    assert.equal((await call(route, other.token)).threads.length, 0);
    assert.equal((await call(route, seller.token)).threads.length, 0, 'Ni otro usuario de la empresa puede leer el chat.');
    assert.equal((await call(route, admin.token, 'PUT', body)).thread.revision, 1, 'Un reintento no crea otra revisión.');
    const branchA = { ...conversation, changeId: randomUUID(), turns: [...conversation.turns, { role: 'user', text: 'Que sean cuatro.' }] };
    const branchB = { ...conversation, changeId: randomUUID(), turns: [...conversation.turns, { role: 'user', text: 'Que sean cinco.' }] };
    const race = await Promise.all([
      call(route, admin.token, 'PUT', { baseRevision: 1, conversation: branchA }),
      call(route, admin.token, 'PUT', { baseRevision: 1, conversation: branchB }),
    ]);
    assert.deepEqual(race.map(result => result.state).sort(), ['conflict', 'saved']);
    assert.ok(race.every(result => result.thread.revision === 2));
    assert.equal((await call(route, admin.token)).threads.length, 1);
    const bad = [{ ...conversation, pendingBusiness: { write: {} } }, { ...conversation, photoBase64: 'imagen' },
      { ...conversation, memory: { summary: 'x'.repeat(1801) } }, { ...conversation, turns: Array(41).fill(conversation.turns[0]) }];
    for (const value of bad) await call(route, admin.token, 'PUT', { baseRevision: 2, conversation: value }, 400);
    // Reusing another account's conversation ID creates an isolated chat, never an overwrite.
    await call(route, other.token, 'PUT', body);
    assert.equal((await call(route, other.token)).threads[0].revision, 1);
    assert.equal((await call(route, admin.token)).threads[0].revision, 2);
    await db.execute('UPDATE users SET assistant_beta=0 WHERE id=?', [admin.id]);
    await call(route, admin.token, 'GET', undefined, 403);
    await call(route, admin.token, 'PUT', body, 403);
  });

  await t.test('el asistente consulta tres orígenes y edita precios y portadas con versión y confirmación', async () => {
    await db.execute('UPDATE users SET assistant_beta=1 WHERE id IN (?,?,?)', [admin.id, seller.id, other.id]);
    await db.execute("UPDATE business_licenses SET plan='pro',status='active',expires_at=DATE_ADD(UTC_TIMESTAMP(),INTERVAL 2 DAY) WHERE business_id=?", [businessA]);
    const name = 'Café multiorigen de prueba';
    const [article] = await db.execute<ResultSetHeader>("INSERT INTO products(business_id,user_id,name,description,price,stock,unit) VALUES (?,?,?,'Artículo de cotizaciones',12,0,'Bolsa')", [businessA, admin.id, name]);
    const receptionId = randomUUID(), categoryId = randomUUID(), catalogId = randomUUID(), supplierId = randomUUID(), itemId = receptionId;
    const photos = [1, 2, 3, 4].map(value => Buffer.from([255, 216, 255, 224, value, 255, 217]).toString('base64'));
    await db.execute('INSERT INTO recepcion_categories(business_id,id,name) VALUES (?,?,?)', [businessA, categoryId, 'Categoría multiorigen']);
    await db.execute(`INSERT INTO recepcion_products(business_id,id,category_id,name,subtitle,description,finishes,sizes,tones,sale_price,photo,photo_version,additional_photos,unit,measurements)
      VALUES (?,?,?,?,'','Datos reales','[]','[]','[]',20,?,?,?,'Caja','[]')`,
    [businessA, receptionId, categoryId, name, Buffer.from(photos[0], 'base64'), randomUUID(), JSON.stringify([photos[1], photos[2]])]);
    await db.execute("INSERT INTO supplier_catalog_suppliers(business_id,id,name,contact,phone,email,notes) VALUES (?,?,?,'','','','')", [businessA, supplierId, 'Proveedor multiorigen']);
    await db.execute("INSERT INTO supplier_catalogs(business_id,id,supplier_id,name,currency,source,source_name) VALUES (?,?,?,?,'USD','manual','')", [businessA, catalogId, supplierId, 'Lista multiorigen']);
    await db.execute("INSERT INTO supplier_catalog_items(business_id,id,catalog_id,sku,sku_key,name,description,unit,brand,origin,supplier_price,sale_price) VALUES (?,?,?,'CAFE','cafe',?,'Ficha del proveedor','Bolsa','','',10,40)",
      [businessA, itemId, catalogId, name]);
    const search = (source: string, token = admin.token, ids?: string) => call('/api/assistant/tasks/inventory?source=' + source + '&query=' + (ids ? '' : encodeURIComponent(name)) + (ids ? '&ids=' + ids : ''), token);
    const found = await search('all');
    assert.deepEqual(found.products.map((row: RowDataPacket) => row.source).sort(), ['articles', 'reception', 'supplier_catalog']);
    assert.equal(found.products.find((row: RowDataPacket) => row.source === 'supplier_catalog').containerName, 'Lista multiorigen · Proveedor multiorigen');
    assert.equal(found.products.find((row: RowDataPacket) => row.source === 'supplier_catalog').currency, 'USD');
    assert.ok(found.products.every((row: RowDataPacket) => /^[a-f0-9]{64}$/.test(row.version)));
    await call(prefix + '/access/' + seller.id, admin.token, 'PUT', { access: 'none' });
    const limited = await search('all', seller.token);
    assert.ok(limited.products.every((row: RowDataPacket) => row.source !== 'reception'));
    assert.equal(limited.products.find((row: RowDataPacket) => row.source === 'supplier_catalog').supplierPrice, undefined);
    await call('/api/assistant/tasks/inventory?source=reception', seller.token, 'GET', undefined, 403);
    await call(prefix + '/access/' + seller.id, admin.token, 'PUT', { access: 'view' });
    assert.equal((await search('reception', seller.token)).products[0].salePrice, null);
    for (const row of found.products) assert.equal((await search(row.source, other.token, row.id)).products.length, 0);
    const changes = found.products.map((row: RowDataPacket) => ({ source: row.source, id: row.id, version: row.version,
      patch: { salePrice: row.source === 'articles' ? 15 : row.source === 'reception' ? 25 : 45 } }));
    const endpoint = '/api/assistant/tasks/inventory-changes';
    const apply = (body: unknown, status = 200, token = admin.token) => call(endpoint, token, 'POST', body, status);
    await apply({ operationId: randomUUID(), changes }, 403, seller.token);
    await apply({ operationId: randomUUID(), changes: changes.map((row: RowDataPacket, index: number) => index === 1 ? { ...row, version: '0'.repeat(64) } : row) }, 409);
    assert.equal((await search('articles')).products[0].salePrice, 12, 'Un conflicto no guarda la primera parte del grupo.');
    const operationId = randomUUID();
    const [confirmed, simultaneous] = await Promise.all([apply({ operationId, changes }), apply({ operationId, changes })]);
    assert.deepEqual(simultaneous, confirmed);
    assert.deepEqual(await apply({ operationId, changes }), confirmed, 'Un reintento no repite las modificaciones.');
    const updated = await search('all');
    assert.deepEqual(updated.products.map((row: RowDataPacket) => row.salePrice), [15, 25, 45]);
    const [[catalog]] = await db.query<RowDataPacket[]>('SELECT version FROM supplier_catalogs WHERE business_id=? AND id=?', [businessA, catalogId]);
    assert.equal(Number(catalog.version), 2, 'La lista actualiza la versión para la sincronización normal.');
    await apply({ operationId, changes: changes.map((row: RowDataPacket) => ({ ...row, patch: { salePrice: 1 } })) }, 409);
    const rec = updated.products.find((row: RowDataPacket) => row.source === 'reception');
    const choose = { operationId: randomUUID(), changes: [{ source: 'reception', id: receptionId, version: rec.version, patch: { coverIndex: 2 } }] };
    await apply(choose);
    await apply(choose);
    const photoPath = prefix + '/catalog/products/' + receptionId + '/photo';
    assert.equal((await call(photoPath, admin.token)).base64, photos[2]);
    assert.equal((await call(photoPath + '?index=1', admin.token)).base64, photos[1]);
    assert.equal((await call(photoPath + '?index=2', admin.token)).base64, photos[0]);
    const swapped = (await search('reception')).products[0];
    assert.equal(swapped.photoCount, 3);
    assert.equal(swapped.photoVersion, choose.operationId);
    await apply({ operationId: randomUUID(), changes: [{ source: 'reception', id: receptionId, version: swapped.version, patch: { useAttachedCover: true }, photoBase64: photos[3] }] });
    assert.equal((await call(photoPath, admin.token)).base64, photos[3]);
    assert.equal((await call(photoPath + '?index=1', admin.token)).base64, photos[2], 'La portada anterior se conserva en la galería cuando hay espacio.');
    assert.equal((await call(photoPath + '?index=2', admin.token)).base64, photos[1]);
    assert.equal((await call(photoPath + '?index=3', admin.token)).base64, photos[0]);
    await apply({ operationId: randomUUID(), changes: [{ source: 'reception', id: receptionId, version: swapped.version, patch: { coverIndex: 1 } }] }, 409);
    const item = (await search('supplier_catalog')).products[0];
    await apply({ operationId: randomUUID(), changes: [{ source: 'supplier_catalog', id: itemId, version: item.version, patch: { supplierPrice: 0, name: 'Café catálogo corregido', brand: 'Nueva marca' } }] });
    const edited = (await search('supplier_catalog', admin.token, itemId)).products[0];
    assert.equal(edited.salePrice, 45);
    assert.equal(edited.supplierPrice, 0);
    assert.equal(edited.name, 'Café catálogo corregido');
    assert.equal(edited.brand, 'Nueva marca');
    assert.equal(edited.description, 'Ficha del proveedor');
    await apply({ operationId: randomUUID(), changes: [{ source: 'supplier_catalog', id: itemId, version: edited.version, patch: { coverIndex: 0 } }] }, 400);
    await db.execute("UPDATE business_licenses SET expires_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 DAY) WHERE business_id=?", [businessA]);
    await apply({ operationId: randomUUID(), changes: [{ source: 'supplier_catalog', id: itemId, version: edited.version, patch: { salePrice: 50 } }] }, 403);
    assert.equal((await search('supplier_catalog', admin.token, itemId)).products[0].salePrice, 45);
    await db.execute('UPDATE users SET assistant_beta=0 WHERE id=?', [admin.id]);
    await call('/api/assistant/tasks/inventory?source=all', admin.token, 'GET', undefined, 403);
  });

});
