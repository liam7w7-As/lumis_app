import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupplierCatalogItem } from '../../apps/api/src/contracts/supplierCatalog';
import { buildCatalogPricing, pricingRuleFromInput } from '../../apps/mobile/src/supplierCatalog/pricing/model';
import { projectSupplierCatalog, emptySupplierCatalog } from '../../apps/mobile/src/supplierCatalog/model';

const item = (patch: Partial<SupplierCatalogItem> = {}): SupplierCatalogItem => ({ id: 'one', catalogId: 'list', sku: '001', name: 'Producto',
  description: '', unit: 'Unidad', brand: '', origin: '', supplierPrice: 100, salePrice: 100, ...patch });

test('recargo y margen usan bases distintas y redondean hacia arriba sin confundir precios vacíos con cero', () => {
  const rows = [item(), item({ id: 'zero', supplierPrice: 0, salePrice: null }), item({ id: 'missing', supplierPrice: null, salePrice: 77 })];
  const selected = new Set(rows.map(row => row.id));
  const markup = buildCatalogPricing(rows, selected, pricingRuleFromInput('markup', '25', 'cent'));
  const margin = buildCatalogPricing(rows, selected, pricingRuleFromInput('margin', '25,0', 'cent'));
  assert.equal(markup.preview.get('one')?.price, 125); assert.equal(margin.preview.get('one')?.price, 133.34);
  assert.equal(markup.preview.get('zero')?.price, 0); assert.equal(markup.skipped, 1);
  assert.equal(markup.changes.some(row => row.id === 'missing'), false); assert.equal(rows[2].salePrice, 77);
  assert.equal(markup.preview.get('one')?.margin, 20);
  assert.throws(() => pricingRuleFromInput('margin', '100', 'cent'), /100/);
  assert.throws(() => pricingRuleFromInput('markup', '', 'cent'), /porcentaje/);
  assert.throws(() => pricingRuleFromInput('markup', '-10', 'cent'), /porcentaje/);
});

test('precios masivos respetan selección, disponibilidad, reglas guardadas y límites del importe', () => {
  const rule = pricingRuleFromInput('markup', '20', 'unit');
  const rows = [item({ id: 'selected', supplierPrice: 8.5 }), item({ id: 'other' }), item({ id: 'inactive', active: false }),
    item({ id: 'same', salePrice: 120, pricingRule: rule }), item({ id: 'overflow', supplierPrice: 9999999999.99 })];
  const result = buildCatalogPricing(rows, new Set(['selected', 'inactive', 'same', 'overflow']), rule);
  assert.equal(result.preview.get('selected')?.price, 11);
  assert.deepEqual(result.changes.map(row => row.id), ['selected']);
  assert.deepEqual(result.changes[0].pricingRule, rule);
  assert.equal(result.preview.has('other'), false); assert.equal(result.preview.has('inactive'), false);
  assert.equal(result.errors, 1); assert.match(result.preview.get('overflow')?.error ?? '', /máximo/);
});

test('la proyección offline de actualizar lista conserva reglas, archiva ausentes y aumenta solo una revisión', () => {
  const original = { ...emptySupplierCatalog(), catalogs: [{ id: 'list', supplierId: 'supplier', name: 'Lista', currency: 'Bs.',
    source: 'csv' as const, sourceName: 'anterior.csv', version: 4, listRevision: 1, lastImportedAt: '2026-12-01T00:00:00Z', updatedAt: '' }],
    items: [item({ pricingRule: { mode: 'markup' as const, percent: 20, rounding: 'cent' as const } }), item({ id: 'absent' })] };
  const next = projectSupplierCatalog(original, [{ id: 'update', kind: 'update-list', catalogId: 'list', expectedVersion: 4,
    items: [item({ supplierPrice: 110 })], inactiveItemIds: ['absent'], source: { type: 'pdf', name: 'nueva.pdf' } }]);
  assert.equal(next.catalogs[0].version, 5); assert.equal(next.catalogs[0].listRevision, 2);
  assert.equal(next.catalogs[0].lastImportedAt, null); assert.equal(next.catalogs[0].source, 'pdf');
  assert.equal(next.items.find(row => row.id === 'absent')?.active, false);
  assert.equal(next.items[0].salePrice, 100); assert.equal(next.items[0].pricingRule?.percent, 20);
  assert.equal(original.items[1].active, undefined);
  const manual = projectSupplierCatalog(next, [{ id: 'manual', kind: 'save-items', catalogId: 'list', expectedVersion: 5, items: [item({ salePrice: 130 })] }]);
  assert.equal(manual.items[0].pricingRule, null); assert.equal(manual.catalogs[0].listRevision, 2);
  const rename = projectSupplierCatalog(manual, [{ id: 'rename', kind: 'save-catalog', expectedVersion: 6,
    catalog: { id: 'list', supplierId: 'supplier', name: 'Lista renombrada', currency: 'Bs.', source: 'pdf', sourceName: 'nueva.pdf' } }]);
  assert.equal(rename.catalogs[0].listRevision, 2);
});
