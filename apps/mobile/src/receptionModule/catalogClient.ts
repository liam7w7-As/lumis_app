import { ApiError } from '../lib/api';
import type { ModuleTransport } from './client';
import type { ReceptionModuleRole } from '../../../api/src/contracts/receptionModule';
import type { CatalogOperation, CatalogSnapshot } from '../../../recepcion/src/lib/catalogTypes';
import { isReceptionSheet, type ReceptionSheet } from '../../../recepcion/src/lib/catalogSheet';

const base = '/api/modules/recepcion';
export function moduleAccessRevoked(error: unknown) {
  const failure = error as { status?: number; code?: string } | null;
  return failure?.status === 401 || failure?.status === 403 &&
    ['RECEPTION_ACCESS_DENIED', 'RECEPTION_ACTION_DENIED', 'RECEPTION_ROLE_CHANGED'].includes(failure.code ?? '');
}

export function createReceptionCatalogClient(transport: ModuleTransport, token: string, role: ReceptionModuleRole) {
  return {
    async fetchCatalog(): Promise<CatalogSnapshot> {
      const { data } = await transport<CatalogSnapshot & { role: ReceptionModuleRole }>(base + '/catalog', { token });
      if (!data || !Array.isArray(data.products) || !Array.isArray(data.categories) || !Array.isArray(data.suppliers) || !Array.isArray(data.lots)
        || data.units !== undefined && (!Array.isArray(data.units) || !data.units.every(unit => typeof unit === 'string'))
        || data.costings !== undefined && !Array.isArray(data.costings)) {
        throw new ApiError(502, 'No se pudo verificar el catálogo de Recepción.', 'INVALID_RESPONSE');
      }
      if (data.role !== role) throw new ApiError(403, 'Tu permiso de Recepción cambió. Actualizando el acceso…', 'RECEPTION_ROLE_CHANGED');
      return {
        categories: data.categories, units: data.units ?? [],
        products: role === 'admin' ? data.products : data.products.map(product => {
          const { salePrice: _price, createdOn: _date, ...technical } = product;
          return technical;
        }),
        suppliers: role === 'admin' ? data.suppliers : [], lots: role === 'admin' ? data.lots : [],
        costings: role === 'admin' ? data.costings ?? [] : [],
      };
    },
    async apply(operation: CatalogOperation): Promise<void> {
      const { data } = await transport<{ ok: boolean }>(base + '/catalog/sync', { token, method: 'POST', body: operation });
      if (data?.ok !== true) throw new ApiError(502, 'El servidor no confirmó el cambio. Se conserva pendiente para reintentar.', 'INVALID_RESPONSE');
    },
    async fetchPhoto(productId: string, index = 0): Promise<{ base64: string; version: string }> {
      const { data } = await transport<{ base64: string; version: string }>(base + '/catalog/products/' + encodeURIComponent(productId) + '/photo' + (index ? '?index=' + index : ''), { token });
      if (typeof data?.base64 !== 'string' || typeof data.version !== 'string') throw new ApiError(502, 'No se pudo leer la foto del producto.', 'INVALID_RESPONSE');
      return data;
    },
    async readSheet(base64: string, scanId: string, signal: AbortSignal): Promise<ReceptionSheet> {
      const { data } = await transport<{ sheet: ReceptionSheet }>(base + '/scan', {
        token, method: 'POST', body: { base64, scanId }, timeoutMs: 75000, signal,
      });
      if (!isReceptionSheet(data?.sheet)) throw new ApiError(502, 'No se pudo interpretar la ficha. Puedes completar sus datos a mano.', 'INVALID_RESPONSE');
      return data.sheet;
    },
  };
}
