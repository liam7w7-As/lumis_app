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
  assert.match(purchase.html, /Ø 28 cm · 36 W · 280 mm/);

  const withoutPrices = buildCatalogPdfHtml({ ...settings, options: { prices: 'none', withPhoto: true },
    photos: new Map([[product.id, '" onerror="alert(1)']]) });
  assert.match(withoutPrices.html, /1 foto no disponible/);
  assert.doesNotMatch(withoutPrices.html, /Bs\.|onerror=|<img|Compra \(PPP\)/);
  assert.equal(withoutPrices.missingPhotos, 1);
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
