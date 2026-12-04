import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseSpanishLocale, speechChunks, spokenNumber } from '../../apps/recepcion/src/lib/spanishVoice';

test('el dictado de precios en español conserva ceros, decimales y cantidades sin añadir monedas al input', () => {
  for (const [text, expected] of [
    ['0', '0'], ['23,50', '23.50'], ['1.234,50', '1234.50'], ['treinta y cinco con cincuenta', '35.50'],
    ['veintidós bolivianos', '22'], ['ciento veinte punto cero cinco', '120.05'],
    ['Bs. 30', '30'], ['cincuenta con veinte centavos', '50.20'],
    ['mil doscientos cincuenta', '1250'], ['siete seis cinco cero', '7650'],
    ['no entendí', null], ['precio según tamaño', null], ['', null], ['-30', null], ['veinte treinta', null], ['diez diez', null],
  ]) assert.equal(spokenNumber(text), expected, text);
});

test('se prioriza español de Bolivia y se elige otra variante española cuando no está disponible', () => {
  assert.equal(chooseSpanishLocale(['en-US', 'es-ES', 'es-BO']), 'es-BO');
  assert.equal(chooseSpanishLocale(['en-US', 'es_MX', 'es-ES']), 'es_MX');
  assert.equal(chooseSpanishLocale(['es-CL', 'en-US']), 'es-CL');
  assert.equal(chooseSpanishLocale([]), 'es-BO');
});

test('la lectura divide fichas largas sin perder contenido y respeta el límite nativo', () => {
  const text = Array(1000).fill('Ficha del producto con datos técnicos.').join(' ');
  const chunks = speechChunks(text, 1000);
  assert.ok(chunks.every(chunk => chunk.length <= 1000));
  assert.equal(chunks.join(' '), text);
  assert.deepEqual(speechChunks('  '), []);
  assert.deepEqual(speechChunks('x'.repeat(3001)).map(chunk => chunk.length), [3000, 1]);
});
