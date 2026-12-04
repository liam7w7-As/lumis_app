import assert from 'node:assert/strict';
import test from 'node:test';
import { readReceptionSheet, receptionSheetSchema } from '../src/lib/recepcionVision';

const sheet = {
  name: 'Plafón LED de prueba', subtitle: null, description: null, category: 'Iluminación',
  finishes: [{ name: 'Negro', color: null }],
  sizes: [{ diameterCm: 28, powerW: 36, measureMm: null }], tones: ['Cálida'],
  unitCost: null, salePrice: 0, quantity: null, supplier: null,
};

test('Recepción usa el lector configurado en Lumis y conserva vacíos y cero sin inventar precios', async t => {
  const previous = { fetch: globalThis.fetch, key: process.env.OPENAI_API_KEY, model: process.env.OPENAI_SCAN_MODEL };
  process.env.OPENAI_API_KEY = 'test-only-key-not-real';
  process.env.OPENAI_SCAN_MODEL = 'gpt-4o-mini';
  t.after(() => {
    globalThis.fetch = previous.fetch;
    if (previous.key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous.key;
    if (previous.model === undefined) delete process.env.OPENAI_SCAN_MODEL; else process.env.OPENAI_SCAN_MODEL = previous.model;
  });
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const sent = JSON.parse(String(options?.body));
    assert.equal(sent.model, 'gpt-4o-mini');
    assert.equal(sent.store, false);
    assert.equal(sent.reasoning, undefined);
    assert.equal(sent.text.format.name, 'reception_product_sheet');
    assert.equal(sent.text.format.strict, true);
    assert.equal(sent.text.format.schema.additionalProperties, false);
    const schema = sent.text.format.schema;
    assert.ok(schema.required.includes('unit'));
    assert.ok(schema.required.includes('measurements'));
    assert.deepEqual(schema.properties.unit.type, ['string', 'null']);
    assert.deepEqual(schema.properties.measurements.items.required, ['name', 'value', 'unit']);
    assert.equal(schema.properties.measurements.items.additionalProperties, false);
    assert.equal(schema.properties.measurements.items.properties.value.type, 'number');
    assert.match(sent.input[0].content[1].image_url, /^data:image\/jpeg;base64,/);
    assert.match(sent.instructions, /no conviertas unidades/);
    assert.match(sent.instructions, /unidad comercial de venta o recepción explícita/);
    assert.match(sent.instructions, /No dupliques en measurements las características de sizes/);
    assert.match(sent.instructions, /cualquier rubro/);
    return new Response(JSON.stringify({ status: 'completed', output: [{ content: [{
      type: 'output_text', text: JSON.stringify({ ...sheet, subtitle: 'null', description: ' N/A ' }),
    }] }] }));
  };
  assert.deepEqual(await readReceptionSheet({ buffer: Buffer.from([255, 216, 255]), ext: 'jpeg' }), sheet);
});

test('la ficha acepta unidades comerciales, medidas genéricas firmadas y resultados antiguos en caché', async t => {
  assert.equal(receptionSheetSchema.safeParse(sheet).success, true, 'Las respuestas guardadas sin claves nuevas siguen siendo válidas.');
  const previous = { fetch: globalThis.fetch, key: process.env.OPENAI_API_KEY };
  process.env.OPENAI_API_KEY = 'test-only-key-not-real';
  t.after(() => {
    globalThis.fetch = previous.fetch;
    if (previous.key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous.key;
  });
  const extracted = { ...sheet, name: 'Refrigerante', category: 'Ferretería', unit: ' Litro ', sizes: [],
    measurements: [{ name: 'Temperatura mínima', value: -12.5, unit: '°C' }, { name: 'Volumen', value: 0, unit: 'L' }] };
  globalThis.fetch = async () => new Response(JSON.stringify({ status: 'completed', output: [{
    content: [{ type: 'output_text', text: JSON.stringify(extracted) }],
  }] }));
  assert.deepEqual(await readReceptionSheet({ buffer: Buffer.from([1]), ext: 'png' }), { ...extracted, unit: 'Litro' });
  const absent = receptionSheetSchema.parse({ ...sheet, unit: 'N/A', measurements: [] });
  assert.equal(absent.unit, null);
  assert.deepEqual(absent.measurements, []);
});

test('el esquema del escaneo aplica los límites y la precisión de medidas y unidades', () => {
  const measurement = { name: 'Peso', value: 999999.999, unit: 'kg' };
  assert.equal(receptionSheetSchema.safeParse({ ...sheet, unit: 'Caja', measurements: [measurement, { ...measurement, value: -999999.999 }] }).success, true);
  for (const invalid of [
    { unit: 'x'.repeat(21) }, { unit: 'kg\n' }, { unit: 'kg\u0000' },
    { measurements: null }, { measurements: Array(31).fill(measurement) },
    ...[{ value: 1000000 }, { value: -1000000 }, { value: 1.2345 }, { value: Infinity },
      { name: '' }, { name: 'x'.repeat(81) }, { unit: '' }, { unit: 'null' }, { unit: 'x'.repeat(21) }, { unit: 'k\ng' },
      { extra: 'private-output' }].map(changes => ({ measurements: [{ ...measurement, ...changes }] })),
  ]) assert.equal(receptionSheetSchema.safeParse({ ...sheet, ...invalid }).success, false, JSON.stringify(invalid));
});

test('fichas sin información, datos ambiguos o límites imposibles se rechazan sin devolver el texto del proveedor', async t => {
  const previous = { fetch: globalThis.fetch, key: process.env.OPENAI_API_KEY };
  process.env.OPENAI_API_KEY = 'test-only-key-not-real';
  t.after(() => {
    globalThis.fetch = previous.fetch;
    if (previous.key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous.key;
  });
  for (const value of [
    { ...sheet, name: null, category: null, finishes: [], sizes: [], tones: [] },
    { ...sheet, salePrice: 1.234 }, { ...sheet, quantity: -1 },
    { ...sheet, sizes: [{ diameterCm: 0, powerW: null, measureMm: null }] },
    { ...sheet, description: 'private-output-'.repeat(250) },
    { ...sheet, tones: Array(31).fill('Cálida') }, { ...sheet, extra: 'private-output' },
  ]) {
    globalThis.fetch = async () => new Response(JSON.stringify({ status: 'completed', output: [{
      content: [{ type: 'output_text', text: JSON.stringify(value) }],
    }] }));
    await assert.rejects(readReceptionSheet({ buffer: Buffer.from([1]), ext: 'png' }), error => {
      assert.equal((error as { code: string }).code, 'SCAN_UNREADABLE');
      assert.doesNotMatch((error as Error).message, /private-output/);
      return true;
    });
  }
  assert.equal(receptionSheetSchema.safeParse({ ...sheet, unitCost: 9999999999.99, quantity: 999999999.999 }).success, true);
});

test('la ausencia de clave desactiva la lectura sin hacer solicitudes externas', async t => {
  const previous = { fetch: globalThis.fetch, key: process.env.OPENAI_API_KEY };
  delete process.env.OPENAI_API_KEY;
  t.after(() => {
    globalThis.fetch = previous.fetch;
    if (previous.key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous.key;
  });
  globalThis.fetch = async () => { assert.fail('No debe llamar al proveedor sin configuración.'); };
  await assert.rejects(readReceptionSheet({ buffer: Buffer.from([1]), ext: 'png' }), error =>
    (error as { code: string }).code === 'SCANNER_UNAVAILABLE');
});
