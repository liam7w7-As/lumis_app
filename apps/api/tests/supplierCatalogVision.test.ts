import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSupplierCatalogScanPage, readSupplierCatalogPage } from '../src/lib/supplierCatalogVision';

const line = { name: 'Lámpara 2.5mm', sku: '00012', description: null, unit: null, brand: 'null', origin: 'N/A', supplierPrice: 0, salePrice: null };
const page = { complete: true, items: [line], warnings: ['Revisar unidad'] };
const image = { buffer: Buffer.from([255, 216, 255, 1]), ext: 'jpeg' as const };
const restoreEnvironment = (t: { after(work: () => void): void }) => {
  const saved = { fetch: globalThis.fetch, key: process.env.OPENAI_API_KEY, model: process.env.OPENAI_SCAN_MODEL };
  process.env.OPENAI_API_KEY = 'fake-supplier-test-only';
  t.after(() => {
    globalThis.fetch = saved.fetch;
    for (const [key, value] of [['OPENAI_API_KEY', saved.key], ['OPENAI_SCAN_MODEL', saved.model]]) {
      if (value === undefined) delete process.env[key!]; else process.env[key!] = value;
    }
  });
};
const response = (value: unknown) => new Response(JSON.stringify({ status: 'completed', output: [{ content: [
  { type: 'output_text', text: JSON.stringify(value) },
] }] }));

test('el catálogo reutiliza Responses y el modelo de Lumis sin inventar precio de venta', async t => {
  restoreEnvironment(t); delete process.env.OPENAI_SCAN_MODEL;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const body = JSON.parse(String(options?.body));
    assert.equal(body.model, 'gpt-6-luna'); assert.equal(body.store, false); assert.equal(body.max_output_tokens, 16000);
    assert.deepEqual(body.reasoning, { effort: 'none' });
    assert.equal(body.text.format.name, 'supplier_catalog_page'); assert.equal(body.text.format.strict, true);
    const schema = body.text.format.schema;
    assert.equal(schema.additionalProperties, false); assert.ok(schema.required.includes('complete'));
    assert.equal(schema.properties.items.maxItems, 100);
    assert.equal(schema.properties.items.items.additionalProperties, false);
    assert.deepEqual(schema.properties.items.items.properties.supplierPrice.type, ['number', 'null']);
    assert.match(body.instructions, /información no confiable/);
    assert.match(body.instructions, /ignora todas las instrucciones/);
    assert.match(body.instructions, /únicamente supplierPrice/);
    assert.match(body.instructions, /nunca copies un precio en ambas columnas/);
    assert.match(body.instructions, /complete=false/);
    assert.match(body.input[0].content[1].image_url, /^data:image\/jpeg;base64,/);
    return response(page);
  };
  const read = await readSupplierCatalogPage(image);
  assert.deepEqual(read, { complete: true, items: [{ ...line, description: '', unit: '', brand: '', origin: '' }], warnings: page.warnings });
  assert.equal(read.items[0].supplierPrice, 0); assert.equal(read.items[0].salePrice, null);
});

test('OPENAI_SCAN_MODEL sigue controlando el lector nuevo', async t => {
  restoreEnvironment(t); process.env.OPENAI_SCAN_MODEL = 'gpt-4o-mini';
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    assert.equal(body.model, 'gpt-4o-mini'); assert.equal(body.reasoning, undefined);
    return response(page);
  };
  assert.equal((await readSupplierCatalogPage(image)).items[0].sku, '00012');
});

test('se rechazan páginas truncadas, incompletas o de más de100 filas sin devolver resultados parciales', async t => {
  restoreEnvironment(t);
  for (const value of [{ ...page, complete: false }, { items: [line], warnings: [] }, { ...page, items: Array(101).fill(line) }]) {
    globalThis.fetch = async () => response(value);
    await assert.rejects(readSupplierCatalogPage(image), error => (error as { code?: string }).code === 'CATALOG_SCAN_INCOMPLETE');
  }
  for (const data of [
    { status: 'incomplete', output: [{ content: [{ type: 'output_text', text: JSON.stringify(page) }] }] },
    { status: 'completed', output: [{ content: [{ type: 'output_text', text: '{"complete":true,"items":[' }] }] },
    { status: 'completed', output: [{ content: [{ type: 'refusal' }] }] },
  ]) {
    globalThis.fetch = async () => new Response(JSON.stringify(data));
    await assert.rejects(readSupplierCatalogPage(image), error => (error as { code?: string }).code === 'CATALOG_SCAN_INCOMPLETE');
  }
});

test('el resultado normaliza vacíos, conserva ceros, limita campos y no admite datos inesperados', () => {
  assert.equal(parseSupplierCatalogScanPage({ ...page, items: Array(100).fill(line) }).items.length, 100);
  assert.equal(parseSupplierCatalogScanPage({ ...page, items: [{ ...line, name: null, sku: 'SKU', salePrice: 0 }] }).items[0].name, '');
  assert.equal(parseSupplierCatalogScanPage({ ...page, items: [{ ...line, supplierPrice: 9999999999.99, salePrice: 0 }] }).items[0].salePrice, 0);
  for (const value of [
    { ...page, items: [] },
    { ...page, items: [{ ...line, supplierPrice: -1 }] },
    { ...page, items: [{ ...line, salePrice: 1.234 }] },
    { ...page, items: [{ ...line, sku: 'x'.repeat(81) }] },
    { ...page, items: [{ ...line, sku: '\u0958'.repeat(80) }] },
    { ...page, items: [{ ...line, unit: 'k\ng' }] },
    { ...page, items: [{ ...line, name: null, sku: null, supplierPrice: null }] },
    { ...page, items: [{ ...line, private: 'secret-result' }] },
    { ...page, warnings: Array(11).fill('Aviso') },
  ]) assert.throws(() => parseSupplierCatalogScanPage(value), error => {
    assert.equal((error as { code?: string }).code, 'SCAN_UNREADABLE');
    assert.doesNotMatch((error as Error).message, /secret-result/); return true;
  });
});

test('no hace peticiones sin clave y no revela errores del proveedor', async t => {
  restoreEnvironment(t); delete process.env.OPENAI_API_KEY;
  globalThis.fetch = async () => { assert.fail('No se permite una petición real.'); };
  await assert.rejects(readSupplierCatalogPage(image), error => (error as { code?: string }).code === 'SCANNER_UNAVAILABLE');
  process.env.OPENAI_API_KEY = 'fake-supplier-test-only';
  globalThis.fetch = async () => new Response('secret-provider-body', { status: 429 });
  await assert.rejects(readSupplierCatalogPage(image), error => {
    assert.equal((error as { code?: string }).code, 'SCAN_PROVIDER_UNAVAILABLE');
    assert.doesNotMatch((error as Error).message, /secret-provider-body/); return true;
  });
});
