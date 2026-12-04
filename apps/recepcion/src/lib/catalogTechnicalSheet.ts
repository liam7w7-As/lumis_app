import type { CatalogProduct } from './catalogTypes';

export function catalogFileStem(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').slice(0, 80).replace(/^-+|-+$/g, '') || 'producto';
}

export function buildCatalogTechnicalSheet(product: CatalogProduct, category?: string): string {
  const lines = ['Ficha técnica', product.name];
  if (product.subtitle) lines.push(product.subtitle);
  if (category) lines.push(`Categoría: ${category}`);
  if (product.description) lines.push('', product.description);
  if (product.finishes.length) {
    lines.push('', 'Acabados', ...product.finishes.map(finish => `• ${finish.name} (${finish.color})`));
  }
  const sizes = product.sizes.map(size => [
    size.diameterCm === null ? '' : `Ø ${size.diameterCm} cm`,
    size.powerW === null ? '' : `${size.powerW} W`,
    size.measureMm === null ? '' : `${size.measureMm} mm`,
  ].filter(Boolean).join(' · ')).filter(Boolean);
  if (sizes.length) lines.push('', 'Tamaños y potencia', ...sizes.map(size => `• ${size}`));
  if (product.tones.length) lines.push('', `Tonos de luz: ${product.tones.join(', ')}`);
  return lines.join('\n') + '\n';
}
