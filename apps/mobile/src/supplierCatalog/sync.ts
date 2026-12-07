import { discardSupplierCatalogOperations, emptySupplierCatalog, projectSupplierCatalog, type SupplierCatalogOperation, type SupplierCatalogSnapshot } from './model';
import type { SupplierCatalogStore } from './store';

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
