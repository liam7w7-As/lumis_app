import type { CatalogProduct } from './catalogTypes';
import { DEFAULT_CATALOG_UNIT, productMeasurements } from './catalogUnits';

export function catalogFileStem(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').slice(0, 80).replace(/^-+|-+$/g, '') || 'producto';
}

export function buildCatalogTechnicalSheet(product: CatalogProduct, category?: string): string {
  const lines = ['Ficha técnica', product.name];
  if (product.subtitle) lines.push(product.subtitle);
  if (category) lines.push(`Categoría: ${category}`);
  lines.push(`Unidad: ${product.unit?.trim() || DEFAULT_CATALOG_UNIT}`);
  if (product.description) lines.push('', product.description);
  if (product.finishes.length) {
    lines.push('', 'Acabados', ...product.finishes.map(finish => `• ${finish.name} (${finish.color})`));
  }
  const measurements = productMeasurements(product);
  if (measurements.length) lines.push('', 'Medidas', ...measurements.map(item => `• ${item.name}: ${item.value} ${item.unit}`));
  if (product.tones.length) lines.push('', `Tonos de luz: ${product.tones.join(', ')}`);
  return lines.join('\n') + '\n';
}
