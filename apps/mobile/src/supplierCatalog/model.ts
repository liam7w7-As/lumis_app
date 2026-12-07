import type {
  SupplierCatalogOperation, SupplierCatalogSnapshot,
} from '../../../api/src/contracts/supplierCatalog';
export type * from '../../../api/src/contracts/supplierCatalog';

export const emptySupplierCatalog = (): SupplierCatalogSnapshot => ({ suppliers: [], catalogs: [], items: [] });
export const supplierCatalogScope = (apiUrl: string, businessId: number, userId: number, role: 'admin' | 'seller') =>
  JSON.stringify(['lumis-supplier-catalog', 1, apiUrl.replace(/\/+$/, ''), businessId, userId, role]);
export const supplierCatalogScanDraftKey = (scope: string, catalogId: string) => scope + '|catalog-scan|' + catalogId;

export function projectSupplierCatalog(remote: SupplierCatalogSnapshot, operations: readonly SupplierCatalogOperation[]): SupplierCatalogSnapshot {
  const suppliers = new Map(remote.suppliers.map(row => [row.id, row]));
  const catalogs = new Map(remote.catalogs.map(row => [row.id, row]));
  const items = new Map(remote.items.map(row => [row.id, row]));
  for (const operation of operations) {
    if (operation.kind === 'save-supplier') {
      suppliers.set(operation.supplier.id, { ...operation.supplier, version: operation.expectedVersion + 1 });
    } else if (operation.kind === 'save-catalog') {
      catalogs.set(operation.catalog.id, { ...catalogs.get(operation.catalog.id), ...operation.catalog, version: operation.expectedVersion + 1,
        updatedAt: catalogs.get(operation.catalog.id)?.updatedAt ?? '' });
    } else {
      const catalog = catalogs.get(operation.catalogId);
      if (!catalog) continue;
      const source = operation.kind === 'update-list' || operation.kind === 'save-items' ? operation.source : undefined;
      catalogs.set(catalog.id, { ...catalog, version: operation.expectedVersion + 1,
        ...(source ? { source: source.type, sourceName: source.name, listRevision: (catalog.listRevision ?? 0) + 1, lastImportedAt: null } : {}) });
      if (operation.kind === 'delete-item') items.delete(operation.itemId);
      else {
        for (const item of operation.items) {
          const previous = items.get(item.id);
          items.set(item.id, { ...previous, ...item,
            ...(item.active === undefined && previous?.active !== undefined ? { active: previous.active } : {}),
            ...(item.pricingRule === undefined && previous?.pricingRule !== undefined
              ? { pricingRule: previous.salePrice === item.salePrice ? previous.pricingRule : null } : {}),
          });
        }
        if (operation.kind === 'update-list') for (const id of operation.inactiveItemIds) {
          const previous = items.get(id);
          if (previous?.catalogId === catalog.id) items.set(id, { ...previous, active: false });
        }
      }
    }
  }
  return { suppliers: [...suppliers.values()], catalogs: [...catalogs.values()], items: [...items.values()] };
}

/** Drop version-dependent local edits together, leaving confirmed server data intact. */
export function discardSupplierCatalogOperations(operations: readonly SupplierCatalogOperation[], id: string): string[] {
  const at = operations.findIndex(operation => operation.id === id);
  if (at < 0) return [];
  const dropped = new Set([id]);
  const suppliers = new Set<string>(), catalogs = new Set<string>(), createdSuppliers = new Set<string>();
  const target = operations[at];
  if (target.kind === 'save-supplier') {
    suppliers.add(target.supplier.id);
    if (target.expectedVersion === 0) createdSuppliers.add(target.supplier.id);
  } else catalogs.add(target.kind === 'save-catalog' ? target.catalog.id : target.catalogId);
  for (const operation of operations.slice(at + 1)) {
    if (operation.kind === 'save-supplier') {
      if (suppliers.has(operation.supplier.id)) dropped.add(operation.id);
    } else if (operation.kind === 'save-catalog') {
      if (catalogs.has(operation.catalog.id) || createdSuppliers.has(operation.catalog.supplierId)) {
        dropped.add(operation.id); catalogs.add(operation.catalog.id);
      }
    } else if (catalogs.has(operation.catalogId)) dropped.add(operation.id);
  }
  return [...dropped];
}
