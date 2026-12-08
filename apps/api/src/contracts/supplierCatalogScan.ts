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
}
export interface SupplierCatalogScanPage {
  complete: true;
  items: SupplierCatalogScannedItem[];
  warnings: string[];
}
export interface SupplierCatalogScanRequest { scanId: string; catalogId?: string | null; base64: string }
export interface SupplierCatalogScanResult {
  scan: { id: string; items: SupplierCatalogScannedItem[]; warnings: string[] };
}
export const SUPPLIER_CATALOG_SCAN_LIMITS = { imageBytes: 2_000_000, pageRows: 100 } as const;
