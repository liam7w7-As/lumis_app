import type { CatalogProduct, CatalogSnapshot } from './catalogTypes';

export type CatalogExportOptions = {
  prices: 'none' | 'sale' | 'purchase' | 'both';
  withPhoto: boolean;
};

export type CatalogExport = (
  products: readonly CatalogProduct[],
  options: CatalogExportOptions,
  action: 'preview' | 'download',
  filterSummary: string,
) => Promise<boolean | void>;

export interface CatalogFilters {
  categoryId?: string;
  supplierId?: string;
  art?: 'pending' | 'done';
  from?: string;
  to?: string;
  minPrice?: number;
  maxPrice?: number;
}

export interface CatalogFilterDraft {
  categoryId?: string;
  supplierId?: string;
  art?: 'pending' | 'done';
  from: string;
  to: string;
  minPrice: string;
  maxPrice: string;
}

const displayDate = (value?: string) => value?.split('-').reverse().join('/') ?? '';
const describeRange = (low: string, high: string) => {
  if (low && high) return `${low} a ${high}`;
  return low ? `desde ${low}` : `hasta ${high}`;
};

export const normalizeCatalogText = (value: string) => value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');

export function filterDraft(filters: CatalogFilters): CatalogFilterDraft {
  return {
    ...filters,
    from: displayDate(filters.from),
    to: displayDate(filters.to),
    minPrice: filters.minPrice?.toString() ?? '',
    maxPrice: filters.maxPrice?.toString() ?? '',
  };
}

function parseDate(input: string) {
  if (!input.trim()) return undefined;
  const match = /^(\d{1,2})\/(\d{1,2})\/([1-9]\d{3})$/.exec(input.trim());
  if (!match) return null;
  const [, day, month, year] = match;
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

function parsePrice(input: string) {
  const value = input.trim();
  if (!value) return undefined;
  if (!/^(?:\d+|\d*[.,]\d{1,2})$/.test(value)) return null;
  const number = Number(value.replace(',', '.'));
  return Number.isFinite(number) ? number : null;
}

export function parseCatalogFilters(draft: CatalogFilterDraft, admin: boolean): { filters: CatalogFilters } | { error: string } {
  const common = { categoryId: draft.categoryId, art: draft.art };
  if (!admin) return { filters: common };

  const from = parseDate(draft.from);
  const to = parseDate(draft.to);
  if (from === null || to === null) return { error: 'Escribe las fechas con el formato DD/MM/AAAA.' };
  if (from && to && from > to) return { error: 'La fecha de inicio debe ser anterior o igual a la fecha final.' };

  const minPrice = parsePrice(draft.minPrice);
  const maxPrice = parsePrice(draft.maxPrice);
  if (minPrice === null || maxPrice === null) return { error: 'Escribe precios válidos con hasta dos decimales.' };
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    return { error: 'El precio mínimo debe ser menor o igual al máximo.' };
  }
  return { filters: { ...common, supplierId: draft.supplierId, from, to, minPrice, maxPrice } };
}

export function catalogFilterSummary(filters: CatalogFilters, catalog: CatalogSnapshot, admin: boolean, includePriceRange = true): string[] {
  const active: string[] = [];
  if (filters.categoryId) active.push(`Categoría: ${catalog.categories.find(category => category.id === filters.categoryId)?.name ?? 'Sin nombre'}`);
  if (filters.art) active.push(filters.art === 'done' ? 'Arte hecho' : 'Arte pendiente');
  if (!admin) return active;

  if (filters.supplierId) active.push(`Proveedor: ${catalog.suppliers.find(supplier => supplier.id === filters.supplierId)?.name ?? 'Sin nombre'}`);
  if (filters.from || filters.to) active.push(`Registro ${describeRange(displayDate(filters.from), displayDate(filters.to))}`);
  if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
    if (!includePriceRange) return [...active, 'Filtro de precio aplicado'];
    const currency = new Intl.NumberFormat('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const amount = (value?: number) => value === undefined ? '' : `Bs. ${currency.format(value)}`;
    active.push(`Precio de venta ${describeRange(amount(filters.minPrice), amount(filters.maxPrice))}`);
  }
  return active;
}

export function filterCatalogProducts(catalog: CatalogSnapshot, query: string, filters: CatalogFilters, admin: boolean) {
  const terms = normalizeCatalogText(query).split(/\s+/);
  const categories = new Map(catalog.categories.map(category => [category.id, category.name]));
  const supplierId = admin ? filters.supplierId : undefined;
  const suppliedProducts = supplierId
    ? new Set(catalog.lots.filter(lot => lot.supplierId === supplierId).map(lot => lot.productId))
    : null;

  return catalog.products.filter(product => {
    if (filters.categoryId && filters.categoryId !== product.categoryId) return false;
    if (filters.art && (filters.art === 'done') !== product.artDone) return false;
    if (suppliedProducts && !suppliedProducts.has(product.id)) return false;
    if (admin && (filters.from || filters.to)) {
      if (!product.createdOn || (filters.from && product.createdOn < filters.from) || (filters.to && product.createdOn > filters.to)) return false;
    }
    if (admin && (filters.minPrice !== undefined || filters.maxPrice !== undefined)) {
      if (product.salePrice === undefined || (filters.minPrice !== undefined && product.salePrice < filters.minPrice) ||
        (filters.maxPrice !== undefined && product.salePrice > filters.maxPrice)) return false;
    }
    const searchable = normalizeCatalogText(`${product.name} ${categories.get(product.categoryId) ?? ''}`);
    return terms.every(term => searchable.includes(term));
  }).sort((left, right) => (!admin ? Number(left.artDone) - Number(right.artDone) : 0) || left.name.localeCompare(right.name, 'es'));
}
