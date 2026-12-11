import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { ReceptionModuleSession } from '../src/contracts/receptionModule';

test('Recepción integrada comparte la identidad de Lumis sin mezclar cuentas ni permisos', {
  skip: process.env.LUMIS_INTEGRATION_TEST !== '1', timeout: 120000,
}, async t => {
  await import('dotenv/config');
  const host = process.env.DB_HOST || 'localhost';
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(host), 'Esta prueba solo admite MySQL local.');
  const database = 'lumis_reception_module_test_' + process.pid + '_' + Date.now();
  process.env.DB_NAME = database;
  process.env.JWT_SECRET = 'reception-module-test-only-' + database;
  const { config } = await import('../src/config');
  const mysql = await import('mysql2/promise');
  const db = await mysql.createConnection({
    host, port: config.db.port, user: config.db.user, password: config.db.password, multipleStatements: true,
  });
  let closeServer: (() => Promise<void>) | undefined;
  let closePool: (() => Promise<void>) | undefined;
  t.after(async () => {
    await closeServer?.();
    await closePool?.();
    assert.match(database, /^lumis_reception_module_test_\d+_\d+$/);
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
  const { createRecepcionUser, getRecepcionUser, getRecepcionLogin } = await import('../src/lib/recepcionAccounts');
  const { createApp } = await import('../src/app');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  closeServer = () => new Promise<void>((resolve, reject) => {
    server.closeAllConnections();
    server.close(error => error ? reject(error) : resolve());
  });
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  const prefix = '/api/modules/recepcion';
  const call = async (route: string, status = 200, options: {
    method?: string; body?: unknown; token?: string;
  } = {}) => {
    const response = await fetch(base + route, {
      method: options.method ?? 'GET',
      headers: { 'Content-Type': 'application/json', ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}) },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const result = await response.json();
    assert.equal(response.status, status, route + ': ' + JSON.stringify(result));
    if (route.startsWith(prefix) && status !== 404) assert.equal(response.headers.get('Cache-Control'), 'no-store');
    return result;
  };
  const business = async (name: string) => {
    const [created] = await db.execute<ResultSetHeader>('INSERT INTO business (nombre) VALUES (?)', [name]);
    return created.insertId;
  };
  const businessA = await business('Empresa Lumis A');
  const businessB = await business('Empresa Lumis B');
  const legacyBusiness = await business('Recepción independiente');
  const secret = 'integration-test-only-password';
  const passwordHash = await hashPassword(secret);
  const account = async (businessId: number, username: string, role: 'admin' | 'seller' = 'admin') => {
    const [created] = await db.execute<ResultSetHeader>(
      'INSERT INTO users (business_id,name,username,email,password_hash,role) VALUES (?,?,?,?,?,?)',
      [businessId, username + ' Nombre', username, null, passwordHash, role],
    );
    return { id: created.insertId, token: signToken(created.insertId), username };
  };
  for (const businessId of [businessA, businessB]) {
    await db.execute("INSERT INTO business_licenses (business_id,plan,expires_at) VALUES (?,'plus','2099-01-01')", [businessId]);
  }
  const adminA = await account(businessA, 'owner_a');
  const adminB = await account(businessB, 'owner_b');
  const seller = await account(businessA, 'seller_a', 'seller');
  const sellerB = await account(businessB, 'seller_b', 'seller');
  const legacy = await createRecepcionUser(legacyBusiness, {
    username: adminA.username, name: 'Cuenta antigua con el mismo usuario', password: secret, role: 'admin',
  });
  assert.ok(legacy);
  const legacyLogin = await call('/api/recepcion/login', 200, {
    method: 'POST', body: { username: adminA.username, password: secret },
  });
  let adminSession: ReceptionModuleSession;
  let sellerSession: ReceptionModuleSession;
  const productId = randomUUID();
  const categoryId = randomUUID();
  const supplierId = randomUUID();
  const photo = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
  const changeAccess = (access: 'none' | 'view' | 'design', accountId = seller.id, token = adminA.token) =>
    call(prefix + '/access/' + accountId, 200, { method: 'PUT', token, body: { access } });
  const whileCatalogWaitsForConnection = async <T>(request: () => Promise<T>, change: () => Promise<void>) => {
    const acquire = pool.getConnection; let calls = 0, resume!: () => void, reached!: () => void;
    const release = new Promise<void>(resolve => { resume = resolve; });
    const waiting = new Promise<void>(resolve => { reached = resolve; });
    pool.getConnection = async () => { if (++calls === 2) { reached(); await release; } return acquire.call(pool); };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const work = request();
    try {
      await Promise.race([waiting, work.then(() => { throw new Error('La lectura/escritura debe abrir su propia transacción de catálogo.'); }),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('No llegó a la transacción del catálogo.')), 5000); })]);
      await change();
    } finally { if (timer) clearTimeout(timer); pool.getConnection = acquire; resume(); }
    return work;
  };

  await t.test('autentica solamente con Lumis y no vincula usuarios por coincidencia de nombre', async () => {
    await call(prefix + '/session', 401);
    await call(prefix + '/session', 401, { token: legacyLogin.token });
    await call('/api/recepcion/me', 401, { token: adminA.token });
    const concurrent = await Promise.all(Array.from({ length: 5 }, () => call(prefix + '/session', 200, { token: adminA.token })));
    adminSession = concurrent[0].session;
    assert.equal(new Set(concurrent.map(item => item.session.memberId)).size, 1);
    assert.equal(adminSession.source, 'lumis');
    assert.equal(adminSession.version, 1);
    assert.equal(adminSession.accountId, adminA.id);
    assert.equal(adminSession.businessId, businessA);
    assert.equal(adminSession.business.id, businessA);
    assert.equal(adminSession.role, 'admin');
    assert.equal(adminSession.user.username, adminA.username);
    assert.notEqual(adminSession.memberId, legacy.id);
    assert.equal(adminSession.permissions.scan, Boolean(process.env.OPENAI_API_KEY?.trim()));
    const payload = JSON.parse(Buffer.from(adminA.token.split('.')[1], 'base64url').toString());
    assert.equal(Date.parse(adminSession.expiresAt), payload.exp * 1000);
    const [linked] = await db.query<RowDataPacket[]>('SELECT id,business_id FROM recepcion_users WHERE lumis_user_id=?', [adminA.id]);
    assert.equal(linked.length, 1);
    assert.equal(linked[0].business_id, businessA);
    const [old] = await db.query<RowDataPacket[]>('SELECT business_id,lumis_user_id,password_hash FROM recepcion_users WHERE id=?', [legacy.id]);
    assert.equal(old[0].business_id, legacyBusiness);
    assert.equal(old[0].lumis_user_id, null);
    assert.deepEqual((await call('/api/recepcion/me', 200, { token: legacyLogin.token })).user, legacyLogin.user);
    assert.equal((await call(prefix + '/session?businessId=' + businessB, 200, { token: adminA.token })).session.businessId, businessA);
  });

  await t.test('comparte la empresa y preferencias canónicas sin crear otra identidad o contraseña', async () => {
    await db.execute('UPDATE business SET nombre=?,color_primario=?,logo_url=?,moneda=? WHERE id=?',
      ['Marca actualizada', '#6543ff', '/uploads/company-a.png', '$', businessA]);
    await db.execute("UPDATE users SET name='Nombre actualizado',theme_mode='dark' WHERE id=?", [adminA.id]);
    const { session } = await call(prefix + '/session', 200, { token: adminA.token });
    assert.equal(session.business.nombre, 'Marca actualizada');
    assert.equal(session.business.color_primario, '#6543ff');
    assert.equal(session.business.logo_url, '/uploads/company-a.png');
    assert.equal(session.business.moneda, '$');
    assert.equal(session.themeMode, 'dark');
    assert.equal(session.user.name, 'Nombre actualizado');
    assert.equal(session.memberId, adminSession.memberId);
    assert.equal(await getRecepcionUser(session.memberId, businessA), null);
    const [linked] = await db.query<RowDataPacket[]>('SELECT username FROM recepcion_users WHERE lumis_user_id=?', [adminA.id]);
    assert.equal(await getRecepcionLogin(linked[0].username), null);
    const { users } = await call('/api/recepcion/users', 200, { token: legacyLogin.token });
    assert.deepEqual(users.map((user: { id: number }) => user.id), [legacy.id]);
    const saved = await call(prefix + '/preferences', 200, { method: 'PUT', token: adminA.token, body: { textSize: 'large' } });
    assert.equal(saved.session.textSize, 'large');
    assert.equal((await call(prefix + '/session', 200, { token: adminB.token })).session.textSize, 'normal');
    await call(prefix + '/preferences', 400, { method: 'PUT', token: adminA.token, body: { textSize: 'large', businessId: businessB } });
  });

  await t.test('niega vendedores por defecto y exige que el administrador de su empresa conceda acceso', async () => {
    const denied = await call(prefix + '/session', 403, { token: seller.token });
    assert.equal(denied.code, 'RECEPTION_ACCESS_DENIED');
    await call(prefix + '/access', 403, { token: seller.token });
    await call(prefix + '/access/' + seller.id, 403, { method: 'PUT', token: seller.token, body: { access: 'design' } });
    await call(prefix + '/access/' + sellerB.id, 404, { method: 'PUT', token: adminA.token, body: { access: 'view' } });
    await call(prefix + '/access/' + seller.id, 400, { method: 'PUT', token: adminA.token, body: { access: 'view', businessId: businessB } });
    await call(prefix + '/access/' + seller.id, 400, { method: 'PUT', token: adminA.token, body: { access: 'admin' } });
    const { users: before } = await call(prefix + '/access', 200, { token: adminA.token });
    assert.ok(before.every((user: { accountId: number }) => [adminA.id, seller.id].includes(user.accountId)));
    assert.equal(before.find((user: { accountId: number }) => user.accountId === seller.id).access, 'none');
    await changeAccess('view');
    sellerSession = (await call(prefix + '/session', 200, { token: seller.token })).session;
    assert.equal(sellerSession.role, 'viewer');
    assert.equal(sellerSession.businessId, businessA);
    assert.equal(sellerSession.permissions.readCatalog, true);
    assert.equal(sellerSession.permissions.writeCatalog, false);
    assert.equal(sellerSession.permissions.viewCosts, false);
    assert.equal(sellerSession.permissions.markArt, false);
    assert.equal(sellerSession.permissions.manageAccess, false);
  });

  await t.test('aísla catálogo y fotos, oculta costos y conserva la idempotencia propia de Recepción', async () => {
    await db.execute('INSERT INTO recepcion_categories (business_id,id,name) VALUES (?,?,?)', [businessA, categoryId, 'Categoría de A']);
    await db.execute(`INSERT INTO recepcion_products
      (business_id,id,category_id,name,subtitle,description,finishes,sizes,tones,sale_price,photo,photo_version,unit,measurements)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [businessA, productId, categoryId, 'Producto privado de A', '', '', '[]', '[]', '[]', 50, photo, randomUUID(), 'Unidad', '[]']);
    await db.execute('INSERT INTO recepcion_suppliers (business_id,id,name,phone,nit,address,contact) VALUES (?,?,?,?,?,?,?)',
      [businessA, supplierId, 'Proveedor privado', '', '', '', '']);
    await db.execute('INSERT INTO recepcion_lots (business_id,id,product_id,supplier_id,received_on,quantity,unit_cost,unit) VALUES (?,?,?,?,?,?,?,?)',
      [businessA, randomUUID(), productId, supplierId, '2026-12-01', 10, 20, 'Unidad']);
    const adminCatalog = await call(prefix + '/catalog', 200, { token: adminA.token });
    assert.equal(adminCatalog.products[0].salePrice, 50);
    assert.equal(adminCatalog.lots[0].unitCost, 20);
    const viewCatalog = await call(prefix + '/catalog', 200, { token: seller.token });
    assert.equal(viewCatalog.products[0].name, 'Producto privado de A');
    assert.ok(!Object.hasOwn(viewCatalog.products[0], 'salePrice'));
    for (const key of ['lots', 'suppliers', 'costings']) assert.deepEqual(viewCatalog[key], []);
    assert.deepEqual((await call(prefix + '/catalog', 200, { token: adminB.token })).products, []);
    assert.deepEqual((await call('/api/recepcion/catalog', 200, { token: legacyLogin.token })).products, []);
    assert.equal((await call(prefix + '/catalog/products/' + productId + '/photo', 200, { token: seller.token })).base64, photo.toString('base64'));
    await call(prefix + '/catalog/products/' + productId + '/photo', 404, { token: adminB.token });
    const unit = { id: randomUUID(), kind: 'save-unit', name: 'Cajas' };
    const send = (body: unknown, token: string, status = 200) => call(prefix + '/catalog/sync', status, { method: 'POST', token, body });
    const cover = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xd9]).toString('base64');
    const gallery = { id: randomUUID(), kind: 'save-product',
      product: { id: productId, name: 'Producto privado de A', categoryId, subtitle: '', description: '', finishes: [], sizes: [], tones: [], salePrice: 50 },
      photo: cover, additionalPhotos: [photo.toString('base64')] };
    await send(gallery, adminA.token);
    const galleryPath = prefix + '/catalog/products/' + productId + '/photo';
    assert.equal((await call(prefix + '/catalog', 200, { token: seller.token })).products[0].photoCount, 2);
    assert.equal((await call(galleryPath, 200, { token: seller.token })).base64, cover);
    assert.equal((await call(galleryPath + '?index=1', 200, { token: seller.token })).base64, photo.toString('base64'));
    await call(galleryPath + '?index=1', 404, { token: adminB.token });
    await send({ ...gallery, id: randomUUID(), additionalPhotos: [] }, adminA.token);
    await call(galleryPath + '?index=1', 404, { token: seller.token });
    await send(unit, seller.token, 403);
    await send({ id: randomUUID(), kind: 'set-art', productId, done: true }, seller.token, 403);
    await send(unit, adminA.token);
    await send(unit, adminA.token);
    const [receipts] = await db.query<RowDataPacket[]>('SELECT user_id FROM recepcion_catalog_operations WHERE business_id=? AND id=?', [businessA, unit.id]);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].user_id, adminSession.memberId);
  });

  await t.test('el permiso de diseño permite completar arte sin conceder edición de costos o lotes', async () => {
    await changeAccess('design');
    const session: ReceptionModuleSession = (await call(prefix + '/session', 200, { token: seller.token })).session;
    assert.equal(session.memberId, sellerSession.memberId);
    assert.equal(session.role, 'designer');
    assert.equal(session.permissions.markArt, true);
    assert.equal(session.permissions.writeCatalog, false);
    assert.equal(session.permissions.viewCosts, false);
    await call(prefix + '/catalog/sync', 200, { method: 'POST', token: seller.token, body: { id: randomUUID(), kind: 'set-art', productId, done: true } });
    await call(prefix + '/catalog/sync', 403, { method: 'POST', token: seller.token, body: { id: randomUUID(), kind: 'set-art', productId, done: false } });
    await call(prefix + '/catalog/sync', 403, { method: 'POST', token: seller.token, body: { id: randomUUID(), kind: 'save-unit', name: 'Litros' } });
    const [product] = await db.query<RowDataPacket[]>('SELECT art_done FROM recepcion_products WHERE business_id=? AND id=?', [businessA, productId]);
    assert.equal(product[0].art_done, 1);
  });

  await t.test('revoca acceso y revalida roles y usuarios sin esperar otro inicio de sesión', async () => {
    await changeAccess('none');
    assert.equal((await call(prefix + '/session', 403, { token: seller.token })).code, 'RECEPTION_ACCESS_DENIED');
    await call(prefix + '/catalog', 403, { token: seller.token });
    await call(prefix + '/catalog/sync', 403, { method: 'POST', token: seller.token, body: { id: randomUUID(), kind: 'set-art', productId, done: true } });
    await changeAccess('view');
    await db.execute('UPDATE users SET enabled=0 WHERE id=?', [seller.id]);
    await call(prefix + '/session', 401, { token: seller.token });
    await db.execute('UPDATE users SET enabled=1,role=\'admin\' WHERE id=?', [seller.id]);
    assert.equal((await call(prefix + '/session', 200, { token: seller.token })).session.role, 'admin');
    await db.execute("UPDATE users SET role='seller' WHERE id=?", [seller.id]);
    assert.equal((await call(prefix + '/session', 200, { token: seller.token })).session.role, 'viewer');
    await call(prefix + '/access', 403, { token: seller.token });
  });

  await t.test('licencia vencida conserva consulta y preferencias, bloquea escritura y permite retirar accesos', async () => {
    await db.execute("UPDATE business_licenses SET expires_at='2001-01-01' WHERE business_id=?", [businessA]);
    const { session } = await call(prefix + '/session', 200, { token: adminA.token });
    assert.equal(session.license.state, 'expired');
    assert.equal(session.readOnly, true);
    assert.equal(session.permissions.readCatalog, true);
    assert.equal(session.permissions.writeCatalog, false);
    assert.equal(session.permissions.markArt, false);
    await call(prefix + '/catalog', 200, { token: adminA.token });
    assert.equal((await call(prefix + '/preferences', 200, { method: 'PUT', token: adminA.token, body: { textSize: 'huge' } })).session.textSize, 'huge');
    const body = { id: randomUUID(), kind: 'save-unit', name: 'Bloqueado' };
    assert.equal((await call(prefix + '/catalog/sync', 403, { method: 'POST', token: adminA.token, body })).code, 'LICENSE_EXPIRED');
    const [receipts] = await db.query<RowDataPacket[]>('SELECT id FROM recepcion_catalog_operations WHERE business_id=? AND id=?', [businessA, body.id]);
    assert.equal(receipts.length, 0, 'Un fallo de licencia no confirma ni consume la operación pendiente.');
    await changeAccess('none');
    assert.equal((await call(prefix + '/session', 403, { token: seller.token })).code, 'RECEPTION_ACCESS_DENIED');
    await db.execute("UPDATE business_licenses SET expires_at='2099-01-01' WHERE business_id=?", [businessA]);
    await call(prefix + '/catalog/sync', 200, { method: 'POST', token: adminA.token, body });
  });

  await t.test('los cupos de licencia usan la cuenta de Lumis y no el identificador del miembro de Recepción', async () => {
    const third = await account(businessA, 'seller_third', 'seller');
    await changeAccess('design');
    await changeAccess('view', third.id);
    await db.execute("UPDATE business_licenses SET plan='free',expires_at=NULL WHERE business_id=?", [businessA]);
    assert.notEqual(adminA.id, adminSession.memberId, 'La prueba debe cubrir espacios de identificadores distintos.');
    assert.equal((await call(prefix + '/session', 200, { token: adminA.token })).session.readOnly, false);
    await call(prefix + '/catalog/sync', 200, { method: 'POST', token: adminA.token, body: { id: randomUUID(), kind: 'save-unit', name: 'Litros' } });
    await call(prefix + '/catalog/sync', 200, { method: 'POST', token: seller.token, body: { id: randomUUID(), kind: 'set-art', productId, done: true } });
    const excluded = await call(prefix + '/session', 200, { token: third.token });
    assert.equal(excluded.session.readOnly, true);
    await changeAccess('design', third.id);
    assert.equal((await call(prefix + '/catalog/sync', 403, { method: 'POST', token: third.token,
      body: { id: randomUUID(), kind: 'set-art', productId, done: true } })).code, 'USER_LIMIT_REACHED');
    await db.execute("UPDATE business_licenses SET plan='plus',expires_at='2099-01-01' WHERE business_id=?", [businessA]);
  });

  await t.test('cambios de cuenta, acceso o licencia mientras espera conexión impiden escribir o confirmar un recibo', async () => {
    for (const reason of ['role', 'disabled', 'license', 'access'] as const) {
      const operation = reason === 'access' ? { id: randomUUID(), kind: 'set-art', productId, done: true }
        : { id: randomUUID(), kind: 'save-unit', name: 'QA-' + reason };
      const token = reason === 'access' ? seller.token : adminA.token, memberId = reason === 'access' ? sellerSession.memberId : adminSession.memberId;
      try {
        await whileCatalogWaitsForConnection(() => call(prefix + '/catalog/sync', reason === 'disabled' ? 401 : 403, { method: 'POST', token, body: operation }), async () => {
          if (reason === 'role') await db.execute("UPDATE users SET role='seller' WHERE id=?", [adminA.id]);
          else if (reason === 'disabled') await db.execute('UPDATE users SET enabled=0 WHERE id=?', [adminA.id]);
          else if (reason === 'license') await db.execute("UPDATE business_licenses SET expires_at='2000-01-01' WHERE business_id=?", [businessA]);
          else await db.execute("UPDATE recepcion_users SET lumis_access='none' WHERE lumis_user_id=?", [seller.id]);
        });
        const [receipts] = await db.query<RowDataPacket[]>('SELECT id FROM recepcion_catalog_operations WHERE business_id=? AND user_id=? AND id=?', [businessA, memberId, operation.id]);
        assert.equal(receipts.length, 0, reason + ' no confirma la operación pendiente.');
        if (reason !== 'access') {
          const [units] = await db.query<RowDataPacket[]>('SELECT name FROM recepcion_units WHERE business_id=? AND name=?', [businessA, operation.name]);
          assert.equal(units.length, 0);
        }
      } finally {
        await db.execute("UPDATE users SET enabled=1,role='admin' WHERE id=?", [adminA.id]);
        await db.execute("UPDATE business_licenses SET plan='plus',status='active',expires_at='2099-01-01' WHERE business_id=?", [businessA]);
        await db.execute("UPDATE recepcion_users SET lumis_access='design' WHERE lumis_user_id=?", [seller.id]);
      }
    }
  });

  await t.test('el snapshot y las fotos revalidan la autorización al abrir su transacción, ocultando costos tras una degradación', async () => {
    try {
      const data = await whileCatalogWaitsForConnection(() => call(prefix + '/catalog', 200, { token: adminA.token }), async () => {
        await db.execute("UPDATE users SET role='seller' WHERE id=?", [adminA.id]);
        await db.execute("UPDATE recepcion_users SET lumis_access='view' WHERE lumis_user_id=?", [adminA.id]);
      });
      assert.equal(data.role, 'viewer'); assert.ok(!Object.hasOwn(data.products[0], 'salePrice'));
      for (const key of ['lots', 'suppliers', 'costings']) assert.deepEqual(data[key], []);
    } finally {
      await db.execute("UPDATE users SET role='admin' WHERE id=?", [adminA.id]);
      await db.execute("UPDATE recepcion_users SET lumis_access='none' WHERE lumis_user_id=?", [adminA.id]);
    }
    try {
      await whileCatalogWaitsForConnection(() => call(prefix + '/catalog/products/' + productId + '/photo', 403, { token: seller.token }),
        async () => { await db.execute("UPDATE recepcion_users SET lumis_access='none' WHERE lumis_user_id=?", [seller.id]); });
    } finally { await db.execute("UPDATE recepcion_users SET lumis_access='design' WHERE lumis_user_id=?", [seller.id]); }
  });

  await t.test('la migración es repetible y las claves de empresa impiden trasladar miembros accidentalmente', async () => {
    const folder = path.join(__dirname, '..', 'migrations');
    const migration = (await fs.readdir(folder)).find(name => name.startsWith('037_') && name.endsWith('.sql'));
    assert.ok(migration);
    const sql = await fs.readFile(path.join(folder, migration), 'utf8');
    await db.query(sql);
    await db.query(sql);
    const [legacyRows] = await db.query<RowDataPacket[]>('SELECT lumis_user_id,business_id FROM recepcion_users WHERE id=?', [legacy.id]);
    assert.equal(legacyRows[0].lumis_user_id, null);
    assert.equal(legacyRows[0].business_id, legacyBusiness);
    await assert.rejects(
      db.execute('UPDATE recepcion_users SET business_id=? WHERE lumis_user_id=?', [businessB, adminA.id]),
      (error: unknown) => ['ER_NO_REFERENCED_ROW_2', 'ER_NO_REFERENCED_ROW'].includes((error as { code: string }).code),
    );
    const [rows] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM business');
    assert.equal(rows[0].total, 4, 'La integración no duplica empresas ni importa las cuentas independientes.');
  });
});
