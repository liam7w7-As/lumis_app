import { ApiError } from '../../lib/api';
import type { ModuleTransport } from '../../receptionModule/client';
import type { SupplierCatalogScanResult, SupplierCatalogScannedItem } from '../../../../api/src/contracts/supplierCatalogScan';

export function createCatalogPageReader(transport: ModuleTransport, token: string, catalogId: string | null, assistant = false) {
  return async (scanId: string, base64: string, signal: AbortSignal): Promise<SupplierCatalogScanResult['scan']> => {
    const { data } = await transport<SupplierCatalogScanResult>(assistant ? '/api/assistant/catalog-scan' : '/api/catalog/scan', {
      token, method: 'POST', body: { scanId, catalogId, base64 }, signal, timeoutMs: 85000,
    });
    const scan = data?.scan;
    if (!scan || scan.id !== scanId || !Array.isArray(scan.items) || !scan.items.length || scan.items.length > 100
      || !Array.isArray(scan.warnings) || scan.warnings.some(value => typeof value !== 'string')
      || !scan.items.every(validItem)) {
      throw new ApiError(502, 'El lector no devolvió una página completa. Reintenta esta misma página para recuperar su resultado.', 'INVALID_RESPONSE');
    }
    return scan;
  };
}
function validItem(value: SupplierCatalogScannedItem) {
  return value && typeof value === 'object'
    && ['name', 'sku', 'description', 'unit', 'brand', 'origin'].every(key => typeof value[key as keyof SupplierCatalogScannedItem] === 'string')
    && [value.supplierPrice, value.salePrice].every(price => price === null || typeof price === 'number' && Number.isFinite(price) && price >= 0);
}
