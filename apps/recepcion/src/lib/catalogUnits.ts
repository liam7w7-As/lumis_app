import type { CatalogProduct, CatalogSnapshot } from './catalogTypes';

export const DEFAULT_CATALOG_UNIT = 'Unidad';
export const DEFAULT_CATALOG_UNITS = ['Unidad', 'Pza', 'Caja', 'Paquete', 'Bolsa', 'Par', 'Rollo', 'Barra', 'Metro', 'm²', 'm³', 'Kg', 'g', 'Litro', 'ml', 'cm', 'mm', 'W'];
export const catalogUnitKey = (value: string) => value.trim().normalize('NFC').toLocaleLowerCase('es');
export const cleanCatalogUnit = (value: string) => value.trim().normalize('NFC');
export const validCatalogUnit = (value: string) => cleanCatalogUnit(value).length > 0
  && cleanCatalogUnit(value).length <= 20 && !/[\u0000-\u001f\u007f-\u009f]/.test(value);

export function catalogUnits(catalog: CatalogSnapshot): string[] {
  const values = [...DEFAULT_CATALOG_UNITS, ...(catalog.units ?? []),
    ...catalog.products.flatMap(product => [product.unit ?? DEFAULT_CATALOG_UNIT, ...(product.measurements ?? []).map(item => item.unit)]),
    ...catalog.lots.flatMap(lot => lot.unit ? [lot.unit] : []),
    ...(catalog.costings ?? []).flatMap(costing => [costing.unit, ...costing.materials.map(item => item.unit)]),
  ];
  const unique = new Map<string, string>();
  for (const value of values) if (validCatalogUnit(value) && !unique.has(catalogUnitKey(value))) unique.set(catalogUnitKey(value), cleanCatalogUnit(value));
  return [...unique.values()];
}

export interface MeasurementDraft { key: string; name: string; value: string; unit: string }

export function productMeasurements(product: Pick<CatalogProduct, 'sizes' | 'measurements'>) {
  return [...(product.measurements ?? []), ...product.sizes.flatMap(size => [
    ...(size.diameterCm === null ? [] : [{ name: 'Diámetro', value: size.diameterCm, unit: 'cm' }]),
    ...(size.powerW === null ? [] : [{ name: 'Potencia', value: size.powerW, unit: 'W' }]),
    ...(size.measureMm === null ? [] : [{ name: 'Medida', value: size.measureMm, unit: 'mm' }]),
  ])];
}

export function parseMeasurements(rows: readonly MeasurementDraft[]) {
  const result: NonNullable<CatalogProduct['measurements']> = [];
  for (const row of rows) {
    if (!row.name.trim() && !row.value.trim()) continue;
    const raw = row.value.trim();
    if (!/^-?(?:\d+|\d*[.,]\d{1,3})$/.test(raw) || !validCatalogUnit(row.unit) || row.name.trim().length > 80) return null;
    const value = Number(raw.replace(',', '.'));
    if (!Number.isFinite(value) || Math.abs(value) > 999999.999) return null;
    result.push({ name: row.name.trim() || 'Medida', value, unit: cleanCatalogUnit(row.unit) });
  }
  return result.length <= 30 ? result : null;
}
