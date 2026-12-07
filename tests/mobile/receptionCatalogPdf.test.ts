import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCatalogPdfHtml } from '../../apps/recepcion/src/lib/catalogPdfHtml';
import type { CatalogProduct, CatalogSnapshot } from '../../apps/recepcion/src/lib/catalogTypes';

const product: CatalogProduct = {
  id: 'product-1', categoryId: 'lighting', name: 'Plafón < & >', subtitle: '', description: '',
  finishes: [{ name: 'Dorado', color: '#c7a14f' }], sizes: [{ diameterCm: 28, measureMm: 280, powerW: 36 }],
  tones: ['Cálida'], artDone: false, photoVersion: 'version-1', salePrice: 185,
};
const catalog: CatalogSnapshot = {
  products: [product], categories: [{ id: 'lighting', name: 'Iluminación' }], suppliers: [],
  lots: [
    { id: 'lot-1', productId: product.id, supplierId: 'supp', receivedOn: '2026-12-01', quantity: 10, unitCost: 30 },
    { id: 'lot-2', productId: product.id, supplierId: 'supp', receivedOn: '2026-12-02', quantity: 5, unitCost: 36 },
  ],
};
const settings = {
  catalog, products: [product], photos: new Map<string, string>(),
  businessName: 'Empresa & socios', date: '2026-12-04', filterSummary: 'Categoría < Iluminación',
};

test('el PDF escapa datos del negocio y respeta las opciones de precios y fotos', () => {
  const purchase = buildCatalogPdfHtml({ ...settings, options: { prices: 'purchase', withPhoto: false } });
  assert.match(purchase.html, /Bs\. 32,00/);
  assert.doesNotMatch(purchase.html, /Bs\. 185,00|>Venta<|<img/);
  assert.match(purchase.html, /Empresa &amp; socios|Categoría &lt; Iluminación/);
  assert.match(purchase.html, /Plafón &lt; &amp; &gt;/);
  const text = purchase.html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  assert.match(text, /Unidad: Unidad/);
  assert.match(text, /Medidas: Diámetro: 28 cm \/ Potencia: 36 W \/ Medida: 280 mm/);

  const withoutPrices = buildCatalogPdfHtml({ ...settings, options: { prices: 'none', withPhoto: true },
    photos: new Map([[product.id, '" onerror="alert(1)']]) });
  assert.match(withoutPrices.html, /1 foto no disponible/);
  assert.doesNotMatch(withoutPrices.html, /Bs\.|onerror=|<img|Compra \(PPP\)/);
  assert.equal(withoutPrices.missingPhotos, 1);
});

for (const withPhoto of [false, true]) test(`el PDF ${withPhoto ? 'con foto' : 'en tabla'} no etiqueta por Kg un PPP recibido por Unidad`, () => {
  const changedUnit = { ...product, unit: 'Kg' };
  const result = buildCatalogPdfHtml({ ...settings, products: [changedUnit], options: { prices: 'purchase', withPhoto } });
  assert.ok(result.html.includes('Compra (PPP)'));
  assert.doesNotMatch(result.html, /Bs\. 32,00/);
  assert.match(result.html, /Unidad: Kg/);
});

for (const withPhoto of [false, true]) test(`el PDF ${withPhoto ? 'con foto' : 'en tabla'} muestra unidad y medidas genéricas escapadas junto a las anteriores`, () => {
  const detailed = { ...product, unit: 'Caja <b>&"', measurements: [
    { name: 'Ancho <i>', value: 1.125, unit: 'm²' }, { name: 'Peso', value: 0, unit: 'Kg' },
    { name: 'Espesor', value: 2.5, unit: '<mm&"' },
  ] };
  const { html } = buildCatalogPdfHtml({ ...settings, products: [detailed], options: { prices: 'none', withPhoto } });
  const text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  assert.match(text, /Unidad: Caja &lt;b&gt;&amp;&quot;/);
  assert.match(text, /Ancho &lt;i&gt;: 1,125 m²/);
  assert.match(text, /Peso: 0 Kg/);
  assert.match(text, /Espesor: 2,5 &lt;mm&amp;&quot;/);
  assert.match(text, /Diámetro: 28 cm \/ Potencia: 36 W \/ Medida: 280 mm/);
  assert.doesNotMatch(html, /Caja <b>|Ancho <i>|<mm|Bs\.|Tamaños/);
});

for (const withPhoto of [false, true]) test(`el PDF ${withPhoto ? 'con foto' : 'en tabla'} conserva todas las medidas al paginar productos extensos`, () => {
  const detailed = { ...product, unit: 'Rollo', measurements: Array.from({ length: 30 }, (_, index) => ({
    name: `Medida-${index + 1} ${'M'.repeat(65)}`, value: index + 0.125, unit: 'm²',
  })) };
  const result = buildCatalogPdfHtml({ ...settings, products: [detailed], options: { prices: 'none', withPhoto } });
  const text = result.html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  for (let index = 0; index < 30; index++) {
    assert.ok(text.includes(`Medida-${index + 1} `));
    assert.ok(text.includes(`${index},125`));
  }
  assert.equal((text.match(/m²/g) ?? []).length, 30);
  assert.match(text, /Unidad: Rollo/);
  assert.match(text, /Diámetro: 28 cm/);
  assert.match(text, /Potencia: 36 W/);
  assert.match(text, /Medida: 280 mm/);
  assert.ok(result.html.includes('Continuación'));
  assert.ok(result.pageCount > 1);
  assert.equal((result.html.match(/<section class="sheet">/g) ?? []).length, result.pageCount);
  assert.match(result.html, /@page\{size:A4;margin:0\}/);
  for (let page = 1; page <= result.pageCount; page++) assert.ok(result.html.includes(`Página ${page} de ${result.pageCount}</footer>`));
});

test('el PDF numera todas las páginas de un catálogo largo y cuenta solo los productos exportados', () => {
  const products = Array.from({ length: 50 }, (_, index) => ({ ...product, id: `product-${index + 2}`, name: `Plafón modelo ${index + 1}` }));
  const result = buildCatalogPdfHtml({ ...settings, products, options: { prices: 'sale', withPhoto: false } });
  assert.ok(result.pageCount > 1);
  assert.match(result.html, /50 productos/);
  assert.match(result.html, /Plafón modelo 50/);
  for (let page = 1; page <= result.pageCount; page++) {
    assert.ok(result.html.includes(`Página ${page} de ${result.pageCount}</footer>`));
  }
  assert.match(result.html, /Venta/);
  assert.doesNotMatch(result.html, /Compra \(PPP\)/);
});
