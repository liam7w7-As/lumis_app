import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogUnits, catalogUnitKey, parseMeasurements, productMeasurements, validCatalogUnit } from '../../apps/recepcion/src/lib/catalogUnits';
import { calculatePpp, calculateProductPpp, type CatalogLot, type CatalogOperation, type CatalogSnapshot } from '../../apps/recepcion/src/lib/catalogTypes';
import { createCatalogSync, emptyCatalog, type CatalogStore, type StoredCatalog } from '../../apps/recepcion/src/lib/catalogSync';
import { buildProductionCosting, type ProductionCostDraft } from '../../apps/recepcion/src/lib/productionCost';

test('unidades propias, usadas e históricas conviven sin duplicados por mayúsculas', () => {
  const catalog: CatalogSnapshot = { ...emptyCatalog(), units: ['Docena', 'DOCENA', 'Kg', 'Saco'],
    products: [{ id: 'p', name: 'Harina', categoryId: 'c', subtitle: '', description: '', finishes: [], sizes: [], tones: [], artDone: false,
      photoVersion: '', unit: 'saco', measurements: [{ name: 'Peso', value: 25, unit: 'kg' }] }] };
  const result = catalogUnits(catalog);
  assert.equal(result.filter(unit => catalogUnitKey(unit) === 'kg').length, 1);
  assert.equal(result.filter(unit => catalogUnitKey(unit) === 'docena').length, 1);
  assert.ok(result.includes('Saco'));
  assert.equal(validCatalogUnit('m²'), true);
  assert.equal(validCatalogUnit('°C'), true);
  assert.equal(validCatalogUnit('x'.repeat(21)), false);
  assert.equal(validCatalogUnit('Caja\nOtra'), false);
  assert.equal(validCatalogUnit('Caja\u0085'), false);
});

test('las medidas conservan datos anteriores y admiten otros rubros, cero y temperaturas negativas', () => {
  const measurements = productMeasurements({ sizes: [{ diameterCm: 20, powerW: 24, measureMm: null }],
    measurements: [{ name: 'Peso', value: 2.5, unit: 'Kg' }] });
  assert.deepEqual(measurements, [{ name: 'Peso', value: 2.5, unit: 'Kg' }, { name: 'Diámetro', value: 20, unit: 'cm' }, { name: 'Potencia', value: 24, unit: 'W' }]);
  assert.deepEqual(parseMeasurements([{ key: 'a', name: '', value: '-5,5', unit: '°C' }, { key: 'b', name: 'Cero', value: '0', unit: 'mm' },
    { key: 'empty', name: '', value: '', unit: 'cm' }]), [{ name: 'Medida', value: -5.5, unit: '°C' }, { name: 'Cero', value: 0, unit: 'mm' }]);
  assert.equal(parseMeasurements([{ key: 'a', name: 'Peso', value: '1.2345', unit: 'Kg' }]), null);
});

test('PPP conserva las unidades de los lotes y no mezcla kilos con cajas', () => {
  const lot: CatalogLot = { id: 'lot', productId: 'p', supplierId: 's', receivedOn: '2026-12-04', quantity: 10, unitCost: 2.5, unit: 'Kg' };
  assert.equal(calculatePpp([lot, { ...lot, id: 'lot2', quantity: 5, unitCost: 4, unit: 'kg' }]), 3);
  assert.equal(calculatePpp([lot, { ...lot, id: 'lot2', quantity: 1, unitCost: 20, unit: 'Caja' }]), null);
});

test('cambiar la unidad del producto no reinterpreta el costo histórico ni mezcla otros productos', () => {
  const lot: CatalogLot = { id: 'lot', productId: 'p', supplierId: 's', receivedOn: '2026-12-01', quantity: 10, unitCost: 8, unit: 'Unidad' };
  assert.equal(calculateProductPpp({ id: 'p', unit: 'Kg' }, [lot]), null);
  assert.equal(calculateProductPpp({ id: 'p', unit: 'unidad' }, [lot]), 8);
  assert.equal(calculateProductPpp({ id: 'p' }, [lot, { ...lot, id: 'foreign', productId: 'other', unitCost: 999 }]), 8);
  assert.equal(calculateProductPpp({ id: 'p', unit: 'Kg' }, [{ ...lot, unit: 'kg', unitCost: 0 }]), 0);
  assert.equal(calculateProductPpp({ id: 'p', unit: 'Kg' }, []), null);
});

test('restaura unidades y cálculos offline y confirma reintentos sin duplicar el presupuesto', async () => {
  const records = new Map<string, StoredCatalog>();
  const state = (scope: string) => records.get(scope) ?? { remote: emptyCatalog(), operations: [], lastSyncAt: null };
  const store: CatalogStore = {
    async load(scope) { return state(scope); },
    async enqueue(scope, operation) { records.set(scope, { ...state(scope), operations: [...state(scope).operations, operation] }); },
    async commit(scope, remote, lastSyncAt, acknowledged) {
      records.set(scope, { remote, lastSyncAt, operations: state(scope).operations.filter(op => !acknowledged.some(ack => ack.id === op.id)) });
    },
    async getPhoto() { throw new Error('Un cálculo no carga fotos.'); },
    async putPhoto() { throw new Error('Un cálculo no modifica fotos.'); },
  };
  const costing: ProductionCostDraft = { id: 'b8ec73f1-64fe-4ad2-8320-e235ca8d657f', name: 'Mermelada', quantityProduced: 2, unit: 'Frasco',
    materials: [{ id: '18d6954a-2e37-4969-bda9-c97423f3dd89', name: 'Fruta', productId: null, quantity: 1.5, unitCost: 10, unit: 'Kg' }],
    labor: [{ id: 'a1a2f3e4-2e37-4969-bda9-c97423f3dd89', name: 'Preparación', amount: 5 }], expenses: [] };
  const unit: CatalogOperation = { id: 'new-unit', kind: 'save-unit', name: 'Frasco' };
  const cost: CatalogOperation = { id: 'cost-operation', kind: 'save-costing', costing };
  let remote = emptyCatalog();
  const accepted = new Set<string>();
  let dropAcknowledgment = true;
  const scope = JSON.stringify(['https://lumis.example', 1, 10, 'admin']);
  const options = { scope, store, fetchCatalog: async () => remote,
    fetchPhoto: async () => { throw new Error('No debe pedir una foto.'); },
    async apply(operation: CatalogOperation) {
      if (!accepted.has(operation.id)) {
        accepted.add(operation.id);
        if (operation.kind === 'save-unit') remote = { ...remote, units: [operation.name] };
        if (operation.kind === 'save-costing') remote = { ...remote, costings: [buildProductionCosting(operation.costing)] };
      }
      if (operation.kind === 'save-costing' && dropAcknowledgment) { dropAcknowledgment = false; throw new Error('Conexión interrumpida después de guardar.'); }
    } };
  const offline = createCatalogSync(options);
  await offline.enqueue(unit); await offline.enqueue(cost);
  assert.equal(offline.snapshot().catalog.costings?.[0].totals.unitCost, 10);
  assert.deepEqual(offline.snapshot().catalog.units, ['Frasco']);
  offline.stop();
  const isolated = createCatalogSync({ ...options, scope: JSON.stringify(['https://lumis.example', 2, 10, 'admin']) });
  await isolated.initialize(); assert.deepEqual(isolated.snapshot().catalog, emptyCatalog()); isolated.stop();
  const restored = createCatalogSync(options); await restored.initialize();
  assert.equal(restored.snapshot().pendingCount, 2);
  restored.setOnline(true); await restored.refresh();
  if (restored.snapshot().pendingCount) await restored.refresh();
  assert.equal(restored.snapshot().pendingCount, 0);
  assert.equal(restored.snapshot().catalog.costings?.length, 1);
  assert.equal(accepted.size, 2);
  assert.deepEqual(state(scope).operations, []);
  restored.stop();
});
