import assert from 'node:assert/strict';
import test from 'node:test';
import { readAssistantImportPage } from '../src/lib/assistantImportVision';
import { parseSupplierCatalogScanPage } from '../src/lib/supplierCatalogVision';

const line = { name: 'Lámpara', sku: '0012', description: null, unit: 'Caja', brand: null, origin: null,
  supplierPrice: 0, salePrice: null, quantity: 12.125, imageBox: { left: .1, top: .2, width: .3, height: .4 } };
const page = { complete: true, items: [line], warnings: [], supplierName: 'Proveedor', currency: 'BOB', documentDate: '2026-12-15' };

test('el lector de compras separa costo y venta, cantidades y fotos de la misma fila', async t => {
  const key = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'mock-import-vision-only';
  t.after(() => { if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key; });
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options: RequestInit) => {
    const request = JSON.parse(String(options.body));
    assert.equal(request.store, false);
    assert.equal(request.text.format.name, 'assistant_import_page');
    assert.ok(request.text.format.schema.properties.items.items.required.includes('imageBox'));
    assert.match(request.instructions, /EMISOR\/proveedor/);
    assert.match(request.instructions, /nunca uses el logo/);
    assert.match(request.instructions, /portada, condiciones comerciales/);
    return Response.json({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(page) }] }] });
  });
  const found = await readAssistantImportPage({ buffer: Buffer.from([255, 216, 255, 1]), ext: 'jpeg' });
  assert.equal(found.items[0].supplierPrice, 0);
  assert.equal(found.items[0].salePrice, null);
  assert.equal(found.items[0].quantity, 12.125);
  assert.deepEqual(found.items[0].imageBox, line.imageBox);
  assert.equal(found.supplierName, 'Proveedor');
});

test('solo el flujo nuevo admite portadas sin productos; rechaza fechas y recortes inválidos', () => {
  const cover = { ...page, items: [], warnings: ['Portada sin productos.'] };
  assert.throws(() => parseSupplierCatalogScanPage(cover));
  assert.deepEqual(parseSupplierCatalogScanPage(cover, true).items, []);
  for (const changed of [
    { ...page, documentDate: '2026-02-30' },
    { ...page, items: [{ ...line, quantity: 1.12345 }] },
    { ...page, items: [{ ...line, imageBox: { left: .9, top: 0, width: .5, height: .2 } }] },
    { ...page, complete: false },
  ]) assert.throws(() => parseSupplierCatalogScanPage(changed, true));
});
