import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { SupplierCatalogImageReader } from '../src/lib/supplierCatalogVision';
import type { SupplierCatalogScanPage } from '../src/contracts/supplierCatalogScan';
import type { QuoteImageReader } from '../src/lib/quoteVision';
import type { ReceptionSheetReader } from '../src/lib/recepcionVision';

const page = (name = 'Artículo leído'): SupplierCatalogScanPage => ({ complete: true, items: [{ name, sku: '00012', description: '',
  unit: '', brand: '', origin: '', supplierPrice: 0, salePrice: null }], warnings: ['Revisar unidad'] });
const quoteLine = () => [{ name: 'Artículo', quantity: null, unit: null, unitPrice: null, codigoInterno: null }];
const receptionSheet = () => ({ name: 'Ficha', subtitle: null, description: null, category: null, finishes: [], sizes: [], tones: [],
  unitCost: null, salePrice: null, quantity: null, supplier: null });
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test('el catálogo lee páginas completas con recibos, permisos y cupos compartidos', {
  skip: process.env.LUMIS_INTEGRATION_TEST !== '1', timeout: 180000,
}, async t => {
  await import('dotenv/config');
  const host = process.env.DB_HOST || '127.0.0.1';
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(host), 'La prueba solo admite MySQL local.');
  const database = 'lumis_catalog_scan_test_' + process.pid + '_' + Date.now();
  const originalFetch = globalThis.fetch, originalKey = process.env.OPENAI_API_KEY;
  process.env.DB_NAME = database; process.env.JWT_SECRET = 'catalog-scan-test-only-' + database;
  process.env.OPENAI_API_KEY = 'fake-test-key-never-sent';
  const { config } = await import('../src/config');
  const mysql = await import('mysql2/promise');
  const db = await mysql.createConnection({ host, port: config.db.port, user: config.db.user, password: config.db.password, multipleStatements: true });
  let server: import('node:http').Server | undefined, closePool: (() => Promise<void>) | undefined;
  const releases = new Set<() => void>();
  t.after(async () => {
    releases.forEach(release => release());
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = originalKey;
    if (server) { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve())); }
    await closePool?.();
    assert.match(database, /^lumis_catalog_scan_test_\d+_\d+$/);
    await db.query('DROP DATABASE IF EXISTS ' + database); await db.end();
  });
  const { runMigrations } = await import('../src/db/migrate'); await runMigrations(); await db.changeUser({ database });
  const { pool } = await import('../src/db/pool'); closePool = () => pool.end();
  const { hashPassword } = await import('../src/lib/password'); const { signToken } = await import('../src/lib/jwt');
  const { monthKey } = await import('../src/lib/plans'); const { ApiError } = await import('../src/middlewares/errorHandler');
  const { createApp } = await import('../src/app');
  let reads = 0, quoteReads = 0, receptionReads = 0;
  let reader: SupplierCatalogImageReader = async () => page();
  let quoteReader: QuoteImageReader = async () => quoteLine();
  let receptionReader: ReceptionSheetReader = async () => receptionSheet();
  server = createApp({ supplierCatalogImageReader: async image => { reads++; return reader(image); },
    quoteImageReader: async image => { quoteReads++; return quoteReader(image); },
    receptionSheetReader: async image => { receptionReads++; return receptionReader(image); },
  }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server!.once('listening', resolve));
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  // A missing injection or regression must fail locally, never send even a fake key to OpenAI.
  globalThis.fetch = async (input, options) => {
    const address = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    assert.equal(new URL(address).origin, base, 'Las pruebas no permiten peticiones a proveedores externos.');
    return originalFetch(input, options);
  };
  const call = async (route: string, token: string | undefined, body?: unknown, status = 200) => {
    const response = await fetch(base + route, { method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data;
  };
  const business = async (name: string) => {
    const [created] = await db.execute<ResultSetHeader>('INSERT INTO business (nombre) VALUES (?)', [name]);
    await db.execute("INSERT INTO business_licenses (business_id,plan) VALUES (?,'free')", [created.insertId]); return created.insertId;
  };
  const businessA = await business('Catálogo escaneo A'), businessB = await business('Catálogo escaneo B');
  const passwordHash = await hashPassword('catalog-scan-test-only-password');
  const account = async (businessId: number, username: string, role = 'admin') => {
    const [created] = await db.execute<ResultSetHeader>('INSERT INTO users (business_id,name,username,email,password_hash,role) VALUES (?,?,?,?,?,?)',
      [businessId, username, username, null, passwordHash, role]);
    return { id: created.insertId, token: signToken(created.insertId) };
  };
  const admin = await account(businessA, 'catalog_scan_admin'), other = await account(businessB, 'catalog_scan_other');
  const seller = await account(businessA, 'catalog_scan_seller', 'seller');
  const createCatalog = async (businessId: number, label: string) => {
    const supplierId = randomUUID(), catalogId = randomUUID();
    await db.execute('INSERT INTO supplier_catalog_suppliers (business_id,id,name,contact,phone,email,notes) VALUES (?,?,?,\'\',\'\',\'\',\'\')', [businessId, supplierId, label]);
    await db.execute("INSERT INTO supplier_catalogs (business_id,id,supplier_id,name,currency,source,source_name) VALUES (?,?,?,?,'Bs.','manual','')", [businessId, catalogId, supplierId, label]);
    return catalogId;
  };
  const catalogId = await createCatalog(businessA, 'Catálogo propio'), secondCatalog = await createCatalog(businessA, 'Segunda lista');
  const foreignCatalog = await createCatalog(businessB, 'Catálogo privado B');
  await db.execute("INSERT INTO recepcion_users (business_id,name,username,password_hash,role) VALUES (?,'Independiente','catalog_scan_legacy',?,'admin')", [businessB, passwordHash]);
  const membership = (await call('/api/modules/recepcion/session', admin.token)).session;
  assert.notEqual(membership.memberId, admin.id, 'El cupo se verifica con el usuario principal de Lumis, no con el miembro de Recepción.');
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]).toString('base64');
  const otherImage = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 2]).toString('base64');
  const scan = (scanId = randomUUID(), status = 200, token = admin.token, target: string | null = catalogId, base64 = image) =>
    call('/api/catalog/scan', token, { scanId, catalogId: target, base64 }, status);
  const quote = (status = 200) => call('/api/quotes/scan', admin.token, { scanId: randomUUID(), base64: image }, status);
  const reception = (status = 200) => call('/api/modules/recepcion/scan', admin.token, { scanId: randomUUID(), base64: image }, status);
  const usage = async (businessId = businessA, period = 'lifetime') => {
    const [rows] = await db.query<RowDataPacket[]>("SELECT used FROM license_usage WHERE business_id=? AND meter='scans' AND period_key=?", [businessId, period]);
    return Number(rows[0]?.used ?? 0);
  };
  const reset = async (used = 0) => {
    await db.execute("UPDATE users SET role='admin',enabled=1 WHERE id=?", [admin.id]);
    await db.execute("UPDATE business_licenses SET plan='free',status='active',expires_at=NULL WHERE business_id=?", [businessA]);
    for (const table of ['supplier_catalog_scans', 'quote_scans', 'recepcion_sheet_scans', 'license_usage']) {
      await db.execute('DELETE FROM ' + table + ' WHERE business_id=?', [businessA]);
    }
    await db.execute("INSERT INTO license_usage (business_id,meter,period_key,used) VALUES (?,'scans','lifetime',?)", [businessA, used]);
    reader = async () => page(); quoteReader = async () => quoteLine(); receptionReader = async () => receptionSheet();
    process.env.OPENAI_API_KEY = 'fake-test-key-never-sent';
  };
  const waitReader = (kind: 'catalog' | 'quote' | 'reception', name = 'Resultado en espera') => {
    const started = deferred(), done = deferred(); releases.add(done.resolve);
    if (kind === 'catalog') reader = async () => { started.resolve(); await done.promise; return page(name); };
    else if (kind === 'quote') quoteReader = async () => { started.resolve(); await done.promise; return quoteLine(); };
    else receptionReader = async () => { started.resolve(); await done.promise; return receptionSheet(); };
    return { started: started.promise, finish: done.resolve };
  };

  await t.test('exige administrador, catálogo de su empresa y una imagen válida antes de invocar el lector', async () => {
    await call('/api/catalog/scan', undefined, { scanId: randomUUID(), catalogId, base64: image }, 401);
    assert.equal((await scan(randomUUID(), 403, seller.token)).code, 'CATALOG_ACCESS_DENIED');
    await scan(randomUUID(), 404, admin.token, foreignCatalog);
    await call('/api/catalog/scan', admin.token, { scanId: randomUUID(), catalogId, base64: image, businessId: businessB }, 400);
    await scan(randomUUID(), 400, admin.token, catalogId, 'texto-invalido');
    const large = Buffer.alloc(2_000_001); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(large);
    assert.equal((await scan(randomUUID(), 413, admin.token, catalogId, large.toString('base64'))).code, 'CATALOG_SCAN_TOO_LARGE');
    assert.equal(reads, 0); assert.equal(await usage(), 0);
  });

  await t.test('lee antes de crear proveedor y separa los recibos de cada usuario y empresa', async () => {
    const draftBusiness = await business('Solo borradores'), independentBusiness = await business('Borradores independientes');
    const owner = await account(draftBusiness, 'catalog_draft_owner'), colleague = await account(draftBusiness, 'catalog_draft_colleague');
    const independent = await account(independentBusiness, 'catalog_draft_independent');
    const id = randomUUID(), before = reads;
    await call('/api/catalog/scan', undefined, { scanId: id, base64: image }, 401);
    assert.equal((await scan(id, 403, seller.token, null)).code, 'CATALOG_ACCESS_DENIED');
    reader = async () => page('Borrador privado del administrador');
    const first = await call('/api/catalog/scan', owner.token, { scanId: id, base64: image });
    assert.equal(reads, before + 1); assert.equal(await usage(draftBusiness), 1);
    assert.deepEqual(await scan(id, 200, owner.token, null), first, 'Omitir catálogo y enviar null recuperan el mismo recibo.');
    assert.equal(reads, before + 1); assert.equal(await usage(draftBusiness), 1);
    assert.equal((await scan(id, 409, owner.token, null, otherImage)).code, 'SCAN_ID_REUSED');
    await scan(randomUUID(), 404, owner.token, foreignCatalog);
    await scan(randomUUID(), 404, owner.token, randomUUID());
    await call('/api/catalog/scan', owner.token, { scanId: id, catalogId: '', base64: image }, 400);
    reader = async () => page('Borrador del otro administrador');
    assert.equal((await scan(id, 200, colleague.token, null)).scan.items[0].name, 'Borrador del otro administrador');
    assert.equal(await usage(draftBusiness), 2);
    reader = async () => page('Borrador de otra empresa');
    assert.equal((await scan(id, 200, independent.token, null)).scan.items[0].name, 'Borrador de otra empresa');
    assert.deepEqual(await scan(id, 200, owner.token, null), first);
    assert.equal(reads, before + 3); assert.equal(await usage(independentBusiness), 1);
    const [receipts] = await db.query<RowDataPacket[]>(
      'SELECT catalog_id FROM supplier_catalog_scans WHERE business_id=? AND user_id=? AND scan_id=?', [draftBusiness, owner.id, id]);
    assert.equal(receipts[0].catalog_id, null);
    for (const businessId of [draftBusiness, independentBusiness]) {
      const snapshot = (await call('/api/catalog/snapshot', businessId === draftBusiness ? owner.token : independent.token)).snapshot;
      assert.deepEqual(snapshot.suppliers, []); assert.deepEqual(snapshot.catalogs, []); assert.deepEqual(snapshot.items, []);
      const [commercial] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM products WHERE business_id=?', [businessId]);
      assert.equal(Number(commercial[0].total), 0, 'La lectura no publica productos del negocio.');
    }
  });

  await t.test('un scanId no puede pasar de borrador a catálogo ni de catálogo a borrador', async () => {
    await reset(); const draftId = randomUUID(), boundId = randomUUID(), before = reads;
    await scan(draftId, 200, admin.token, null);
    assert.equal((await scan(draftId, 409)).code, 'SCAN_ID_REUSED');
    await scan(boundId);
    assert.equal((await scan(boundId, 409, admin.token, null)).code, 'SCAN_ID_REUSED');
    assert.equal(reads, before + 2); assert.equal(await usage(), 2);
  });

  await t.test('una lectura sin proveedor reserva el mismo cupo compartido con cotizaciones y Recepción', async () => {
    await reset(4); const gate = waitReader('catalog'), id = randomUUID();
    const running = scan(id, 200, admin.token, null); await gate.started;
    try {
      assert.equal((await quote(409)).code, 'SCAN_PENDING');
      assert.equal((await reception(409)).code, 'SCAN_PENDING');
      assert.equal((await scan(randomUUID(), 409, admin.token, null)).code, 'SCAN_PENDING');
      assert.equal(await usage(), 4);
    } finally { gate.finish(); }
    await running; assert.equal(await usage(), 5);
  });

  await t.test('replay conserva resultado y consume una vez sin guardar productos, artículos ni cambios en el catálogo', async () => {
    await reset(); const id = randomUUID(), before = reads;
    reader = async () => ({ complete: true, items: [{ ...page().items[0], unit: null, description: 'null', brand: 'N/A' }], warnings: [] } as unknown as SupplierCatalogScanPage);
    const result = await scan(id); assert.equal(reads, before + 1); assert.equal(await usage(), 1);
    assert.equal(result.scan.items[0].unit, ''); assert.equal(result.scan.items[0].description, '');
    assert.equal(result.scan.items[0].supplierPrice, 0); assert.equal(result.scan.items[0].salePrice, null);
    await db.execute("UPDATE license_usage SET used=5 WHERE business_id=? AND meter='scans' AND period_key='lifetime'", [businessA]);
    delete process.env.OPENAI_API_KEY;
    assert.deepEqual(await scan(id), result); assert.equal(reads, before + 1); assert.equal(await usage(), 5);
    assert.equal((await scan(id, 409, admin.token, catalogId, otherImage)).code, 'SCAN_ID_REUSED');
    assert.equal((await scan(id, 409, admin.token, secondCatalog)).code, 'SCAN_ID_REUSED');
    const [counts] = await db.query<RowDataPacket[]>(`SELECT
      (SELECT COUNT(*) FROM supplier_catalog_items WHERE business_id=?) AS catalog_items,
      (SELECT COUNT(*) FROM products WHERE business_id=?) AS products,
      (SELECT version FROM supplier_catalogs WHERE business_id=? AND id=?) AS catalog_version`, [businessA, businessA, businessA, catalogId]);
    assert.equal(Number(counts[0].catalog_items), 0); assert.equal(Number(counts[0].products), 0); assert.equal(Number(counts[0].catalog_version), 1);
    process.env.OPENAI_API_KEY = 'fake-test-key-never-sent';
    assert.equal((await scan(randomUUID(), 403)).code, 'PLAN_LIMIT_REACHED');
    await scan(id, 200, other.token, foreignCatalog); assert.equal(await usage(businessB), 1);
  });

  await t.test('rechaza lecturas incompletas o fallidas, libera reserva y solo cobra cuando el reintento termina', async () => {
    await reset(); const id = randomUUID();
    for (const incomplete of [{ ...page(), complete: false }, { items: page().items, warnings: [] }, { ...page(), items: Array(101).fill(page().items[0]) }]) {
      reader = async () => incomplete as unknown as SupplierCatalogScanPage;
      assert.equal((await scan(randomUUID(), 422)).code, 'CATALOG_SCAN_INCOMPLETE'); assert.equal(await usage(), 0);
    }
    reader = async () => { throw new ApiError(503, 'Lector no disponible', 'SCAN_PROVIDER_UNAVAILABLE'); };
    await scan(id, 503); assert.equal(await usage(), 0);
    const [failed] = await db.query<RowDataPacket[]>('SELECT state,result_json FROM supplier_catalog_scans WHERE business_id=? AND user_id=? AND scan_id=?', [businessA, admin.id, id]);
    assert.equal(failed[0].state, 'failed'); assert.equal(failed[0].result_json, null);
    reader = async () => page('Reintentada'); assert.equal((await scan(id)).scan.items[0].name, 'Reintentada'); assert.equal(await usage(), 1);
  });

  await t.test('una última reserva de catálogo impide que cotización o Recepción superen el cupo compartido', async () => {
    await reset(4); const gate = waitReader('catalog'), id = randomUUID();
    const running = scan(id); await gate.started;
    try {
      assert.equal((await quote(409)).code, 'SCAN_PENDING'); assert.equal((await reception(409)).code, 'SCAN_PENDING');
      await scan(id, 409); assert.equal(await usage(), 4);
    } finally { gate.finish(); }
    await running; assert.equal(await usage(), 5);
  });

  await t.test('solo permite dos lecturas simultáneas sumando catálogo, cotización y Recepción', async () => {
    await reset(); const firstGate = waitReader('quote'), first = quote(); await firstGate.started;
    const secondGate = waitReader('reception'), second = reception(); await secondGate.started;
    try { assert.equal((await scan(randomUUID(), 409)).code, 'SCAN_PENDING'); }
    finally { firstGate.finish(); secondGate.finish(); }
    await Promise.all([first, second]); assert.equal(await usage(), 2);
    await reset(); const oneGate = waitReader('catalog'), one = scan(); await oneGate.started;
    const twoGate = waitReader('catalog'), two = scan(); await twoGate.started;
    try {
      await scan(randomUUID(), 409); await quote(409); await reception(409);
      reader = async () => page('Empresa independiente B');
      await scan(randomUUID(), 200, other.token, foreignCatalog);
    } finally { oneGate.finish(); twoGate.finish(); }
    await Promise.all([one, two]); assert.equal(await usage(), 2);
  });

  await t.test('una reserva cuenta para el máximo simultáneo aunque el plan cambie de periodo', async () => {
    await reset(); const oneGate = waitReader('catalog'), one = scan(); await oneGate.started;
    const twoGate = waitReader('catalog'), two = scan(); await twoGate.started;
    await db.execute("UPDATE business_licenses SET plan='pro',expires_at='2099-01-01' WHERE business_id=?", [businessA]);
    try {
      assert.equal((await scan(randomUUID(), 409)).code, 'SCAN_PENDING');
      assert.equal((await quote(409)).code, 'SCAN_PENDING');
      assert.equal((await reception(409)).code, 'SCAN_PENDING');
    }
    finally { oneGate.finish(); twoGate.finish(); }
    await Promise.all([one, two]); assert.equal(await usage(businessA, monthKey()), 2);
  });

  await t.test('la respuesta de un lease vencido no pisa al reintento ni cobra dos veces', async () => {
    await reset(); const id = randomUUID(), gate = waitReader('catalog', 'Resultado viejo'), old = scan(id, 409); await gate.started;
    await db.execute('UPDATE supplier_catalog_scans SET started_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 121 SECOND) WHERE business_id=? AND user_id=? AND scan_id=?', [businessA, admin.id, id]);
    reader = async () => page('Resultado nuevo'); const current = await scan(id); gate.finish(); await old;
    assert.deepEqual(await scan(id), current); assert.equal(await usage(), 1);
    await reset(); const expiredId = randomUUID(), expiredGate = waitReader('catalog'), expired = scan(expiredId, 409); await expiredGate.started;
    await db.execute('UPDATE supplier_catalog_scans SET started_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 121 SECOND) WHERE business_id=? AND user_id=? AND scan_id=?', [businessA, admin.id, expiredId]);
    expiredGate.finish(); await expired; assert.equal(await usage(), 0);
  });

  await t.test('cotizaciones y Recepción tampoco confirman un lease vencido si nadie inició un reemplazo', async () => {
    for (const kind of ['quote', 'reception'] as const) {
      await reset(); const id = randomUUID(), gate = waitReader(kind);
      const running = call(kind === 'quote' ? '/api/quotes/scan' : '/api/modules/recepcion/scan', admin.token, { scanId: id, base64: image }, 409);
      await gate.started;
      const table = kind === 'quote' ? 'quote_scans' : 'recepcion_sheet_scans', userId = kind === 'quote' ? admin.id : membership.memberId;
      await db.execute('UPDATE ' + table + ' SET started_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 121 SECOND) WHERE business_id=? AND user_id=? AND scan_id=?', [businessA, userId, id]);
      gate.finish(); assert.equal((await running).code, 'SCAN_PENDING'); assert.equal(await usage(), 0);
      const [rows] = await db.query<RowDataPacket[]>('SELECT ' + (kind === 'quote' ? 'status' : 'state') + ' AS state,result_json FROM ' + table + ' WHERE business_id=? AND user_id=? AND scan_id=?', [businessA, userId, id]);
      assert.equal(rows[0].state, 'failed'); assert.equal(rows[0].result_json, null);
    }
  });

  await t.test('deshabilitar una cuenta Plus durante el escaneo de cotización impide entregar y cobrar el resultado', async () => {
    await reset(); await db.execute("UPDATE business_licenses SET plan='plus',expires_at='2099-01-01' WHERE business_id=?", [businessA]);
    const id = randomUUID(), gate = waitReader('quote');
    const running = call('/api/quotes/scan', admin.token, { scanId: id, base64: image }, 401); await gate.started;
    try {
      await db.execute('UPDATE users SET enabled=0 WHERE id=?', [admin.id]); gate.finish(); await running;
      assert.equal(await usage(businessA, monthKey()), 0);
      const [rows] = await db.query<RowDataPacket[]>('SELECT status,result_json FROM quote_scans WHERE business_id=? AND user_id=? AND scan_id=?', [businessA, admin.id, id]);
      assert.equal(rows[0].status, 'failed'); assert.equal(rows[0].result_json, null);
    } finally { gate.finish(); await db.execute('UPDATE users SET enabled=1 WHERE id=?', [admin.id]); }
  });

  await t.test('deshabilitar, degradar o vencer la licencia durante IA impide entregar y cobrar la página', async () => {
    for (const target of [catalogId, null]) for (const change of ['disabled', 'role', 'license'] as const) {
      await reset(); if (change === 'license') await db.execute("UPDATE business_licenses SET plan='pro',expires_at='2099-01-01' WHERE business_id=?", [businessA]);
      const gate = waitReader('catalog'), running = scan(randomUUID(), change === 'disabled' ? 401 : 403, admin.token, target); await gate.started;
      if (change === 'disabled') await db.execute('UPDATE users SET enabled=0 WHERE id=?', [admin.id]);
      else if (change === 'role') await db.execute("UPDATE users SET role='seller' WHERE id=?", [admin.id]);
      else await db.execute("UPDATE business_licenses SET expires_at='2000-01-01' WHERE business_id=?", [businessA]);
      gate.finish(); const failure = await running;
      if (change === 'role') assert.equal(failure.code, 'CATALOG_ACCESS_DENIED');
      if (change === 'license') assert.equal(failure.code, 'LICENSE_EXPIRED');
      assert.equal(await usage(), 0); assert.equal(await usage(businessA, monthKey()), 0);
    }
  });

  await t.test('los tres módulos comparten el límite de20 lecturas por minuto sin llamar a IA en exceso', async () => {
    await reset(); await db.execute("UPDATE business_licenses SET plan='pro',expires_at='2099-01-01' WHERE business_id=?", [businessA]);
    const id = randomUUID(); await scan(id);
    for (let index = 0; index < 6; index++) await scan();
    for (let index = 0; index < 6; index++) await quote();
    for (let index = 0; index < 7; index++) await reception();
    const before = [reads, quoteReads, receptionReads];
    assert.equal((await scan(randomUUID(), 429)).code, 'SCAN_RATE_LIMITED');
    await quote(429); await reception(429);
    assert.deepEqual([reads, quoteReads, receptionReads], before); assert.equal(await usage(businessA, monthKey()), 20);
    await scan(id); assert.equal(reads, before[0]);
  });

  await t.test('el límite de reintentos por página y los cupos mensuales respetan resultados confirmados', async () => {
    await reset(); const id = randomUUID(); reader = async () => { throw new ApiError(503, 'Temporal', 'SCAN_PROVIDER_UNAVAILABLE'); };
    for (let at = 0; at < 3; at++) await scan(id, 503);
    assert.equal((await scan(id, 429)).code, 'SCAN_RATE_LIMITED'); assert.equal(await usage(), 0);
    await reset(); await db.execute("UPDATE business_licenses SET plan='pro',expires_at='2099-01-01' WHERE business_id=?", [businessA]);
    await db.execute("INSERT INTO license_usage (business_id,meter,period_key,used) VALUES (?,'scans','1900-01',50)", [businessA]);
    await scan(); assert.equal(await usage(businessA, monthKey()), 1); assert.equal(await usage(businessA, '1900-01'), 50);
    assert.ok(membership.memberId);
  });

  await t.test('IDs antiguos no evaden los20 intentos por minuto y los replays completos siguen sin llamar a IA', async () => {
    await reset(); await db.execute("UPDATE business_licenses SET plan='pro',expires_at='2099-01-01' WHERE business_id=?", [businessA]);
    const send = (kind: 'catalog' | 'quote' | 'reception', id: string, status = 200) => kind === 'catalog' ? scan(id, status)
      : call(kind === 'quote' ? '/api/quotes/scan' : '/api/modules/recepcion/scan', admin.token, { scanId: id, base64: image }, status);
    const kinds = ['catalog', 'quote', 'reception'] as const;
    const complete = kinds.map(kind => ({ kind, id: randomUUID() }));
    for (const value of complete) await send(value.kind, value.id);
    const failure = async () => { throw new ApiError(503, 'Lector temporalmente no disponible', 'SCAN_PROVIDER_UNAVAILABLE'); };
    reader = failure; quoteReader = failure; receptionReader = failure;
    const pending = Array.from({ length: 9 }, (_, index) => ({ kind: kinds[index % kinds.length], id: randomUUID() }));
    for (const value of pending) await send(value.kind, value.id, 503);
    for (const table of ['supplier_catalog_scans', 'quote_scans', 'recepcion_sheet_scans']) {
      await db.execute('UPDATE ' + table + ' SET created_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 3 HOUR) WHERE business_id=?', [businessA]);
    }
    // Twelve distinct old IDs, but three successes + nine failures + eight retries = twenty AI attempts.
    for (const value of pending.slice(0, 8)) await send(value.kind, value.id, 503);
    const before = [reads, quoteReads, receptionReads];
    for (const kind of kinds) {
      const old = pending.find(value => value.kind === kind)!;
      assert.equal((await send(kind, old.id, 429)).code, 'SCAN_RATE_LIMITED');
      assert.equal((await send(kind, randomUUID(), 429)).code, 'SCAN_RATE_LIMITED');
    }
    for (const value of complete) await send(value.kind, value.id);
    assert.deepEqual([reads, quoteReads, receptionReads], before);
    assert.equal(await usage(businessA, monthKey()), 3, 'Los fallos y reintentos no consumen cupo de escaneo.');
    // An independent Reception receipt in the same company must not throttle the integrated readers.
    for (const table of ['supplier_catalog_scans', 'quote_scans', 'recepcion_sheet_scans']) {
      await db.execute('UPDATE ' + table + ' SET started_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 2 MINUTE) WHERE business_id=?', [businessA]);
    }
    await db.execute(`INSERT INTO recepcion_sheet_scans
      (business_id,user_id,scan_id,image_hash,state,lease_token,started_at,period_key,attempts)
      VALUES (?,?,?,?,'failed',?,UTC_TIMESTAMP(),NULL,99)`, [businessA, membership.memberId, randomUUID(), '0'.repeat(64), randomUUID()]);
    reader = async () => page(); await scan(); assert.equal(await usage(businessA, monthKey()), 4);
  });

  await t.test('la migración es repetible y pdf/images solo se publican mediante revisión y sync explícito', async () => {
    await reset(); const sql = await fs.readFile(path.resolve('migrations/040_supplier_catalog_scans.sql'), 'utf8'); await db.query(sql); await db.query(sql);
    const unassigned = await fs.readFile(path.resolve('migrations/042_supplier_catalog_unassigned_scans.sql'), 'utf8');
    await db.query(unassigned); await db.query(unassigned);
    for (const [at, type] of ['pdf', 'images'].entries()) {
      await call('/api/catalog/sync', admin.token, { id: randomUUID(), kind: 'save-items', catalogId, expectedVersion: at + 1,
        items: [{ id: randomUUID(), catalogId, sku: '', name: 'Artículo revisado', description: '', unit: 'Unidad', brand: '', origin: '', supplierPrice: null, salePrice: 0 }],
        source: { type, name: 'Lista del proveedor' } });
    }
    const snapshot = (await call('/api/catalog/snapshot', admin.token)).snapshot;
    assert.equal(snapshot.catalogs.find((value: { id: string }) => value.id === catalogId).source, 'images');
    assert.equal(snapshot.items.length, 2);
    const [commercial] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM products WHERE business_id=?', [businessA]); assert.equal(Number(commercial[0].total), 0);
  });
  await t.test('el asistente solo lee PDF con beta activa y verifica el acceso al finalizar', async () => {
    await reset();
    const route = '/api/assistant/catalog-scan';
    const payload = { scanId: randomUUID(), catalogId: null, base64: image };
    const setBeta = (enabled: boolean) => db.execute('UPDATE users SET assistant_beta=? WHERE id=?', [Number(enabled), admin.id]);
    const before = reads;
    assert.equal((await call(route, admin.token, payload, 403)).code, 'ASSISTANT_DISABLED');
    assert.equal(reads, before);
    await setBeta(true);
    await call(route, admin.token, { ...payload, catalogId }, 400);
    assert.equal((await call(route, admin.token, payload)).scan.id, payload.scanId);
    assert.equal(await usage(), 1);
    await call(route, admin.token, payload);
    assert.equal(reads, before + 1);
    assert.equal(await usage(), 1);
    const gate = waitReader('catalog');
    const reading = call(route, admin.token, { ...payload, scanId: randomUUID() }, 403);
    await gate.started;
    try { await setBeta(false); }
    finally { gate.finish(); }
    assert.equal((await reading).code, 'ASSISTANT_DISABLED');
    assert.equal((await call(route, admin.token, payload, 403)).code, 'ASSISTANT_DISABLED');
    assert.equal(await usage(), 1);
    await scan(randomUUID(), 200, admin.token, null);
    assert.equal(await usage(), 2, 'La importación directa conserva el acceso habitual.');
  });

});
