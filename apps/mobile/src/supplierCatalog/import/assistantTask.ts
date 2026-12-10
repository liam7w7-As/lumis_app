import type { CatalogPricingRule, SupplierCatalogItemInput } from '../../../../api/src/contracts/supplierCatalog';
import { calculateCatalogPrice } from '../../../../api/src/contracts/catalogPricing';
export function prepareAssistantCatalogPrices(items: readonly SupplierCatalogItemInput[], rule: CatalogPricingRule) {
  let calculated = 0, missingCost = 0, unpriced = 0;
  const priced = items.map(item => {
    if (item.supplierPrice == null) {
      missingCost++;
      if (item.salePrice == null) unpriced++;
      return item;
    }
    try {
      const salePrice = calculateCatalogPrice(item.supplierPrice, rule);
      calculated++;
      return { ...item, salePrice, pricingRule: rule };
    } catch (error) {
      throw new Error('Revisa el costo de «' + item.name + '». ' + (error instanceof Error ? error.message : 'No se pudo calcular su precio.'));
    }
  });
  return { items: priced, calculated, missingCost, unpriced };
}
