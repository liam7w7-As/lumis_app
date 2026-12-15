import type { SupplierCatalogItem } from '../../../../api/src/contracts/supplierCatalog';

export const CATALOG_EXPORT_MAX_ITEMS = 2000;
export interface PublicCatalogProduct {
  code: string; name: string; description: string; brand: string; origin: string; unit: string; salePrice: number | null;
  photo?: string;
}
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
export function exportableCatalogItems(items: readonly SupplierCatalogItem[], catalogId: string) {
  return items.filter(item => item.catalogId === catalogId && (item as { active?: boolean }).active !== false);
}
export function hasCatalogSalePrice(item: Pick<SupplierCatalogItem, 'salePrice'>) {
  return typeof item.salePrice === 'number' && Number.isFinite(item.salePrice) && item.salePrice >= 0;
}
/** This explicit projection is the only item data allowed across the PDF boundary. */
export function publicCatalogProducts(items: readonly SupplierCatalogItem[], catalogId: string, options: {
  selectedIds?: ReadonlySet<string>; includeUnpriced?: boolean;
  photos?: ReadonlyMap<string, string>;
} = {}): PublicCatalogProduct[] {
  const eligible = exportableCatalogItems(items, catalogId).filter(item => (!options.selectedIds || options.selectedIds.has(item.id))
    && (hasCatalogSalePrice(item) || options.includeUnpriced === true));
  if (!eligible.length) throw new Error('Selecciona al menos un artículo con precio de venta, o incluye los artículos sin precio.');
  if (eligible.length > CATALOG_EXPORT_MAX_ITEMS) throw new Error('El PDF admite hasta 2000 artículos. Selecciona una parte del catálogo para continuar.');
  return eligible.map(item => ({ code: text(item.sku), name: text(item.name), description: text(item.description),
    brand: text(item.brand), origin: text(item.origin), unit: text(item.unit), salePrice: hasCatalogSalePrice(item) ? item.salePrice : null,
    ...(options.photos?.has(item.id) ? { photo: options.photos.get(item.id) } : {}) }));
}
export function catalogExportDay(date: Date): string {
  if (!Number.isFinite(date.getTime())) throw new Error('La fecha del catálogo no es válida.');
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function catalogExportFileName(company: string, date: Date): string {
  const name = company.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100).replace(/-+$/g, '') || 'Empresa';
  return `Catalogo-${name}-${catalogExportDay(date)}.pdf`;
}
export const catalogExportSearchKey = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
