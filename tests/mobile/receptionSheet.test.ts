import assert from 'node:assert/strict';
import test from 'node:test';
import { isReceptionSheet, sheetFormValues, type ReceptionSheet } from '../../apps/recepcion/src/lib/catalogSheet';

const sheet: ReceptionSheet = {
  name: ' Plafón de prueba ', subtitle: null, description: 'null', category: ' iluminacion ',
  finishes: [{ name: 'Negro', color: null }, { name: 'Acabado especial', color: null }],
  sizes: [{ diameterCm: 28, powerW: 36, measureMm: null }], tones: ['Cálida', 'Cálida', 'null'],
  unitCost: null, salePrice: 0, quantity: null,
  supplier: { name: 'PRUEBA', phone: null, nit: null, address: null, contact: null },
};

test('los datos leídos quedan editables, ausencias vacías, cero explícito y sin duplicar categorías o proveedores', () => {
  const category = { id: 'cat', name: 'Iluminación' };
  const supplier = { id: 'sup', name: 'Prueba', phone: '70123456', nit: '', address: '', contact: '' };
  const values = sheetFormValues(sheet, [category], [supplier], () => 'new-id');
  assert.equal(values.name, 'Plafón de prueba');
  assert.equal(values.subtitle, '');
  assert.equal(values.description, '');
  assert.equal(values.unitCost, '');
  assert.equal(values.salePrice, '0');
  assert.equal(values.quantity, '');
  assert.equal(values.unit, '');
  assert.deepEqual(values.measurements, [
    { key: 'new-id', name: 'Diámetro', value: '28', unit: 'cm' },
    { key: 'new-id', name: 'Potencia', value: '36', unit: 'W' },
  ]);
  assert.deepEqual(values.category, { value: category, created: false });
  assert.deepEqual(values.supplier, { value: supplier, created: false });
  assert.deepEqual(values.finishes, [{ name: 'Negro', color: '#202025' }]);
  assert.deepEqual(values.unresolved, ['Acabado especial']);
  assert.deepEqual(values.tones, ['Cálida']);
  assert.deepEqual(values.sizes, [{ key: 'new-id', diameterCm: '28', powerW: '36', measureMm: '' }]);
  assert.equal(sheet.sizes[0].measureMm, null, 'La revisión no modifica el resultado original.');
});

test('un proveedor nuevo conserva datos presentes y deja vacíos los ausentes, sin guardarlo automáticamente', () => {
  const values = sheetFormValues({ ...sheet, supplier: { ...sheet.supplier!, phone: '70000000' } }, [], [], () => 'new-id');
  assert.deepEqual(values.supplier, { value: { id: 'new-id', name: 'PRUEBA', phone: '70000000', nit: '', address: '', contact: '' }, created: true });
  assert.equal(values.category?.created, true);
  const absent = sheetFormValues({ ...sheet, supplier: null, category: null, sizes: [], finishes: [] }, [], [], () => 'new-id');
  assert.equal(absent.supplier, null);
  assert.equal(absent.category, null);
  assert.deepEqual(absent.sizes, []);
  assert.deepEqual(absent.measurements, []);
  assert.equal(absent.unit, '');
});

test('las unidades y características genéricas se convierten en borradores editables sin conversiones ni duplicados históricos', () => {
  let id = 0;
  const input: ReceptionSheet = { ...sheet, unit: ' Caja ', measurements: [
    { name: 'Temperatura mínima', value: -12.5, unit: '°C' },
    { name: 'Diámetro', value: 28, unit: 'cm' },
    { name: 'Peso', value: 0, unit: 'kg' },
    { name: 'Longitud', value: 1.25, unit: 'm' },
  ] };
  const values = sheetFormValues(input, [], [], () => `row-${++id}`);
  assert.equal(values.unit, 'Caja');
  assert.deepEqual(values.measurements.map(({ name, value, unit }) => ({ name, value, unit })), [
    { name: 'Temperatura mínima', value: '-12.5', unit: '°C' },
    { name: 'Diámetro', value: '28', unit: 'cm' },
    { name: 'Peso', value: '0', unit: 'kg' },
    { name: 'Longitud', value: '1.25', unit: 'm' },
    { name: 'Potencia', value: '36', unit: 'W' },
  ]);
  assert.equal(new Set(values.measurements.map(item => item.key)).size, values.measurements.length);
  assert.equal(values.sizes[0].diameterCm, '28', 'Los tamaños anteriores siguen disponibles para otros consumidores.');
  assert.equal(input.measurements?.[0].value, -12.5, 'La ficha original conserva sus cifras.');
});

test('el cliente valida la respuesta antes de aplicarla al formulario', () => {
  assert.equal(isReceptionSheet(sheet), true);
  for (const value of [null, {}, { ...sheet, sizes: [null] }, { ...sheet, tones: null },
    { ...sheet, unitCost: 'null' }, { ...sheet, quantity: Infinity }, { ...sheet, supplier: {} },
    { ...sheet, finishes: [{ name: 'Negro', color: 'not-a-color' }] }]) assert.equal(isReceptionSheet(value), false);
  assert.equal(isReceptionSheet({ ...sheet, unit: null, measurements: [] }), true);
  assert.equal(isReceptionSheet({ ...sheet, unit: 'kg', measurements: [{ name: 'Temperatura', value: -2.75, unit: '°C' }] }), true);
  const measurement = { name: 'Peso', value: 1, unit: 'kg' };
  for (const invalid of [
    { unit: 5 }, { unit: 'x'.repeat(21) }, { unit: 'kg\n' }, { measurements: null },
    { measurements: [null] }, { measurements: Array(31).fill(measurement) },
    ...[{ value: -1000000 }, { value: 1000000 }, { value: 1.2345 }, { value: Infinity }, { value: '1' },
      { name: '' }, { name: 'x'.repeat(81) }, { unit: '' }, { unit: 'null' }, { unit: 'x'.repeat(21) }, { unit: 'k\ng' }]
      .map(changes => ({ measurements: [{ ...measurement, ...changes }] })),
  ]) assert.equal(isReceptionSheet({ ...sheet, ...invalid }), false, JSON.stringify(invalid));
});
