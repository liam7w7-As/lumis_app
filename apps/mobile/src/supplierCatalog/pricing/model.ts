import type { CatalogPricingRule, SupplierCatalogItem, SupplierCatalogItemInput } from '../../../../api/src/contracts/supplierCatalog';
import { calculateCatalogPrice, catalogPriceMetrics, validatePricingRule } from '../../../../api/src/contracts/catalogPricing';

export function pricingRuleFromInput(mode: CatalogPricingRule['mode'], text: string, rounding: CatalogPricingRule['rounding']): CatalogPricingRule {
  const value = text.trim();
  if (!value || !/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(value)) throw new Error('Escribe el porcentaje que quieres aplicar.');
  return validatePricingRule({ mode, percent: Number(value.replace(',', '.')), rounding });
}
export const samePricingRule = (left?: CatalogPricingRule | null, right?: CatalogPricingRule | null) =>
  left?.mode === right?.mode && left?.percent === right?.percent && left?.rounding === right?.rounding;

/** Explicit serialization avoids copying private or transport-only fields into unrelated records. */
export function catalogItemInput(item: SupplierCatalogItem): SupplierCatalogItemInput {
  return { id: item.id, catalogId: item.catalogId, name: item.name, sku: item.sku, description: item.description,
    unit: item.unit, brand: item.brand, origin: item.origin, supplierPrice: item.supplierPrice ?? null, salePrice: item.salePrice,
    ...(item.active !== undefined ? { active: item.active } : {}), ...(item.pricingRule !== undefined ? { pricingRule: item.pricingRule } : {}) };
}
export function buildCatalogPricing(items: readonly SupplierCatalogItem[], selected: ReadonlySet<string>, rule: CatalogPricingRule) {
  const changes: SupplierCatalogItemInput[] = [];
  const preview = new Map<string, { price: number | null; error: string | null; profit: number | null; margin: number | null }>();
  let skipped = 0;
  for (const item of items) {
    if (!selected.has(item.id) || item.active === false) continue;
    if (item.supplierPrice == null) { skipped++; preview.set(item.id, { price: null, error: null, profit: null, margin: null }); continue; }
    try {
      const price = calculateCatalogPrice(item.supplierPrice, rule), metrics = catalogPriceMetrics(item.supplierPrice, price);
      preview.set(item.id, { price, error: null, profit: metrics.profit, margin: metrics.marginPercent });
      if (price !== item.salePrice || !samePricingRule(rule, item.pricingRule)) changes.push({ ...catalogItemInput(item), salePrice: price, pricingRule: rule });
    } catch (problem) {
      preview.set(item.id, { price: null, error: problem instanceof Error ? problem.message : 'No se pudo calcular el precio.', profit: null, margin: null });
    }
  }
  return { changes, preview, skipped, errors: [...preview.values()].filter(row => row.error).length };
}
