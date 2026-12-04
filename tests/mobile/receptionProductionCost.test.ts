import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProductionCosting, calculateProductionCost, calculateProductionMaterialTotal, parseProductionDecimal,
  validateProductionCostDraft, type ProductionCostDraft,
} from '../../apps/recepcion/src/lib/productionCost';

const id = (value: number) => `12345678-1234-4234-8234-${String(value).padStart(12, '0')}`;
const fixture = (): ProductionCostDraft => ({
  id: id(1), name: 'Producción de lámparas', quantityProduced: 3, unit: 'Unidad',
  materials: [
    { id: id(2), name: 'Cable', productId: id(10), unit: 'Metro', quantity: 0.125, unitCost: 10.04 },
    { id: id(3), name: 'Soporte', productId: null, unit: 'Unidad', quantity: 1.5, unitCost: 2.01 },
  ],
  labor: [{ id: id(4), name: 'Armado', amount: 2.5 }],
  expenses: [{ id: id(5), name: 'Energía', amount: 1 }],
});

test('producción redondea cada material al centavo y divide el total entre la cantidad producida', () => {
  const values = fixture();
  assert.equal(calculateProductionMaterialTotal(0.125, 10.04), 1.26);
  assert.equal(calculateProductionMaterialTotal(1.5, 2.01), 3.02);
  assert.equal(calculateProductionMaterialTotal(0.1, 0.3), 0.03);
  assert.deepEqual(calculateProductionCost(values), { materials: 4.28, labor: 2.5, expenses: 1, total: 7.78, unitCost: 2.59 });
  assert.deepEqual(validateProductionCostDraft(values), []);
  assert.equal(calculateProductionCost({ ...values, quantityProduced: 2, materials: [], labor: [], expenses: [{ id: id(6), name: 'Prueba', amount: 0.01 }] }).unitCost, 0.01);
});

test('entrada decimal admite coma o punto sin interpretar separadores de miles ni notación científica', () => {
  assert.equal(parseProductionDecimal('0,125', 3), 0.125);
  assert.equal(parseProductionDecimal(' 12.50 ', 2), 12.5);
  assert.equal(parseProductionDecimal(',5', 3), 0.5);
  assert.equal(parseProductionDecimal('0', 2), 0);
  for (const value of ['', ' ', '1e3', '-1', 'Infinity', '1.000,50', '1 000', '1,2345', '0x10']) {
    assert.equal(parseProductionDecimal(value, 3), null, value);
  }
  assert.equal(parseProductionDecimal('0.001', 2), null);
});

test('no divide por cero ni convierte importes desbordados a números imprecisos', () => {
  const values = fixture();
  for (const quantityProduced of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 0.0001, 1e12]) {
    assert.throws(() => calculateProductionCost({ ...values, quantityProduced }));
    assert.ok(validateProductionCostDraft({ ...values, quantityProduced }).some(issue => issue.path === 'quantityProduced'));
  }
  assert.throws(() => calculateProductionCost({ ...values, quantityProduced: 0.001, materials: [], labor: [], expenses: [{ id: id(6), name: 'Máximo', amount: 9999999999.99 }] }), /supera el límite/);
  assert.throws(() => calculateProductionCost({ ...values, materials: [{ ...values.materials[0], quantity: 999999999.999, unitCost: 9999999999.99 }] }), /supera el límite/);
  assert.throws(() => calculateProductionCost({ ...values, materials: [], labor: [{ id: id(6), name: 'Máximo', amount: 9999999999.99 }], expenses: [{ id: id(7), name: 'Extra', amount: 0.01 }] }), /supera el límite/);
});

test('valida conceptos, unidades, duplicados y decimales sin excluir los costos cero', () => {
  const values = fixture();
  assert.ok(validateProductionCostDraft({ ...values, name: '' }).some(issue => issue.path === 'name'));
  assert.ok(validateProductionCostDraft({ ...values, materials: [], labor: [], expenses: [] }).some(issue => issue.path === 'lines'));
  assert.ok(validateProductionCostDraft({ ...values, labor: [{ ...values.labor[0], id: values.materials[0].id }] }).some(issue => issue.path === 'labor.0.id'));
  assert.ok(validateProductionCostDraft({ ...values, materials: [{ ...values.materials[0], unitCost: 1.005 }] }).some(issue => issue.path === 'materials.0.unitCost'));
  for (const unit of ['x'.repeat(21), 'Metro\n', '\u0000Kg']) {
    assert.ok(validateProductionCostDraft({ ...values, unit }).some(issue => issue.path === 'unit'));
  }
  const zero = { ...values, materials: [], labor: [], expenses: [{ id: id(6), name: 'Sin costo', amount: 0 }] };
  assert.deepEqual(validateProductionCostDraft(zero), []);
  assert.equal(calculateProductionCost(zero).total, 0);
});

test('construye una instantánea sin modificar los valores originales ni depender de lotes actuales', () => {
  const values = fixture();
  values.name = '  Producción de lámparas  ';
  const before = structuredClone(values);
  const saved = buildProductionCosting(values);
  assert.equal(saved.name, 'Producción de lámparas');
  assert.equal(saved.materials[0].unitCost, 10.04);
  assert.deepEqual(values, before);
  assert.notEqual(saved.materials, values.materials);
});
