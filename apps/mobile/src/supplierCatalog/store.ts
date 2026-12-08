import { openDatabaseAsync } from 'expo-sqlite';
import type { SupplierCatalogOperation, SupplierCatalogSnapshot } from './model';
import { emptySupplierCatalog, supplierCatalogScanDraftKey } from './model';

export interface StoredSupplierCatalog { remote: SupplierCatalogSnapshot; operations: SupplierCatalogOperation[]; lastSyncAt: number | null }
export interface SupplierCatalogStore {
  load(scope: string): Promise<StoredSupplierCatalog>;
  enqueue(scope: string, operation: SupplierCatalogOperation, scanDraftKey?: string): Promise<void>;
  enqueueBatch(scope: string, operations: readonly SupplierCatalogOperation[], scanDraftKey?: string): Promise<void>;
  commit(scope: string, snapshot: SupplierCatalogSnapshot, at: number, acknowledged: readonly string[]): Promise<void>;
  discard(scope: string, ids: readonly string[]): Promise<void>;
}
export interface SupplierCatalogDatabase extends SupplierCatalogStore {
  readDraft(key: string): Promise<string | null>;
  writeDraft(key: string, payload: string): Promise<void>;
  deleteDraft(key: string): Promise<void>;
}

async function createStore(): Promise<SupplierCatalogDatabase> {
  const database = await openDatabaseAsync('lumis-supplier-catalog.db');
  await database.execAsync(`
    CREATE TABLE IF NOT EXISTS supplier_snapshots (scope TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL, synced_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS supplier_outbox (seq INTEGER PRIMARY KEY, scope TEXT NOT NULL, operation_id TEXT NOT NULL,
      payload TEXT NOT NULL, UNIQUE(scope,operation_id));
    CREATE INDEX IF NOT EXISTS supplier_outbox_scope_sequence ON supplier_outbox(scope,seq);
    CREATE TABLE IF NOT EXISTS supplier_scan_drafts (scope TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL);
  `);
  let tail = Promise.resolve();
  function serialized<T>(work: () => Promise<T>) {
    const next = tail.then(work);
    tail = next.then(() => {}, () => {});
    return next;
  }
  async function remove(scope: string, ids: readonly string[]) {
    for (const id of ids) await database.runAsync('DELETE FROM supplier_outbox WHERE scope=? AND operation_id=?', scope, id);
  }
  function checkDraft(scope: string, operations: readonly SupplierCatalogOperation[], key?: string) {
    if (key && !operations.some(operation => ['save-items', 'update-list'].includes(operation.kind)
      && 'catalogId' in operation && key === supplierCatalogScanDraftKey(scope, operation.catalogId))) {
      throw new Error('El borrador no pertenece a este catálogo o sesión.');
    }
  }
  return {
    load: scope => serialized(async () => {
      const snapshot = await database.getFirstAsync<{ payload: string; synced_at: number }>('SELECT payload,synced_at FROM supplier_snapshots WHERE scope=?', scope);
      const operations = await database.getAllAsync<{ payload: string }>('SELECT payload FROM supplier_outbox WHERE scope=? ORDER BY seq', scope);
      return { remote: snapshot ? JSON.parse(snapshot.payload) as SupplierCatalogSnapshot : emptySupplierCatalog(),
        operations: operations.map(row => JSON.parse(row.payload) as SupplierCatalogOperation), lastSyncAt: snapshot?.synced_at ?? null };
    }),
    enqueue: (scope, operation, draftKey) => serialized(async () => {
      checkDraft(scope, [operation], draftKey);
      const save = async () => {
        await database.runAsync('INSERT INTO supplier_outbox(scope,operation_id,payload) VALUES (?,?,?)', scope, operation.id, JSON.stringify(operation));
        if (draftKey) await database.runAsync('DELETE FROM supplier_scan_drafts WHERE scope=?', draftKey);
      };
      if (draftKey) await database.withTransactionAsync(save); else await save();
    }),
    enqueueBatch: (scope, operations, draftKey) => serialized(async () => {
      if (!operations.length) throw new Error('No hay cambios para guardar.');
      checkDraft(scope, operations, draftKey);
      await database.withTransactionAsync(async () => {
        for (const operation of operations) {
          await database.runAsync('INSERT INTO supplier_outbox(scope,operation_id,payload) VALUES (?,?,?)', scope, operation.id, JSON.stringify(operation));
        }
        if (draftKey) await database.runAsync('DELETE FROM supplier_scan_drafts WHERE scope=?', draftKey);
      });
    }),
    commit: (scope, snapshot, at, acknowledged) => serialized(() => database.withTransactionAsync(async () => {
      await database.runAsync('INSERT INTO supplier_snapshots(scope,payload,synced_at) VALUES (?,?,?) ON CONFLICT(scope) DO UPDATE SET payload=excluded.payload,synced_at=excluded.synced_at',
        scope, JSON.stringify(snapshot), at);
      await remove(scope, acknowledged);
    })),
    discard: (scope, ids) => serialized(() => database.withTransactionAsync(() => remove(scope, ids))),
    readDraft: key => serialized(async () => {
      const row = await database.getFirstAsync<{ payload: string }>('SELECT payload FROM supplier_scan_drafts WHERE scope=?', key);
      return row?.payload ?? null;
    }),
    writeDraft: (key, payload) => serialized(async () => {
      await database.runAsync('INSERT INTO supplier_scan_drafts(scope,payload) VALUES (?,?) ON CONFLICT(scope) DO UPDATE SET payload=excluded.payload', key, payload);
    }),
    deleteDraft: key => serialized(async () => { await database.runAsync('DELETE FROM supplier_scan_drafts WHERE scope=?', key); }),
  };
}
let opening: Promise<SupplierCatalogDatabase> | null = null;
export function openSupplierCatalogStore() {
  opening ??= createStore().catch(error => { opening = null; throw error; });
  return opening;
}
