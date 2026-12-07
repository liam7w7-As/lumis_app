import { ApiError } from '../lib/api';
import type { ModuleTransport } from '../receptionModule/client';
import type { SupplierCatalogOperation, SupplierCatalogSnapshot } from './model';

export function createSupplierCatalogClient(transport: ModuleTransport, token: string, businessId: number, role: 'admin' | 'seller') {
  return {
    async fetchSnapshot(): Promise<SupplierCatalogSnapshot> {
      const { data } = await transport<{ snapshot: SupplierCatalogSnapshot; businessId: number; role: string }>('/api/catalog/snapshot', { token });
      if (data?.businessId !== businessId || data?.role !== role) throw new ApiError(403, 'Tu acceso al catálogo cambió. Actualizando tu sesión…', 'CATALOG_ACCESS_CHANGED');
      const value = data.snapshot;
      if (!value || !Array.isArray(value.suppliers) || !Array.isArray(value.catalogs) || !Array.isArray(value.items)) {
        throw new ApiError(502, 'No se pudo leer un catálogo válido del servidor.', 'INVALID_RESPONSE');
      }
      return { suppliers: value.suppliers, catalogs: value.catalogs,
        items: role === 'admin' ? value.items : value.items.map(item => { const { supplierPrice: _privateCost, pricingRule: _privateRule, ...publicItem } = item; return publicItem; }) };
    },
    async apply(operation: SupplierCatalogOperation) {
      const { data } = await transport<{ ok: boolean }>('/api/catalog/sync', { token, method: 'POST', body: operation, timeoutMs: 45000 });
      if (data?.ok !== true) throw new ApiError(502, 'El servidor no confirmó el cambio. Se conserva guardado para reintentar.', 'INVALID_RESPONSE');
    },
  };
}
