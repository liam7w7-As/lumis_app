import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateCatalogPrice, catalogPriceMetrics, MAX_CATALOG_PRICE, validatePricingRule, type CatalogPricingRule } from '../src/contracts/catalogPricing';

const markup = (percent = 0, rounding: 'cent' | 'unit' = 'cent'): CatalogPricingRule => ({ mode: 'markup', percent, rounding });
const margin = (percent = 0, rounding: 'cent' | 'unit' = 'cent'): CatalogPricingRule => ({ mode: 'margin', percent, rounding });

test('recargo y margen usan fórmulas distintas y redondean siempre hacia arriba', () => {
  assert.equal(calculateCatalogPrice(80, markup(25)), 100);
  assert.equal(calculateCatalogPrice(80, margin(25)), 106.67);
  assert.equal(calculateCatalogPrice(80, margin(25, 'unit')), 107);
  assert.equal(calculateCatalogPrice(2.35, markup(10)), 2.59);
  assert.equal(calculateCatalogPrice(1, markup(9999.99)), 101);
  assert.equal(calculateCatalogPrice(1, margin(99.99)), 10000);
  assert.equal(calculateCatalogPrice(0.01, markup(1)), 0.02);
  assert.equal(calculateCatalogPrice(0.01, margin(1)), 0.02);
  assert.equal(calculateCatalogPrice(0.01, margin(1, 'unit')), 1);
});

test('la aritmética decimal exacta no agrega centavos por errores binarios y preserva cero', () => {
  for (const cost of [0, 0.29, 0.3, 0.07, 1.01, 5000000.25, MAX_CATALOG_PRICE]) {
    assert.equal(calculateCatalogPrice(cost, markup(0)), cost);
    assert.equal(calculateCatalogPrice(cost, margin(0)), cost);
  }
  assert.equal(calculateCatalogPrice(0, margin(99.99999999999999, 'unit')), 0);
  assert.equal(calculateCatalogPrice(0, markup(9999.99, 'unit')), 0);
  assert.equal(calculateCatalogPrice(33.33, markup(0.01)), 33.34);
  assert.equal(calculateCatalogPrice(33.33, margin(0.01)), 33.34);
  assert.equal(calculateCatalogPrice(1, markup(0.000001)), 1.01);
  assert.equal(calculateCatalogPrice(1, markup(Number.MIN_VALUE)), 1.01);
  assert.equal(calculateCatalogPrice(12.34, markup(10.123456789)), 13.59);
});

test('reglas inválidas y desbordes se rechazan sin convertir null o importes vacíos en cero', () => {
  for (const rule of [null, {}, markup(-1), markup(10000), margin(100), margin(Infinity), margin(NaN),
    { ...markup(), extra: 'unknown' }, { ...markup(), rounding: 'nearest' }, { ...markup(), mode: { toString: () => 'markup' } },
  ]) assert.throws(() => validatePricingRule(rule), RangeError);
  for (const cost of [null, undefined, NaN, Infinity, -1, 1.234, 0.1 + 0.2, MAX_CATALOG_PRICE + 0.01]) {
    assert.throws(() => calculateCatalogPrice(cost as number, markup()), RangeError);
  }
  assert.throws(() => calculateCatalogPrice(MAX_CATALOG_PRICE, markup(0, 'unit')), /máximo/);
  assert.throws(() => calculateCatalogPrice(MAX_CATALOG_PRICE, markup(0.0000001)), /máximo/);
  assert.throws(() => calculateCatalogPrice(1, margin(99.99999999999999)), /máximo/);
  assert.deepEqual(validatePricingRule(margin(99.99999)), margin(99.99999));
});

test('las métricas separan ganancia, recargo y margen y mantienen vacíos cuando no se pueden calcular', () => {
  assert.deepEqual(catalogPriceMetrics(100, 125), { profit: 25, markupPercent: 25, marginPercent: 20 });
  assert.deepEqual(catalogPriceMetrics(0.3, 0.35), { profit: 0.05, markupPercent: 16.67, marginPercent: 14.29 });
  assert.deepEqual(catalogPriceMetrics(0.3, 0.25), { profit: -0.05, markupPercent: -16.67, marginPercent: -20 });
  assert.deepEqual(catalogPriceMetrics(0, 10), { profit: 10, markupPercent: null, marginPercent: 100 });
  assert.deepEqual(catalogPriceMetrics(0, 0), { profit: 0, markupPercent: null, marginPercent: null });
  assert.deepEqual(catalogPriceMetrics(10, 0), { profit: -10, markupPercent: -100, marginPercent: null });
  assert.deepEqual(catalogPriceMetrics(null, 0), { profit: null, markupPercent: null, marginPercent: null });
  assert.deepEqual(catalogPriceMetrics(0, null), { profit: null, markupPercent: null, marginPercent: null });
  assert.equal(catalogPriceMetrics(0.01, MAX_CATALOG_PRICE).markupPercent, null);
});
