/** A page is reviewed locally before any extracted rows are added to a supplier catalog. */
export interface SupplierCatalogScannedItem {
  name: string;
  sku: string;
  description: string;
  unit: string;
  brand: string;
  origin: string;
  supplierPrice: number | null;
  salePrice: number | null;
  quantity?: number | null;
  imageBox?: { left: number; top: number; width: number; height: number } | null;
}
export interface SupplierCatalogScanPage {
  complete: true;
  items: SupplierCatalogScannedItem[];
  warnings: string[];
  supplierName?: string | null;
  currency?: string | null;
  documentDate?: string | null;
}
export interface SupplierCatalogScanRequest { scanId: string; catalogId?: string | null; base64: string }
export interface SupplierCatalogScanResult {
  scan: { id: string; items: SupplierCatalogScannedItem[]; warnings: string[]; supplierName?: string | null; currency?: string | null; documentDate?: string | null };
}
export const SUPPLIER_CATALOG_SCAN_LIMITS = { imageBytes: 2_000_000, pageRows: 100 } as const;
