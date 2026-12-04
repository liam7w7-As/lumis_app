import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCatalogTechnicalSheet, catalogFileStem } from '../../apps/recepcion/src/lib/catalogTechnicalSheet';
import type { CatalogProduct } from '../../apps/recepcion/src/lib/catalogTypes';

test('la ficha de diseño exporta solo datos técnicos aunque el catálogo incluya precios', () => {
  const product: CatalogProduct = {
    id: 'plafon', name: 'Plafón LED', subtitle: 'Luz interior', description: 'Montaje al techo', categoryId: 'iluminacion',
    finishes: [{ name: 'Blanco', color: '#ffffff' }], tones: ['Neutra'],
    sizes: [{ diameterCm: 28, powerW: 36, measureMm: 280 }], artDone: false,
    salePrice: 149.99, photoVersion: 'foto',
  };
  const text = buildCatalogTechnicalSheet(product, 'Iluminación');
  assert.match(text, /Plafón LED\nLuz interior\nCategoría: Iluminación/);
  assert.match(text, /Blanco \(#ffffff\)/);
  assert.match(text, /Ø 28 cm · 36 W · 280 mm/);
  assert.match(text, /Tonos de luz: Neutra/);
  assert.doesNotMatch(text, /149\.99|precio|proveedor/i);
  assert.equal(catalogFileStem('../Plafón #12/36 W'), 'plafon-12-36-w');
  assert.equal(catalogFileStem('💡'), 'producto');
});
