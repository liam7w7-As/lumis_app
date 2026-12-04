import assert from 'node:assert/strict';
import test from 'node:test';
import {
  catalogFilterSummary, filterCatalogProducts, filterDraft, parseCatalogFilters,
} from '../../apps/recepcion/src/lib/catalogFilters';
import type { CatalogProduct, CatalogSnapshot } from '../../apps/recepcion/src/lib/catalogTypes';

function product(id: string, name: string, values: Partial<CatalogProduct> = {}): CatalogProduct {
  return { id, name, categoryId: 'led', artDone: false, photoVersion: id, subtitle: '', description: '', finishes: [], sizes: [], tones: [], ...values };
}

const catalog: CatalogSnapshot = {
  categories: [{ id: 'led', name: 'Iluminación LED' }],
  suppliers: [
    { id: 'supplier-a', name: 'Norte', phone: '', contact: '', address: '', nit: '' },
    { id: 'supplier-b', name: 'Centro', phone: '', contact: '', address: '', nit: '' },
  ],
  products: [
    product('a', 'Aplique', { createdOn: '2026-12-01', salePrice: 50, artDone: true }),
    product('b', 'Plafón', { createdOn: '2026-12-04', salePrice: 0 }),
    product('c', 'Barra', { salePrice: 30 }),
  ],
  lots: [
    { id: 'first', productId: 'b', supplierId: 'supplier-a', receivedOn: '2026-12-04', quantity: 3, unitCost: 5 },
    { id: 'second', productId: 'b', supplierId: 'supplier-b', receivedOn: '2026-12-05', quantity: 5, unitCost: 10 },
  ],
};

test('el filtro combina búsqueda local, fechas y precios inclusivos, y proveedores históricos', () => {
  const filters = { supplierId: 'supplier-a', from: '2026-12-04', to: '2026-12-04', minPrice: 0, maxPrice: 0 };
  assert.deepEqual(filterCatalogProducts(catalog, 'plafon iluminacion', filters, true).map(item => item.id), ['b']);
  assert.deepEqual(filterCatalogProducts(catalog, '', { from: '2026-12-01' }, true).map(item => item.id), ['a', 'b']);
  assert.equal(catalogFilterSummary(filters, catalog, true).length, 3);
  const withoutPrices = catalogFilterSummary(filters, catalog, true, false);
  assert.ok(withoutPrices.includes('Filtro de precio aplicado'));
  assert.ok(withoutPrices.every(entry => !entry.includes('Bs.')));
});

test('el diseñador no filtra datos comerciales y ve los productos con arte pendiente primero', () => {
  const filters = { supplierId: 'supplier-a', minPrice: 50, from: '2026-12-01' };
  assert.deepEqual(filterCatalogProducts(catalog, '', filters, false).map(item => item.id), ['c', 'b', 'a']);
  assert.deepEqual(filterCatalogProducts(catalog, '', { art: 'done', categoryId: 'led' }, false).map(item => item.id), ['a']);
  assert.deepEqual(catalogFilterSummary(filters, catalog, false), []);
});

test('los filtros aceptan decimales locales y rechazan fechas inexistentes o rangos invertidos', () => {
  const initial = filterDraft({});
  const accepted = parseCatalogFilters({ ...initial, from: '29/2/2028', minPrice: ',50', maxPrice: '12.50' }, true);
  assert.ok('filters' in accepted);
  assert.equal(accepted.filters.from, '2028-02-29');
  assert.equal(accepted.filters.minPrice, 0.5);
  assert.equal(accepted.filters.maxPrice, 12.5);
  assert.ok('error' in parseCatalogFilters({ ...initial, from: '29/2/2027' }, true));
  assert.ok('error' in parseCatalogFilters({ ...initial, from: '04/12/2026', to: '03/12/2026' }, true));
  assert.ok('error' in parseCatalogFilters({ ...initial, minPrice: '12.60', maxPrice: '12.50' }, true));
  const designer = parseCatalogFilters({ ...initial, supplierId: 'supplier-a', from: 'incorrecta', art: 'done' }, false);
  assert.deepEqual(designer, { filters: { categoryId: undefined, art: 'done' } });
});
