import type { CatalogPricingRule } from './catalogPricing';
export type { CatalogPricingRule } from './catalogPricing';
/** Wire contract for company-owned supplier catalogs. IDs do not share the sales catalog namespace. */
export interface CatalogSupplierInput {
  id: string;
  name: string;
  contact: string;
  phone: string;
  email: string;
  notes: string;
}
export interface CatalogSupplier extends CatalogSupplierInput { version: number }

export type SupplierCatalogSource = 'manual' | 'csv' | 'xlsx' | 'pdf' | 'images';
export interface SupplierCatalogInput {
  id: string;
  supplierId: string;
  name: string;
  currency: string;
  source: SupplierCatalogSource;
  sourceName: string;
}
export interface SupplierCatalog extends SupplierCatalogInput {
  version: number;
  updatedAt: string;
  /** Optional only for caches produced before list revision tracking. API responses always include both. */
  listRevision?: number;
  lastImportedAt?: string | null;
}

export interface SupplierCatalogItemInput {
  id: string;
  catalogId: string;
  sku: string;
  name: string;
  description: string;
  unit: string;
  brand: string;
  origin: string;
  supplierPrice: number | null;
  salePrice: number | null;
  pricingRule?: CatalogPricingRule | null;
  active?: boolean;
}
/** Cost is omitted from seller responses and must never enter that user's cache. */
export interface SupplierCatalogItem extends Omit<SupplierCatalogItemInput, 'supplierPrice' | 'pricingRule'> {
  /** Imported product photo reference; image bytes are fetched separately. */
  photoVersion?: string;
  supplierPrice?: number | null;
  pricingRule?: CatalogPricingRule | null;
}

export interface SupplierCatalogSnapshot {
  suppliers: CatalogSupplier[];
  catalogs: SupplierCatalog[];
  items: SupplierCatalogItem[];
}

export type SupplierCatalogOperation =
  | { id: string; kind: 'save-supplier'; expectedVersion: number; supplier: CatalogSupplierInput }
  | { id: string; kind: 'save-catalog'; expectedVersion: number; catalog: SupplierCatalogInput }
  | { id: string; kind: 'save-items'; expectedVersion: number; catalogId: string; items: SupplierCatalogItemInput[]; source?: { type: Exclude<SupplierCatalogSource, 'manual'>; name: string } }
  | { id: string; kind: 'update-list'; expectedVersion: number; catalogId: string; items: SupplierCatalogItemInput[];
      inactiveItemIds: string[]; source: { type: Exclude<SupplierCatalogSource, 'manual'>; name: string } }
  | { id: string; kind: 'delete-item'; expectedVersion: number; catalogId: string; itemId: string };

export const SUPPLIER_CATALOG_LIMITS = { fileBytes: 5_000_000, importRows: 2000, name: 150, description: 1000 } as const;
