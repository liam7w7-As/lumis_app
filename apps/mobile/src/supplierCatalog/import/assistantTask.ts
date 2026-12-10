import type { CatalogPricingRule, SupplierCatalogItemInput } from '../../../../api/src/contracts/supplierCatalog';
import { calculateCatalogPrice } from '../../../../api/src/contracts/catalogPricing';
import { pricingRuleFromInput } from '../pricing/model';

export const catalogInstructionExample = 'Importa esta lista, aplica un recargo del 25 % sobre el costo y genera el PDF con mi logo';

export function readCatalogInstruction(instruction: string): CatalogPricingRule {
  const text = instruction.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
  const match = /^(?:por favor[, ]+)?(?:importa|importar) (?:esta lista|este archivo|este pdf|este excel|el archivo)[, ]+(?:y )?aplica (?:un )?(recargo|margen)(?: (?:del?|de un))? (\d+(?:[.,]\d{1,2})?)\s*%(?: sobre el costo)?[, ]+(?:y )?(?:genera|exporta) (?:el |un )?pdf(?: con (?:mi|el) logo)?[.!]?$/.exec(text);
  if (!match) throw new Error('Indica un recargo sobre el costo o un margen de venta y pide generar el PDF.');
  if (match[1] === 'margen' && text.includes('sobre el costo')) throw new Error('Para aumentar el costo en un porcentaje, escribe «recargo sobre el costo».');
  return pricingRuleFromInput(match[1] === 'recargo' ? 'markup' : 'margin', match[2], 'cent');
}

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
