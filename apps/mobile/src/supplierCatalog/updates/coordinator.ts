import type { SupplierCatalog, SupplierCatalogItemInput } from '../../../../api/src/contracts/supplierCatalog';
import { catalogUpdateSnapshot, type UpdateItem, type UpdateSource } from './model';

export class CatalogUpdateCancelledError extends Error {
  readonly code = 'CATALOG_UPDATE_CANCELLED';
  constructor(message = 'La comparación se cerró. Los artículos de la importación se conservaron.') { super(message); }
}
export const isCatalogUpdateCancelled = (value: unknown) => (value as { code?: string })?.code === 'CATALOG_UPDATE_CANCELLED';
export interface CatalogUpdateRequest {
  id: string; identity: string; catalog: SupplierCatalog; items: UpdateItem[];
  incoming: SupplierCatalogItemInput[]; source: UpdateSource; draftKey?: string;
}

/** Keeps importers waiting until the reviewed list is durably enqueued or explicitly cancelled. */
export function createCatalogImportCoordinator(changed: (request: CatalogUpdateRequest | null) => void) {
  let identity = '', allowed = false;
  let pending: { request: CatalogUpdateRequest; resolve(): void; reject(error: Error): void } | null = null;
  const cancel = (notify = true) => { const previous = pending; pending = null; if (previous) { if (notify) changed(null); previous.reject(new CatalogUpdateCancelledError()); } };
  return {
    current: () => pending?.request ?? null,
    authorize(nextIdentity: string, writable: boolean) { identity = nextIdentity; allowed = writable; if (pending && (pending.request.identity !== identity || !allowed)) cancel(); },
    begin(value: CatalogUpdateRequest): Promise<void> {
      if (!allowed || value.identity !== identity) return Promise.reject(new CatalogUpdateCancelledError('Tu sesión o permiso cambió.'));
      if (pending) return Promise.reject(new Error('Confirma o cancela la comparación anterior antes de importar otra lista.'));
      const baseline = catalogUpdateSnapshot(value.catalog, value.items);
      const request = { ...value, ...baseline, incoming: JSON.parse(JSON.stringify(value.incoming)) as SupplierCatalogItemInput[], source: { ...value.source } };
      return new Promise<void>((resolve, reject) => { pending = { request, resolve, reject }; changed(request); });
    },
    complete(id: string): boolean {
      if (!pending || pending.request.id !== id || !allowed || pending.request.identity !== identity) return false;
      const previous = pending; pending = null; changed(null); previous.resolve(); return true;
    },
    cancel: () => cancel(),
    stop() { allowed = false; cancel(false); },
  };
}
