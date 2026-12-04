import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolConnection } from 'mysql2/promise';
import {
  calculateRecepcionProductionCost, listRecepcionCostings, recepcionCostingSchema, saveRecepcionCosting,
  type RecepcionCostingDraft,
} from '../src/lib/recepcionProductionCost';
import { calculateProductionCost } from '../../recepcion/src/lib/productionCost';

const id = (value: number) => `12345678-1234-4234-8234-${String(value).padStart(12, '0')}`;
const fixture = (): RecepcionCostingDraft => ({
  id: id(1), name: 'Lámparas', quantityProduced: 3, unit: 'Unidad',
  materials: [{ id: id(2), name: 'Cable', productId: id(10), unit: 'Metro', quantity: 0.125, unitCost: 10.04 }],
  labor: [{ id: id(3), name: 'Armado', amount: 2.5 }],
  expenses: [{ id: id(4), name: 'Energía', amount: 1 }],
});

test('costeo rechaza totales de cliente y valida cada concepto antes de calcular', () => {
  const values = fixture();
  assert.equal(recepcionCostingSchema.safeParse(values).success, true);
  assert.equal(recepcionCostingSchema.safeParse({ ...values, totals: { total: 0 } }).success, false);
  assert.equal(recepcionCostingSchema.safeParse({ ...values, quantityProduced: 0 }).success, false);
  assert.equal(recepcionCostingSchema.safeParse({ ...values, materials: [], labor: [], expenses: [] }).success, false);
  assert.equal(recepcionCostingSchema.safeParse({ ...values, labor: [{ ...values.labor[0], id: values.materials[0].id }] }).success, false);
  for (const amount of [-1, 0.001, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(recepcionCostingSchema.safeParse({ ...values, expenses: [{ ...values.expenses[0], amount }] }).success, false);
  }
  for (const unit of ['x'.repeat(21), 'Metro\n', '\u0000Kg']) {
    assert.equal(recepcionCostingSchema.safeParse({ ...values, unit }).success, false);
    assert.equal(recepcionCostingSchema.safeParse({ ...values, materials: [{ ...values.materials[0], unit }] }).success, false);
  }
  assert.equal(recepcionCostingSchema.safeParse({ ...values, materials: Array.from({ length: 101 }, (_, index) => ({ ...values.materials[0], id: id(index + 100) })) }).success, false);
});

test('servidor redondea centavos con precisión y coincide con el cálculo sin conexión', () => {
  assert.deepEqual(calculateRecepcionProductionCost(fixture()), { materials: 1.26, labor: 2.5, expenses: 1, total: 4.76, unitCost: 1.59 });
  for (let index = 1; index <= 150; index++) {
    const values = fixture();
    values.quantityProduced = index / 8;
    values.materials[0].quantity = Number((index / 1000).toFixed(3));
    values.materials[0].unitCost = Number((index / 100).toFixed(2));
    const parsed = recepcionCostingSchema.parse(values);
    assert.deepEqual(calculateRecepcionProductionCost(parsed), calculateProductionCost(parsed));
  }
  const values = fixture();
  values.quantityProduced = 0.001;
  values.expenses[0].amount = 9999999999.99;
  assert.equal(recepcionCostingSchema.safeParse(values).success, false);
});

test('guarda por empresa, comprueba sus productos y recalcula sin modificar lotes', async () => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const connection = { async execute(sql: string, params: unknown[]) {
    calls.push({ sql, params });
    return [sql.includes('SELECT id FROM recepcion_products') ? [{ id: id(10) }] : { affectedRows: 1 }];
  } } as unknown as PoolConnection;
  const saved = await saveRecepcionCosting(connection, 42, fixture());
  assert.equal(saved.id, id(1));
  assert.equal(saved.totals.total, 4.76);
  assert.match(calls[0].sql, /WHERE business_id = \? AND id IN \(\?\)/);
  assert.deepEqual(calls[0].params, [42, id(10)]);
  assert.deepEqual(calls[1].params.slice(0, 2), [42, id(1)]);
  assert.deepEqual(JSON.parse(calls[1].params[2] as string), fixture());
  assert.ok(calls.every(call => !call.sql.includes('recepcion_lots')));
  const denied = { async execute() { return [[]]; } } as unknown as PoolConnection;
  await assert.rejects(saveRecepcionCosting(denied, 43, fixture()), /no está disponible en tu empresa/);
});

test('lista cálculos de su empresa con totales derivados de los conceptos guardados', async () => {
  const calls: unknown[][] = [];
  const connection = { async execute(sql: string, params: unknown[]) {
    calls.push([sql, params]);
    return [[{ valuesJson: JSON.stringify(fixture()) }, { valuesJson: fixture() }]];
  } } as unknown as PoolConnection;
  const saved = await listRecepcionCostings(connection, 42);
  assert.equal(saved.length, 2);
  assert.deepEqual(saved[0].totals, { materials: 1.26, labor: 2.5, expenses: 1, total: 4.76, unitCost: 1.59 });
  assert.deepEqual(saved[0], saved[1]);
  assert.match(calls[0][0] as string, /WHERE business_id = \?/);
  assert.deepEqual(calls[0][1], [42]);
});
