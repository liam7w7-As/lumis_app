import type { CatalogOperation, CatalogSnapshot } from './catalogTypes';
import { catalogPhotoKey } from './catalogTypes';
import { buildProductionCosting } from './productionCost';
import { catalogUnitKey } from './catalogUnits';

export interface StoredCatalog {
  remote: CatalogSnapshot;
  operations: CatalogOperation[];
  lastSyncAt: number | null;
}

export interface CatalogStore {
  load(scope: string): Promise<StoredCatalog>;
  enqueue(scope: string, operation: CatalogOperation): Promise<void>;
  commit(scope: string, remote: CatalogSnapshot, syncedAt: number, acknowledged: readonly CatalogOperation[]): Promise<void>;
  getPhoto(scope: string, productId: string, version: string): Promise<string | null>;
  putPhoto(scope: string, productId: string, version: string, base64: string): Promise<void>;
}

export interface CatalogSyncSnapshot {
  catalog: CatalogSnapshot;
  ready: boolean;
  pendingCount: number;
  syncing: boolean;
  lastSyncAt: number | null;
  error: string | null;
}

interface CatalogSyncOptions {
  scope: string;
  store: CatalogStore;
  fetchCatalog(): Promise<CatalogSnapshot>;
  apply(operation: CatalogOperation): Promise<void>;
  fetchPhoto(productId: string, index?: number): Promise<{ base64: string; version: string }>;
  changed?(state: CatalogSyncSnapshot): void;
  accessChanged?(failure: unknown): void;
  shouldRevokeAccess?(failure: unknown): boolean;
}

export function emptyCatalog(): CatalogSnapshot {
  return { categories: [], suppliers: [], products: [], lots: [] };
}

function indexRecords<T extends { id: string }>(records: T[]) {
  return new Map(records.map(record => [record.id, record]));
}

function overlay(remote: CatalogSnapshot, operations: readonly CatalogOperation[]): CatalogSnapshot {
  if (!operations.length) return remote;
  const categories = indexRecords(remote.categories);
  const suppliers = indexRecords(remote.suppliers);
  const products = indexRecords(remote.products);
  const lots = indexRecords(remote.lots);
  const units = new Map((remote.units ?? []).map(name => [catalogUnitKey(name), name]));
  const costings = indexRecords(remote.costings ?? []);

  for (const operation of operations) {
    if (operation.kind === 'edit-supplier') {
      suppliers.set(operation.supplier.id, operation.supplier);
      continue;
    }
    if (operation.kind === 'change-lot-supplier') {
      if (operation.supplier) suppliers.set(operation.supplier.id, operation.supplier);
      const lot = lots.get(operation.lotId);
      if (lot) lots.set(lot.id, { ...lot, supplierId: operation.supplierId });
      continue;
    }
    if (operation.kind === 'save-unit') {
      if (!units.has(catalogUnitKey(operation.name))) units.set(catalogUnitKey(operation.name), operation.name);
      continue;
    }
    if (operation.kind === 'save-costing') {
      costings.set(operation.costing.id, buildProductionCosting(operation.costing));
      continue;
    }
    if (operation.kind === 'set-art') {
      const product = products.get(operation.productId);
      if (product) products.set(product.id, { ...product, artDone: operation.done });
      continue;
    }
    if (operation.supplier) suppliers.set(operation.supplier.id, operation.supplier);
    if (operation.kind === 'add-lot') {
      lots.set(operation.lot.id, operation.lot);
      continue;
    }

    if (operation.category) categories.set(operation.category.id, operation.category);
    if (operation.firstLot) lots.set(operation.firstLot.id, operation.firstLot);
    const previous = products.get(operation.product.id);
    products.set(operation.product.id, {
      ...operation.product,
      artDone: previous?.artDone ?? false,
      photoVersion: operation.photo ? operation.id : previous?.photoVersion ?? '',
      photoCount: operation.additionalPhotos ? 1 + operation.additionalPhotos.length : previous?.photoCount ?? (operation.photo ? 1 : undefined),
      createdOn: previous?.createdOn ?? operation.createdOn ?? operation.firstLot?.receivedOn,
    });
  }

  return {
    categories: [...categories.values()],
    suppliers: [...suppliers.values()],
    products: [...products.values()],
    lots: [...lots.values()],
    ...(remote.units || units.size ? { units: [...units.values()] } : {}),
    ...(remote.costings || costings.size ? { costings: [...costings.values()] } : {}),
  };
}

function isAccessError(failure: unknown): boolean {
  const status = (failure as { status?: unknown } | null)?.status;
  return status === 401 || status === 403;
}

function syncErrorMessage(failure: unknown): string {
  const status = (failure as { status?: number } | null)?.status;
  if (status && status >= 400 && status < 500 && failure instanceof Error) return failure.message;
  return 'No se pudo sincronizar el catálogo. Vuelve a intentarlo cuando haya conexión.';
}

export function createCatalogSync({
  scope, store, fetchCatalog, apply, fetchPhoto, changed, accessChanged, shouldRevokeAccess = isAccessError,
}: CatalogSyncOptions) {
  let remote = emptyCatalog();
  let operations: CatalogOperation[] = [];
  let catalog = remote;
  let ready = false;
  let syncing = false;
  let lastSyncAt: number | null = null;
  let error: string | null = null;
  let online = false;
  let writable = true;
  let stopped = false;
  let requested = false;
  let initialization: Promise<void> | null = null;
  let task: Promise<void> | null = null;
  let writes = Promise.resolve();
  const photoRequests = new Map<string, Promise<string | null>>();

  const snapshot = (): CatalogSyncSnapshot => ({ catalog, ready, pendingCount: operations.length, syncing, lastSyncAt, error });
  const publish = () => { if (!stopped) changed?.(snapshot()); };
  const rebuild = () => { catalog = overlay(remote, operations); };

  function initialize() {
    initialization ??= store.load(scope).then(stored => {
      if (stopped) return;
      remote = stored.remote;
      operations = stored.operations;
      lastSyncAt = stored.lastSyncAt;
      ready = true;
      error = null;
      rebuild();
      publish();
    }).catch((failure: unknown) => {
      initialization = null;
      error = 'No se pudo abrir el catálogo guardado en este dispositivo.';
      publish();
      throw failure;
    });
    return initialization;
  }

  // Keep changes saved by the UI independent of requests to the server.
  function write(action: () => Promise<void>) {
    const result = writes.then(action);
    writes = result.catch(() => {});
    return result;
  }

  function revokeAccess(failure: unknown) {
    if (stopped) return;
    stopped = true;
    ready = false;
    syncing = false;
    operations = [];
    remote = emptyCatalog();
    rebuild();
    error = 'Vuelve a iniciar sesión para acceder al catálogo.';
    changed?.(snapshot());
    accessChanged?.(failure);
  }

  async function syncOnce() {
    await writes;
    const acknowledged: CatalogOperation[] = [];
    let failed = false;
    let failedOperation: unknown;
    for (const operation of operations) {
      if (stopped || !online) return;
      if (!writable) break;
      try {
        await apply(operation);
        acknowledged.push(operation);
      } catch (failure) {
        if (!acknowledged.length || shouldRevokeAccess(failure)) throw failure;
        failed = true;
        failedOperation = failure;
        break;
      }
    }

    if (stopped || !online) return;
    const current = await fetchCatalog();
    const syncedAt = Date.now();
    await write(async () => {
      if (stopped) return;
      await store.commit(scope, current, syncedAt, acknowledged);
      if (stopped) return;
      const acknowledgedIds = new Set(acknowledged.map(operation => operation.id));
      operations = operations.filter(operation => !acknowledgedIds.has(operation.id));
      remote = current;
      lastSyncAt = syncedAt;
      error = null;
      rebuild();
      publish();
    });
    if (failed) throw failedOperation;
  }

  async function sync() {
    try {
      await initialize();
      if (stopped || !online) return;
      syncing = true;
      publish();
      while (requested && online && !stopped) {
        requested = false;
        try {
          await syncOnce();
        } catch (failure) {
          if (stopped) return;
          if (shouldRevokeAccess(failure)) {
            revokeAccess(failure);
            return;
          }
          error = syncErrorMessage(failure);
          // A license or action restriction is not a revoked identity. Keep the
          // SQLite outbox and allow reads until renewed permissions are fetched.
          if ((failure as { status?: number })?.status === 403) {
            writable = false;
            accessChanged?.(failure);
          }
        }
      }
    } catch {
      // initialize exposes the local storage failure for the UI and allows a retry.
    } finally {
      task = null;
      syncing = false;
      publish();
    }
  }

  function refresh() {
    if (stopped || !online) return Promise.resolve();
    requested = true;
    task ??= Promise.resolve().then(sync);
    return task;
  }

  async function readPhoto(productId: string, version: string, index: number): Promise<string | null> {
    const isVisible = () => !stopped && catalog.products.some(product => product.id === productId && product.photoVersion === version
      && index >= 0 && index < (product.photoCount ?? 1));
    await initialize();
    if (!isVisible()) return null;
    const pendingPhoto = operations.find(operation => operation.id === version);
    if (pendingPhoto?.kind === 'save-product' && pendingPhoto.photo) return index ? pendingPhoto.additionalPhotos?.[index - 1] ?? null : pendingPhoto.photo;
    const key = catalogPhotoKey(productId, index);
    const cached = await store.getPhoto(scope, key, version);
    if (!isVisible()) return null;
    if (cached || !online) return cached;
    try {
      const result = await fetchPhoto(productId, index);
      if (!isVisible() || result.version !== version) return null;
      await write(async () => {
        if (isVisible()) await store.putPhoto(scope, key, version, result.base64);
      });
      return isVisible() ? result.base64 : null;
    } catch (failure) {
      if (shouldRevokeAccess(failure)) revokeAccess(failure);
      return null;
    }
  }

  return {
    initialize,
    snapshot,
    setOnline(value: boolean) {
      if (stopped || online === value) return;
      online = value;
      if (online) void refresh();
    },
    refresh,
    setWritable(value: boolean) {
      if (stopped || writable === value) return;
      writable = value;
      if (writable && online) void refresh();
    },
    async enqueue(operation: CatalogOperation) {
      await initialize();
      await write(async () => {
        if (stopped) throw new Error('La sesión cambió antes de guardar.');
        if (!writable) throw new Error('Tu acceso actual es de consulta. No se guardó ningún cambio.');
        await store.enqueue(scope, operation);
        if (stopped) return;
        operations = [...operations, operation];
        rebuild();
        publish();
      });
      if (online) void refresh();
    },
    loadPhoto(productId: string, version: string, index = 0) {
      const key = `${productId}/${version}/${index}`;
      const pending = photoRequests.get(key);
      if (pending) return pending;
      const request = readPhoto(productId, version, index).finally(() => photoRequests.delete(key));
      photoRequests.set(key, request);
      return request;
    },
    stop() { stopped = true; },
  };
}
