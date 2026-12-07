import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSupplierCatalogExportHtml } from '../../apps/mobile/src/supplierCatalog/export/html';
import { catalogExportFileName, exportableCatalogItems, publicCatalogProducts } from '../../apps/mobile/src/supplierCatalog/export/model';
import type { SupplierCatalogItem } from '../../apps/api/src/contracts/supplierCatalog';
import type { DocBusiness } from '../../apps/mobile/src/lib/quoteDocument';
import { contrastRatio } from '../../apps/mobile/src/lib/brandColors';

export const exportFixtureBusiness: DocBusiness = { nombre: 'Lumis Distribuciones', color_primario: '#5b3df5', moneda: 'Bs.',
  terminos_default: null, redes_sociales: '@lumisdistribuciones', website: 'www.lumis.example', direccion: 'Av. Comercio 123', ciudad: 'La Paz',
  nit: '1234567', email: 'ventas@lumis.example', telefono: '+591 70000000', mostrar_facebook: true, mostrar_instagram: true,
  mostrar_tiktok: false, mostrar_linkedin: false, mostrar_website: true, mostrar_direccion: true };
export const exportFixtureImages = { logo: null, firma: null, sello: null, facebook: null, instagram: null, tiktok: null, linkedin: null, web: null, map: null };
export const exportFixtureFonts = { regular: null, medium: null, semibold: null, bold: null, footer: null };
export function exportFixtureItems(count = 75): SupplierCatalogItem[] {
  return Array.from({ length: count }, (_, index) => ({ id: 'item-' + index, catalogId: 'public-catalog', sku: String(index + 1).padStart(6, '0'),
    name: ['Lámpara LED regulable de luz cálida para ambientes interiores', 'Kit de instalación de accesorios profesionales', 'Producto de nombre extenso para comprobar alineación y lectura'][index % 3],
    description: index % 6 === 0 ? 'Incluye accesorios y garantía.\nPresentación resistente para uso diario en diferentes ambientes.' : '',
    unit: index % 3 === 0 ? 'Caja' : 'Unidad', brand: index % 4 === 0 ? 'Lumis' : '', origin: index % 5 === 0 ? 'Bolivia' : '', supplierPrice: 91234567.89,
    salePrice: index === 0 ? 0 : index % 17 === 0 ? null : (index + 1) * 12.5 }));
}
export function exportFixtureHtml(count = 75, overrides: any = {}) {
  return buildSupplierCatalogExportHtml({ title: 'Catálogo de productos', business: exportFixtureBusiness,
    products: publicCatalogProducts(exportFixtureItems(count), 'public-catalog', { includeUnpriced: true }), currency: 'Bs.', date: new Date(2026, 11, 8, 12), revision: 4,
    images: exportFixtureImages, fonts: exportFixtureFonts, ...overrides });
}

test('proyección pública excluye costo, reglas, margen, proveedor/fuente, IDs y artículos ajenos/inactivos', () => {
  const own = { ...exportFixtureItems(1)[0], supplierPrice: 91234567.89, margin: 'PRIVATE_MARGIN_SENTINEL', pricingRule: { memo: 'PRIVATE_RULE_SENTINEL' }, supplier: 'PRIVATE_SUPPLIER_SENTINEL', source: 'PRIVATE_SOURCE_SENTINEL' };
  const inactive = { ...own, id: 'inactive', name: 'INACTIVE_SENTINEL', active: false };
  const foreign = { ...own, id: 'foreign', catalogId: 'other-catalog', name: 'FOREIGN_SENTINEL' };
  const products = publicCatalogProducts([own, inactive, foreign] as SupplierCatalogItem[], 'public-catalog');
  assert.equal(products.length, 1);
  assert.deepEqual(Object.keys(products[0]).sort(), ['brand', 'code', 'description', 'name', 'origin', 'salePrice', 'unit']);
  const html = exportFixtureHtml(1, { products });
  for (const sentinel of ['91234567.89', '91.234.567,89', 'PRIVATE_MARGIN_SENTINEL', 'PRIVATE_RULE_SENTINEL', 'PRIVATE_SUPPLIER_SENTINEL', 'PRIVATE_SOURCE_SENTINEL', 'INACTIVE_SENTINEL', 'FOREIGN_SENTINEL', 'public-catalog', 'supplierPrice', 'pricingRule']) {
    assert.equal(html.includes(sentinel), false, sentinel);
    assert.equal(JSON.stringify(products).includes(sentinel), false, sentinel);
  }
  assert.equal(exportableCatalogItems([own, inactive, foreign], 'public-catalog').length, 1);
});

test('precio cero se exporta; precio vacío solo aparece por elección expresa como Consultar precio', () => {
  const items = exportFixtureItems(2); items[1].salePrice = null;
  assert.equal(publicCatalogProducts(items, 'public-catalog').length, 1);
  assert.equal(publicCatalogProducts(items, 'public-catalog')[0].salePrice, 0);
  const products = publicCatalogProducts(items, 'public-catalog', { includeUnpriced: true });
  const html = exportFixtureHtml(2, { products });
  assert.ok(html.includes('Bs. 0,00') || html.includes('Bs. 0.00'));
  assert.ok(html.includes('Consultar precio'));
  assert.equal(html.includes('null'), false); assert.equal(html.includes('undefined'), false);
  assert.throws(() => publicCatalogProducts(items, 'public-catalog', { selectedIds: new Set(['missing']) }), /Selecciona/);
  assert.equal(publicCatalogProducts(items, 'public-catalog', { selectedIds: new Set([items[1].id]), includeUnpriced: true }).length, 1);
});

test('HTML escapa contenido, no permite recursos externos y oculta columnas opcionales sin valores', () => {
  const products = publicCatalogProducts(exportFixtureItems(1), 'public-catalog');
  products[0].brand = ''; products[0].origin = ''; products[0].name = '<script>alert("x")</script>'; products[0].description = 'A & B\n"comillas"';
  const html = exportFixtureHtml(1, { title: 'Productos <especiales>', products, images: { ...exportFixtureImages, logo: 'https://foreign.example/logo.png', sello: 'SECRET_SEAL_SENTINEL' } });
  assert.equal(html.includes('<script>alert'), false); assert.ok(html.includes('&lt;script&gt;')); assert.ok(html.includes('A &amp; B'));
  assert.equal(html.includes('https://foreign.example'), false); assert.equal(html.includes('SECRET_SEAL_SENTINEL'), false);
  assert.equal(html.includes('<th>Marca</th>'), false); assert.equal(html.includes('<th>Procedencia</th>'), false);
  assert.ok(html.includes("default-src 'none'")); assert.ok(html.includes('img-src data:'));
  assert.ok(html.includes('Lumis Distribuciones')); assert.ok(html.includes('Revisión 4')); assert.ok(html.includes('08/12/2026'));
});

test('A4, encabezados repetidos, pie alineado, texto largo y colores claros mantienen contraste', () => {
  const html = exportFixtureHtml(75, { business: { ...exportFixtureBusiness, color_primario: '#ffff00' } });
  assert.ok(html.includes('@page{size:A4 portrait')); assert.ok(html.includes('display:table-header-group'));
  assert.ok(html.includes('display:table-footer-group')); assert.ok(html.includes('page-break-inside:avoid'));
  assert.ok(html.includes('overflow-wrap:anywhere')); assert.ok(html.includes('vertical-align:middle'));
  assert.ok(html.includes('background:#ffff00;color:#111111'));
  assert.ok(contrastRatio('#ffff00', '#111111') >= 4.5);
  assert.equal((html.match(/<tr class="(?:odd|even)/g) ?? []).length, 75);
  const hidden = exportFixtureHtml(1, { business: { ...exportFixtureBusiness, mostrar_facebook: false, mostrar_instagram: false, mostrar_tiktok: false, mostrar_linkedin: false, mostrar_website: false, mostrar_direccion: false } });
  assert.equal(hidden.includes('@lumisdistribuciones'), false); assert.equal(hidden.includes('www.lumis.example'), false); assert.equal(hidden.includes('Av. Comercio'), false);
});

test('límite de 2000, selección vacía, título y nombres de archivo seguros se validan antes de imprimir', () => {
  assert.equal(publicCatalogProducts(exportFixtureItems(2000), 'public-catalog', { includeUnpriced: true }).length, 2000);
  assert.throws(() => publicCatalogProducts(exportFixtureItems(2001), 'public-catalog', { includeUnpriced: true }), /2000/);
  assert.throws(() => exportFixtureHtml(0), /Selecciona/);
  assert.throws(() => exportFixtureHtml(1, { title: '' }), /título/);
  assert.equal(catalogExportFileName('José & Café / ..\\x', new Date(2026, 11, 8, 12)), 'Catalogo-Jose-Cafe-x-2026-12-08.pdf');
  assert.ok(catalogExportFileName('A'.repeat(1000), new Date(2026, 11, 8)).length < 160);
});
