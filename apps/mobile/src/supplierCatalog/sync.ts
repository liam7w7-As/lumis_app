import { discardSupplierCatalogOperations, emptySupplierCatalog, projectSupplierCatalog, type SupplierCatalogOperation, type SupplierCatalogSnapshot } from './model';
import type { SupplierCatalogStore } from './store';
import { MAX_CATALOG_PRICE, validatePricingRule } from '../../../api/src/contracts/catalogPricing';
import { SUPPLIER_CATALOG_LIMITS } from '../../../api/src/contracts/supplierCatalog';

export interface SupplierCatalogSyncSnapshot {
  snapshot: SupplierCatalogSnapshot;
  ready: boolean;
  pendingOperations: SupplierCatalogOperation[];
  pendingCount: number;
  syncing: boolean;
  lastSyncAt: number | null;
  error: string | null;
  blockedOperationId: string | null;
}
type Failure = { status?: number; code?: string; message?: string };
const accessLost = (error: Failure) => error.status === 401 || error.status === 403 && ['CATALOG_ACCESS_DENIED', 'CATALOG_ACCESS_CHANGED'].includes(error.code ?? '');
export const initialSupplierCatalogState = (): SupplierCatalogSyncSnapshot => ({ snapshot: emptySupplierCatalog(), ready: false,
  pendingOperations: [], pendingCount: 0, syncing: false, lastSyncAt: null, error: null, blockedOperationId: null });

/** Validate dependencies against each preceding operation before publishing a first import. */
function validateBatchStep(current: SupplierCatalogSnapshot, operation: SupplierCatalogOperation) {
  const invalid = () => { throw new Error('Revisa los datos del catálogo antes de guardar.'); };
  const keys = (value: unknown, allowed: readonly string[]) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) invalid();
  };
  const fields: Record<SupplierCatalogOperation['kind'], string[]> = {
    'save-supplier': ['supplier'], 'save-catalog': ['catalog'], 'save-items': ['catalogId', 'items', 'source'],
    'update-list': ['catalogId', 'items', 'inactiveItemIds', 'source'], 'delete-item': ['catalogId', 'itemId'],
  };
  if (!fields[operation.kind]) invalid();
  keys(operation, ['id', 'kind', 'expectedVersion', ...fields[operation.kind]]);
  const text = (value: unknown, limit: number, required = false, multiline = false) => {
    if (typeof value !== 'string' || value.trim().normalize('NFC').length > limit || required && !value.trim()
      || (multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/).test(value as string)) invalid();
  };
  const price = (value: unknown) => {
    if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0
      || value > MAX_CATALOG_PRICE || Number(value.toFixed(2)) !== value)) invalid();
  };
  text(operation.id, 100, true);
  if (!Number.isInteger(operation.expectedVersion) || operation.expectedVersion < 0 || operation.expectedVersion > 2147483647) invalid();
  if (operation.kind === 'save-supplier') {
    const supplier = operation.supplier;
    keys(supplier, ['id', 'name', 'contact', 'phone', 'email', 'notes']);
    text(supplier.id, 100, true); text(supplier.name, SUPPLIER_CATALOG_LIMITS.name, true);
    text(supplier.contact, 120); text(supplier.phone, 50); text(supplier.email, 190); text(supplier.notes, 1000, false, true);
    if (supplier.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supplier.email.trim())) invalid();
    if ((current.suppliers.find(row => row.id === supplier.id)?.version ?? 0) !== operation.expectedVersion) {
      throw new Error('El proveedor cambió. Revisa sus datos antes de guardar.');
    }
    return;
  }
  const catalogId = operation.kind === 'save-catalog' ? operation.catalog.id : operation.catalogId;
  text(catalogId, 100, true);
  const catalog = current.catalogs.find(row => row.id === catalogId);
  if ((catalog?.version ?? 0) !== operation.expectedVersion) throw new Error('El catálogo cambió. Revisa sus datos antes de guardar.');
  if (operation.kind === 'save-catalog') {
    const value = operation.catalog;
    keys(value, ['id', 'supplierId', 'name', 'currency', 'source', 'sourceName']);
    if (!current.suppliers.some(row => row.id === value.supplierId)) throw new Error('El proveedor del catálogo no está disponible.');
    text(value.name, SUPPLIER_CATALOG_LIMITS.name, true); text(value.currency, 10, true); text(value.sourceName, 255);
    if (!['manual', 'csv', 'xlsx', 'pdf', 'images'].includes(value.source)) invalid();
    return;
  }
  if (!catalog) throw new Error('El catálogo no está disponible.');
  if (operation.kind === 'delete-item') {
    if (!current.items.some(row => row.id === operation.itemId && row.catalogId === catalogId)) throw new Error('El artículo no pertenece a este catálogo.');
    return;
  }
  if (!Array.isArray(operation.items) || operation.items.length > SUPPLIER_CATALOG_LIMITS.importRows
    || operation.kind === 'save-items' && !operation.items.length) invalid();
  const ids = new Set<string>();
  for (const item of operation.items) {
    keys(item, ['id', 'catalogId', 'sku', 'name', 'description', 'unit', 'brand', 'origin', 'supplierPrice', 'salePrice', 'pricingRule', 'active']);
    text(item.id, 100, true); text(item.name, SUPPLIER_CATALOG_LIMITS.name, true); text(item.sku, 80);
    text(item.description, SUPPLIER_CATALOG_LIMITS.description, false, true); text(item.unit, 20, true); text(item.brand, 100); text(item.origin, 100);
    price(item.supplierPrice); price(item.salePrice);
    if (item.pricingRule != null) validatePricingRule(item.pricingRule);
    if (item.active !== undefined && typeof item.active !== 'boolean') invalid();
    const previous = current.items.find(row => row.id === item.id);
    if (item.catalogId !== catalogId || previous && previous.catalogId !== catalogId || ids.has(item.id)) {
      throw new Error('Revisa los artículos repetidos o pertenecientes a otro catálogo.');
    }
    ids.add(item.id);
  }
  if (operation.source !== undefined) {
    keys(operation.source, ['type', 'name']);
    text(operation.source.name, 255);
    if (!['csv', 'xlsx', 'pdf', 'images'].includes(operation.source.type)) invalid();
  }
  if (operation.kind === 'update-list') {
    const inactive = new Set<string>();
    if (!Array.isArray(operation.inactiveItemIds) || operation.inactiveItemIds.length > SUPPLIER_CATALOG_LIMITS.importRows || !operation.source) invalid();
    for (const id of operation.inactiveItemIds) {
      if (ids.has(id) || inactive.has(id) || !current.items.some(row => row.id === id && row.catalogId === catalogId)) {
        throw new Error('Revisa los artículos que vas a desactivar.');
      }
      inactive.add(id);
    }
  }
  const skus = new Set<string>();
  for (const item of projectSupplierCatalog(current, [operation]).items) {
    if (item.catalogId !== catalogId) continue;
    const sku = item.sku.trim().normalize('NFC').toLowerCase().normalize('NFC');
    if (sku && skus.has(sku)) throw new Error('El mismo código aparece en varios artículos del catálogo.');
    if (sku) skus.add(sku);
  }
}

export function createSupplierCatalogSync(options: {
  scope: string; store: SupplierCatalogStore;
  fetchSnapshot(): Promise<SupplierCatalogSnapshot>;
  apply(operation: SupplierCatalogOperation): Promise<void>;
  changed(snapshot: SupplierCatalogSyncSnapshot): void;
  accessChanged?(error: unknown): void;
}) {
  let remote = emptySupplierCatalog(), operations: SupplierCatalogOperation[] = [];
  let ready = false, stopped = false, online = false, writable = false, syncing = false, requested = false;
  let lastSyncAt: number | null = null, error: string | null = null, blockedOperationId: string | null = null;
  let initialization: Promise<void> | null = null, task: Promise<void> | null = null, writes = Promise.resolve();
  const snapshot = (): SupplierCatalogSyncSnapshot => ({ snapshot: projectSupplierCatalog(remote, operations), ready,
    pendingOperations: [...operations], pendingCount: operations.length, syncing, lastSyncAt, error, blockedOperationId });
  const publish = () => { if (!stopped) options.changed(snapshot()); };
  const write = <T>(work: () => Promise<T>) => {
    const result = writes.then(work); writes = result.then(() => {}, () => {}); return result;
  };
  const initialize = () => {
    initialization ??= options.store.load(options.scope).then(saved => {
      if (stopped) return;
      remote = saved.remote; operations = saved.operations; lastSyncAt = saved.lastSyncAt; ready = true; publish();
    }).catch(failure => { initialization = null; error = 'No se pudo abrir el catálogo guardado en este teléfono.'; publish(); throw failure; });
    return initialization;
  };
  function revoke(failure: unknown) {
    if (stopped) return;
    stopped = true;
    remote = emptySupplierCatalog(); operations = []; ready = false; lastSyncAt = null; blockedOperationId = null;
    error = 'Tu acceso cambió. Actualizando tu sesión…';
    options.changed({ ...initialSupplierCatalogState(), error: 'Tu acceso cambió. Actualizando tu sesión…' });
    options.accessChanged?.(failure);
  }
  function restrict(failure: Failure, operationId?: string) {
    error = failure.message || 'No se pudo sincronizar. Los cambios siguen guardados en este teléfono.';
    if (accessLost(failure)) { revoke(failure); return; }
    if (failure.status === 403) { writable = false; options.accessChanged?.(failure); }
    if (operationId && failure.status && [400, 404, 409, 413, 422].includes(failure.status)) blockedOperationId = operationId;
  }
  async function syncOnce() {
    await writes;
    const acknowledged: string[] = [];
    let failure: { error: Failure; operationId: string } | null = null;
    for (const operation of operations) {
      if (stopped || !online) return;
      if (!writable || operation.id === blockedOperationId) break;
      try { await options.apply(operation); acknowledged.push(operation.id); }
      catch (problem) {
        const value = problem as Failure;
        if (accessLost(value)) throw value;
        failure = { error: value, operationId: operation.id };
        break;
      }
    }
    if (stopped || !online) return;
    if (failure) restrict(failure.error, failure.operationId);
    if (stopped) return;
    // A fresh read is required before acknowledging locally. Unknown outcomes
    // replay the original operation ID rather than inventing a replacement.
    const current = await options.fetchSnapshot();
    if (stopped || !online) return;
    await write(async () => {
      if (stopped) return;
      const at = Date.now();
      await options.store.commit(options.scope, current, at, acknowledged);
      if (stopped) return;
      operations = operations.filter(operation => !acknowledged.includes(operation.id));
      remote = current; lastSyncAt = at;
      if (!blockedOperationId && !failure) error = null;
    });
  }
  async function sync() {
    try {
      await initialize();
      if (stopped || !online) return;
      syncing = true; publish();
      while (requested && online && !stopped) {
        requested = false;
        try { await syncOnce(); }
        catch (failure) { if (!stopped) restrict(failure as Failure); }
      }
    } catch { /* initialize exposes the storage error and allows another attempt. */ }
    finally { task = null; syncing = false; publish(); }
  }
  const refresh = () => {
    if (stopped || !online) return Promise.resolve();
    requested = true; task ??= Promise.resolve().then(sync); return task;
  };
  return {
    initialize, snapshot, refresh,
    setOnline(value: boolean) { if (stopped || online === value) return; online = value; if (value) void refresh(); },
    setWritable(value: boolean) { if (stopped || writable === value) return; writable = value; if (value && online) void refresh(); },
    async enqueue(operation: SupplierCatalogOperation, scanDraftKey?: string) {
      await initialize();
      await write(async () => {
        if (stopped || !writable || blockedOperationId) throw new Error('Tu acceso actual no permite guardar este cambio.');
        if (operations.some(row => row.id === operation.id)) throw new Error('Ese cambio ya está guardado en este teléfono.');
        const captured = JSON.parse(JSON.stringify(operation)) as SupplierCatalogOperation;
        await options.store.enqueue(options.scope, captured, scanDraftKey);
        if (!stopped) { operations = [...operations, captured]; publish(); }
      });
      if (online) void refresh();
    },
    async enqueueBatch(batch: SupplierCatalogOperation[], scanDraftKey?: string) {
      // Capture before waiting for storage, so a caller cannot mutate a queued review.
      const captured = JSON.parse(JSON.stringify(batch, (_key, value: unknown) => {
        if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Revisa los importes del catálogo.');
        return value;
      })) as SupplierCatalogOperation[];
      if (!Array.isArray(captured) || !captured.length) throw new Error('Revisa los cambios que vas a guardar.');
      await initialize();
      await write(async () => {
        if (stopped || !writable || blockedOperationId) throw new Error('Tu acceso actual no permite guardar este cambio.');
        const ids = new Set(operations.map(operation => operation.id));
        let current = projectSupplierCatalog(remote, operations);
        for (const operation of captured) {
          if (!operation || ids.has(operation.id)) throw new Error('Ese cambio ya está guardado en este teléfono.');
          ids.add(operation.id);
          validateBatchStep(current, operation);
          current = projectSupplierCatalog(current, [operation]);
        }
        await options.store.enqueueBatch(options.scope, captured, scanDraftKey);
        if (!stopped) { operations = [...operations, ...captured]; publish(); }
      });
      if (online) void refresh();
    },
    async discardOperation(id: string) {
      if (syncing) throw new Error('Espera a que termine la sincronización para revisar el cambio.');
      if (id !== blockedOperationId) throw new Error('Este cambio aún necesita confirmación. Conéctate para comprobar su estado antes de descartarlo.');
      await write(async () => {
        if (stopped) throw new Error('Tu sesión cambió.');
        const ids = discardSupplierCatalogOperations(operations, id);
        await options.store.discard(options.scope, ids);
        if (stopped) return;
        operations = operations.filter(operation => !ids.includes(operation.id));
        blockedOperationId = null; error = null; publish();
      });
      if (online) void refresh();
    },
    stop() { stopped = true; },
  };
}
