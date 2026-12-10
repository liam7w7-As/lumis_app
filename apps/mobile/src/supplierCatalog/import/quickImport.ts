import type { CatalogSupplier, SupplierCatalog, SupplierCatalogItemInput, SupplierCatalogOperation, SupplierCatalogSource } from '../../../../api/src/contracts/supplierCatalog';
import { catalogInput, supplierInput } from '../ui/catalogFormModel';

export type QuickImportSource = { type: Exclude<SupplierCatalogSource, 'manual'>; name: string };
export type QuickImportCursor = { version: 1; id: string; supplierId: string };
type QuickImportMode = 'file' | 'scan' | 'assistant-file' | 'assistant-pdf';
export const quickImportKey = (scope: string, mode: QuickImportMode) => scope + '|quick-import|' + mode;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const opening = new Map<string, Promise<void>>();

export async function openQuickImportCursor(store: { readDraft(key: string): Promise<string | null>; writeDraft(key: string, payload: string): Promise<void> },
  scope: string, savedIds: readonly string[] | (() => readonly string[]), id: () => string, mode: QuickImportMode): Promise<QuickImportCursor> {
  const key = quickImportKey(scope, mode);
  const work = (opening.get(key) ?? Promise.resolve()).then(async () => {
    const payload = await store.readDraft(key);
    if (payload) {
      let cursor: QuickImportCursor;
      try { cursor = JSON.parse(payload); } catch { throw new Error('No se pudo abrir la importación guardada. Reintenta antes de continuar.'); }
      if (cursor?.version !== 1 || !uuid.test(cursor.id) || !uuid.test(cursor.supplierId)) throw new Error('No se pudo abrir la importación guardada.');
      if (!(typeof savedIds === 'function' ? savedIds() : savedIds).includes(cursor.id)) return cursor;
    }
    const cursor: QuickImportCursor = { version: 1, id: id(), supplierId: id() };
    await store.writeDraft(key, JSON.stringify(cursor));
    return cursor;
  });
  const tail = work.then(() => {}, () => {});
  opening.set(key, tail);
  try { return await work; }
  finally { if (opening.get(key) === tail) opening.delete(key); }
}

/** This is only an import target in memory; no supplier or catalog is queued here. */
export function quickImportCatalog(cursor: QuickImportCursor, currency: string): SupplierCatalog {
  return { ...cursor, name: 'Nuevo catálogo', currency, source: 'manual', sourceName: '', version: 0, updatedAt: '' };
}

export function quickImportOperations(input: { cursor: QuickImportCursor; supplierId: string | null; supplierName: string;
  name: string; currency: string; suppliers: readonly CatalogSupplier[]; items: SupplierCatalogItemInput[];
  source: QuickImportSource; id(): string }): SupplierCatalogOperation[] {
  const supplier = input.supplierId ? input.suppliers.find(value => value.id === input.supplierId) : null;
  if (input.supplierId && !supplier) throw new Error('Ese proveedor ya no está disponible. Selecciona otro.');
  const newSupplier = supplier ? null : supplierInput({ id: input.cursor.supplierId, name: input.supplierName, contact: '', phone: '', email: '', notes: '' });
  const catalog = catalogInput({ id: input.cursor.id, supplierId: supplier?.id ?? newSupplier!.id, name: input.name,
    currency: input.currency, source: input.source.type, sourceName: input.source.name });
  if (!input.items.length) throw new Error('Revisa al menos un artículo antes de guardar el catálogo.');
  return [
    ...(newSupplier ? [{ id: input.id(), kind: 'save-supplier' as const, expectedVersion: 0, supplier: newSupplier }] : []),
    { id: input.id(), kind: 'save-catalog', expectedVersion: 0, catalog },
    { id: input.id(), kind: 'update-list', expectedVersion: 1, catalogId: catalog.id,
      items: input.items.map(item => ({ ...item, catalogId: catalog.id, unit: item.unit.trim() || 'Unidad' })), inactiveItemIds: [], source: input.source },
  ];
}
