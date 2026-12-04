import type { CatalogCategory, CatalogProductInput, CatalogSupplier } from './catalogTypes';
import { catalogUnitKey, productMeasurements, validCatalogUnit, type MeasurementDraft } from './catalogUnits';

export interface ReceptionSheet {
  name: string | null;
  subtitle: string | null;
  description: string | null;
  category: string | null;
  unit?: string | null;
  measurements?: NonNullable<CatalogProductInput['measurements']>;
  finishes: { name: string; color: string | null }[];
  sizes: CatalogProductInput['sizes'];
  tones: string[];
  unitCost: number | null;
  salePrice: number | null;
  quantity: number | null;
  supplier: { name: string | null; phone: string | null; nit: string | null; address: string | null; contact: string | null } | null;
}

export const sheetText = (value: string | null | undefined) => value && !/^(?:null|undefined|n\/?a|-)$/i.test(value.trim()) ? value.trim() : '';
const normalized = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const colors: Record<string, string> = {
  negro: '#202025', blanco: '#FFFFFF', plateado: '#B2B7BF', dorado: '#BD9138', 'oro rosa': '#BE7972',
  'madera clara': '#C79F75', 'madera gris': '#827A6D', 'madera cafe': '#775046',
};

export function isReceptionSheet(value: unknown): value is ReceptionSheet {
  if (!value || typeof value !== 'object') return false;
  const sheet = value as Record<string, unknown>;
  const stringOrNull = (text: unknown) => text === null || typeof text === 'string';
  const numberOrNull = (number: unknown) => number === null || (typeof number === 'number' && Number.isFinite(number) && number >= 0);
  const validUnit = (unit: unknown) => typeof unit === 'string' && validCatalogUnit(unit) && !!sheetText(unit);
  const validMeasurement = (item: unknown) => {
    if (!item || typeof item !== 'object') return false;
    const { name, value, unit } = item as Record<string, unknown>;
    return typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 80
      && typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 999999.999
      && Number(value.toFixed(3)) === value && validUnit(unit);
  };
  return ['name', 'subtitle', 'description', 'category'].every(key => stringOrNull(sheet[key]))
    && (sheet.unit === undefined || sheet.unit === null || validUnit(sheet.unit))
    && (sheet.measurements === undefined || (Array.isArray(sheet.measurements) && sheet.measurements.length <= 30 && sheet.measurements.every(validMeasurement)))
    && ['unitCost', 'salePrice', 'quantity'].every(key => numberOrNull(sheet[key]))
    && Array.isArray(sheet.tones) && sheet.tones.length <= 30 && sheet.tones.every(item => typeof item === 'string')
    && Array.isArray(sheet.finishes) && sheet.finishes.length <= 30 && sheet.finishes.every(item =>
      item && typeof item.name === 'string' && (item.color === null || (typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color))))
    && Array.isArray(sheet.sizes) && sheet.sizes.length <= 30 && sheet.sizes.every(item => item &&
      ['diameterCm', 'powerW', 'measureMm'].every(key => numberOrNull(item[key])))
    && (sheet.supplier === null || (typeof sheet.supplier === 'object' && sheet.supplier !== null &&
      ['name', 'phone', 'nit', 'address', 'contact'].every(key => stringOrNull((sheet.supplier as Record<string, unknown>)[key]))));
}

export function sheetFormValues(sheet: ReceptionSheet, categories: readonly CatalogCategory[], suppliers: readonly CatalogSupplier[], newId: () => string) {
  const categoryName = sheetText(sheet.category);
  const category = categories.find(item => normalized(item.name) === normalized(categoryName));
  const supplierName = sheetText(sheet.supplier?.name);
  const supplier = suppliers.find(item => normalized(item.name) === normalized(supplierName));
  const finishes: CatalogProductInput['finishes'] = [];
  const unresolved: string[] = [];
  for (const finish of sheet.finishes) {
    const color = finish.color ?? colors[normalized(finish.name)];
    if (color) finishes.push({ name: finish.name, color });
    else unresolved.push(finish.name);
  }
  const uniqueMeasurements = new Map<string, NonNullable<CatalogProductInput['measurements']>[number]>();
  for (const item of productMeasurements({ sizes: sheet.sizes, measurements: sheet.measurements })) {
    const key = `${normalized(item.name)}\u0000${item.value}\u0000${catalogUnitKey(item.unit)}`;
    if (!uniqueMeasurements.has(key)) uniqueMeasurements.set(key, item);
  }
  const measurements: MeasurementDraft[] = [...uniqueMeasurements.values()].map(item => ({
    key: newId(), name: item.name, value: item.value.toString(), unit: item.unit,
  }));
  return {
    name: sheetText(sheet.name), subtitle: sheetText(sheet.subtitle), description: sheetText(sheet.description),
    unit: sheetText(sheet.unit), measurements,
    category: categoryName ? { value: category ?? { id: newId(), name: categoryName }, created: !category } : null,
    supplier: supplierName ? { value: supplier ?? { id: newId(), name: supplierName, phone: sheetText(sheet.supplier?.phone),
      nit: sheetText(sheet.supplier?.nit), address: sheetText(sheet.supplier?.address), contact: sheetText(sheet.supplier?.contact) }, created: !supplier } : null,
    finishes, unresolved,
    tones: [...new Set(sheet.tones.map(item => sheetText(item)).filter(Boolean))],
    sizes: sheet.sizes.map(size => ({ key: newId(), diameterCm: size.diameterCm?.toString() ?? '',
      powerW: size.powerW?.toString() ?? '', measureMm: size.measureMm?.toString() ?? '' })),
    unitCost: sheet.unitCost?.toString() ?? '', salePrice: sheet.salePrice?.toString() ?? '', quantity: sheet.quantity?.toString() ?? '',
  };
}
