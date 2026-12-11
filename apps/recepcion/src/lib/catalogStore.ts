import { openDatabaseAsync } from 'expo-sqlite';
import { emptyCatalog, type CatalogStore } from './catalogSync';
import type { CatalogOperation, CatalogSnapshot } from './catalogTypes';
import { catalogPhotoKey } from './catalogTypes';

async function createStore(): Promise<CatalogStore> {
  const db = await openDatabaseAsync('recepcion-catalog.db');
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS catalog_snapshots (
      scope TEXT PRIMARY KEY NOT NULL,
      payload TEXT NOT NULL,
      synced_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS catalog_outbox (
      seq INTEGER PRIMARY KEY,
      scope TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      UNIQUE(scope, operation_id)
    );
    CREATE INDEX IF NOT EXISTS catalog_outbox_sequence ON catalog_outbox(scope, seq);
    CREATE TABLE IF NOT EXISTS catalog_photos (
      scope TEXT NOT NULL,
      product_id TEXT NOT NULL,
      version TEXT NOT NULL,
      base64 TEXT NOT NULL,
      PRIMARY KEY(scope, product_id)
    );
  `);

  let queries = Promise.resolve();

  // This store owns the connection. Serializing all calls keeps unrelated writes out of the transaction.
  function run<T>(operation: () => Promise<T>): Promise<T> {
    const result = queries.then(operation);
    queries = result.then(() => {}, () => {});
    return result;
  }

  async function savePhoto(scope: string, productId: string, version: string, base64: string) {
    await db.runAsync(
      `INSERT INTO catalog_photos (scope, product_id, version, base64) VALUES (?, ?, ?, ?)
       ON CONFLICT(scope, product_id) DO UPDATE SET version = excluded.version, base64 = excluded.base64`,
      scope, productId, version, base64,
    );
  }

  return {
    load: scope => run(async () => {
      const snapshot = await db.getFirstAsync<{ payload: string; synced_at: number }>(
        'SELECT payload, synced_at FROM catalog_snapshots WHERE scope = ?', scope,
      );
      const rows = await db.getAllAsync<{ payload: string }>(
        'SELECT payload FROM catalog_outbox WHERE scope = ? ORDER BY seq', scope,
      );
      return {
        remote: snapshot ? JSON.parse(snapshot.payload) as CatalogSnapshot : emptyCatalog(),
        operations: rows.map(row => JSON.parse(row.payload) as CatalogOperation),
        lastSyncAt: snapshot?.synced_at ?? null,
      };
    }),
    enqueue: (scope, operation) => run(async () => {
      await db.runAsync(
        'INSERT INTO catalog_outbox (scope, operation_id, payload) VALUES (?, ?, ?)',
        scope, operation.id, JSON.stringify(operation),
      );
    }),
    commit: (scope, remote, syncedAt, acknowledged) => run(() => db.withTransactionAsync(async () => {
      await db.runAsync(
        `INSERT INTO catalog_snapshots (scope, payload, synced_at) VALUES (?, ?, ?)
         ON CONFLICT(scope) DO UPDATE SET payload = excluded.payload, synced_at = excluded.synced_at`,
        scope, JSON.stringify(remote), syncedAt,
      );

      const photoVersions = new Map(remote.products.map(product => [product.id, product.photoVersion]));
      for (const operation of acknowledged) {
        if (operation.kind === 'save-product' && operation.photo && photoVersions.get(operation.product.id) === operation.id) {
          await savePhoto(scope, operation.product.id, operation.id, operation.photo);
          const photos = operation.additionalPhotos ?? [];
          for (const [offset, base64] of photos.entries()) {
            await savePhoto(scope, catalogPhotoKey(operation.product.id, offset + 1), operation.id, base64);
          }
          if (operation.additionalPhotos) {
            for (let index = photos.length + 1; index <= 5; index++) {
              await db.runAsync('DELETE FROM catalog_photos WHERE scope = ? AND product_id = ?', scope, catalogPhotoKey(operation.product.id, index));
            }
          }
        }
        await db.runAsync('DELETE FROM catalog_outbox WHERE scope = ? AND operation_id = ?', scope, operation.id);
      }
    })),
    getPhoto: (scope, productId, version) => run(async () => {
      const row = await db.getFirstAsync<{ base64: string }>(
        'SELECT base64 FROM catalog_photos WHERE scope = ? AND product_id = ? AND version = ?', scope, productId, version,
      );
      return row?.base64 ?? null;
    }),
    putPhoto: (scope, productId, version, base64) => run(() => savePhoto(scope, productId, version, base64)),
  };
}

let storePromise: Promise<CatalogStore> | undefined;

export function openCatalogStore(): Promise<CatalogStore> {
  storePromise ??= createStore().catch((failure: unknown) => {
    storePromise = undefined;
    throw failure;
  });
  return storePromise;
}
