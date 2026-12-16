import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAssistantImportScanPage, readAssistantImportPage } from '../src/lib/assistantImportVision';
import { parseSupplierCatalogScanPage } from '../src/lib/supplierCatalogVision';

const line = { name: 'Lámpara', sku: '0012', description: null, unit: 'Caja', brand: null, origin: null,
  supplierPrice: 0, salePrice: null, quantity: 12.125, imageBox: { left: .1, top: .2, width: .3, height: .4 } };
const page = { complete: true, items: [line], warnings: [], supplierName: 'Proveedor', currency: 'BOB', documentDate: '2026-12-15' };
const purchaseLine = { ...line, quantitySource: { kind: 'purchased', label: 'Cantidad' }, unitSource: 'U. Medida: Caja' };
const purchase = { ...page, documentKind: 'purchase', items: [purchaseLine] };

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
    return Response.json({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(purchase) }] }] });
  });
  const found = await readAssistantImportPage({ buffer: Buffer.from([255, 216, 255, 1]), ext: 'jpeg' });
  assert.equal(found.items[0].supplierPrice, 0);
  assert.equal(found.items[0].salePrice, null);
  assert.equal(found.items[0].quantity, 12.125);
  assert.deepEqual(found.items[0].imageBox, line.imageBox);
  assert.equal(found.supplierName, 'Proveedor');
  assert.equal(found.items[0].unit, 'Caja');
  assert.equal('quantitySource' in found.items[0], false, 'La evidencia interna no cambia el contrato de la app.');
});

test('un catálogo de precios nunca aporta una cantidad comprada aunque la IA marque purchased', () => {
  const result = parseAssistantImportScanPage({ ...purchase, documentKind: 'catalog', items: [
    { ...purchaseLine, name: 'Panel led 6W', supplierPrice: 18, quantity: 110, quantitySource: { kind: 'purchased', label: 'Cantidad' }, unitSource: 'U/CAJA' },
    { ...purchaseLine, name: 'Panel led 12W', supplierPrice: 25, quantity: 72, quantitySource: { kind: 'package_size', label: 'U/CAJA' }, unitSource: 'U/CAJA' },
  ] });
  assert.deepEqual(result.items.map(row => row.quantity), [null, null]);
  assert.deepEqual(result.items.map(row => row.unit), ['', '']);
  assert.deepEqual(result.items.map(row => row.supplierPrice), [18, 25]);
  assert.match(result.warnings.join(' '), /no son cantidades compradas/);
});

test('los encabezados de empaque y stock se bloquean incluso dentro de una factura mal clasificada por la IA', () => {
  for (const label of ['U/CAJA', 'U. por caja', 'Unid. x Caja', 'UNIDADES POR CAJA', 'PZS/CAJA', 'PCS/CTN', 'Qty per Carton',
    'Unidades por paquete', 'Pack size', 'Stock', 'Existencias', 'Disponibilidad', 'Dispo.']) {
    const result = parseAssistantImportScanPage({ ...purchase, items: [{ ...purchaseLine,
      quantity: 110, quantitySource: { kind: 'purchased', label }, unitSource: label,
    }] });
    assert.equal(result.items[0].quantity, null, label);
    assert.equal(result.items[0].unit, '', label);
  }
});

test('conserva cantidades de compras reales y unidades explícitas sin convertir cajas en unidades', () => {
  const result = parseAssistantImportScanPage({ ...purchase, items: [
    { ...purchaseLine, quantity: 3, unit: 'Caja' },
    { ...purchaseLine, quantity: 2.5, unit: 'kg', unitSource: 'U.M.: kg' },
    { ...purchaseLine, quantity: 0, unit: 'Unidad', unitSource: 'Unidad: pieza' },
  ] });
  assert.deepEqual(result.items.map(row => row.quantity), [3, 2.5, 0]);
  assert.deepEqual(result.items.map(row => row.unit), ['Caja', 'kg', 'Unidad']);
});

test('una cantidad sin evidencia de compra queda vacía; el empaque puede conservarse en la descripción', () => {
  const result = parseAssistantImportScanPage({ ...purchase, items: [
    { ...purchaseLine, quantitySource: { kind: 'purchased', label: null } },
    { ...purchaseLine, quantitySource: { kind: 'unknown', label: 'Cantidad' } },
    { ...purchaseLine, description: '110 unidades por caja', quantity: 110, quantitySource: { kind: 'package_size', label: 'Contenido' } },
    { ...purchaseLine, quantitySource: { kind: 'stock', label: 'Cantidad' } },
  ] });
  assert.ok(result.items.every(row => row.quantity === null));
  assert.equal(result.items[2].description, '110 unidades por caja');
  assert.equal(result.items[2].supplierPrice, 0);
});

test('la página sin evidencia o con datos inválidos falla completa antes de publicar productos', () => {
  for (const invalid of [page, { ...purchase, documentKind: 'unknown' }, { ...purchase, items: [line] },
    { ...purchase, documentKind: 'catalog', items: [{ ...purchaseLine, quantity: '110' }] },
    { ...purchase, items: [{ ...purchaseLine, quantitySource: { kind: 'purchased', label: 'Cantidad', extra: true } }] },
  ]) assert.throws(() => parseAssistantImportScanPage(invalid));
  assert.deepEqual(parseAssistantImportScanPage({ ...purchase, documentKind: 'catalog', items: [] }).items, []);
});

test('un recorte de foto fuera de la página no elimina las filas válidas del catálogo ni permite usar la imagen inválida', () => {
  const result = parseAssistantImportScanPage({ ...purchase, documentKind: 'catalog', items: [
    { ...purchaseLine, name: 'Pera Estrella 6W', supplierPrice: 23, quantity: 100,
      imageBox: { left: .03, top: .83, width: .37, height: .20 }, quantitySource: { kind: 'package_size', label: 'U/CAJA' }, unitSource: 'U/CAJA' },
    { ...purchaseLine, name: 'Tubo Lluvia 4W', supplierPrice: 23.5, imageBox: { left: .03, top: .6, width: .37, height: .2 } },
  ] });
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].name, 'Pera Estrella 6W');
  assert.equal(result.items[0].supplierPrice, 23);
  assert.equal(result.items[0].quantity, null);
  assert.equal(result.items[0].imageBox, null);
  assert.deepEqual(result.items[1].imageBox, { left: .03, top: .6, width: .37, height: .2 });
  assert.match(result.warnings.join(' '), /1 recorte de foto/);
  assert.throws(() => parseAssistantImportScanPage({ ...purchase, items: [{ ...purchaseLine, supplierPrice: -1, imageBox: { left: .9, top: 0, width: .5, height: .2 } }] }));
});

test('un aviso largo del modelo no descarta productos ni cantidades verificadas de una compra real', () => {
  const warning = 'Las imágenes agrupan varios productos y se deben revisar. '.repeat(12);
  const result = parseAssistantImportScanPage({ ...purchase, warnings: [warning] });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].quantity, 12.125);
  assert.ok(result.warnings[0].length <= 300);
  assert.ok(warning.startsWith(result.warnings[0].slice(0, -1)));
  assert.ok(result.warnings[0].endsWith('…'));
  assert.throws(() => parseAssistantImportScanPage({ ...purchase, warnings: [null] }));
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
