/** Portable money calculations shared by the API and mobile catalog review. No native or Node APIs. */
export interface CatalogPricingRule {
  mode: 'markup' | 'margin';
  percent: number;
  rounding: 'cent' | 'unit';
}
export interface CatalogPriceMetrics { profit: number | null; markupPercent: number | null; marginPercent: number | null }
export const MAX_CATALOG_PRICE = 9999999999.99;
const MAX_CENTS = 999999999999n;

export function validatePricingRule(value: unknown): CatalogPricingRule {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError('Revisa la regla del precio.');
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !['mode', 'percent', 'rounding'].includes(key))
    || input.mode !== 'markup' && input.mode !== 'margin' || input.rounding !== 'cent' && input.rounding !== 'unit'
    || typeof input.percent !== 'number' || !Number.isFinite(input.percent) || input.percent < 0) {
    throw new RangeError('Revisa la regla del precio.');
  }
  if (input.mode === 'markup' && input.percent > 9999.99) throw new RangeError('El recargo admite hasta 9999.99 %.');
  if (input.mode === 'margin' && input.percent >= 100) throw new RangeError('El margen debe ser menor al 100 %.');
  return { mode: input.mode as CatalogPricingRule['mode'], percent: input.percent, rounding: input.rounding as CatalogPricingRule['rounding'] };
}

function cents(value: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_CATALOG_PRICE
    || Number(value.toFixed(2)) !== value) throw new RangeError('El precio debe estar entre 0 y 9999999999.99 y tener hasta 2 decimales.');
  return BigInt(value.toFixed(2).replace('.', ''));
}
function decimalFraction(value: number): [bigint, bigint] {
  const [coefficient, exponent = '0'] = value.toString().toLowerCase().split('e');
  const [whole, decimal = ''] = coefficient.split('.');
  const numerator = BigInt(whole + decimal), power = Number(exponent) - decimal.length;
  return power >= 0 ? [numerator * 10n ** BigInt(power), 1n] : [numerator, 10n ** BigInt(-power)];
}
const ceilDivide = (numerator: bigint, denominator: bigint) => (numerator + denominator - 1n) / denominator;

/** Round the exact rational price upward; never silently turn a missing cost into zero. */
export function calculateCatalogPrice(cost: number, input: CatalogPricingRule): number {
  const costCents = cents(cost), rule = validatePricingRule(input);
  const [percent, scale] = decimalFraction(rule.percent), hundred = 100n * scale;
  const numerator = rule.mode === 'markup' ? costCents * (hundred + percent) : costCents * hundred;
  const denominator = rule.mode === 'markup' ? hundred : hundred - percent;
  const step = rule.rounding === 'unit' ? 100n : 1n;
  const result = ceilDivide(numerator, denominator * step) * step;
  if (result > MAX_CENTS) throw new RangeError('El precio calculado supera el máximo permitido de 9999999999.99.');
  return Number(result) / 100;
}

function percentRatio(profit: bigint, denominator: bigint): number | null {
  if (denominator === 0n) return null;
  const absolute = profit < 0n ? -profit : profit;
  const rounded = (absolute * 10000n + denominator / 2n) / denominator;
  // A display percentage must not pretend to retain cents beyond Number's exact integer range.
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(profit < 0n ? -rounded : rounded) / 100;
}
export function catalogPriceMetrics(cost: number | null, sale: number | null): CatalogPriceMetrics {
  if (cost === null || sale === null) return { profit: null, markupPercent: null, marginPercent: null };
  const costCents = cents(cost), saleCents = cents(sale), profit = saleCents - costCents;
  return { profit: Number(profit) / 100, markupPercent: percentRatio(profit, costCents), marginPercent: percentRatio(profit, saleCents) };
}
