import { openDatabaseAsync } from 'expo-sqlite';
import type { PendingTextSize, ReceptionSyncStore } from './sync';

async function createStore(): Promise<ReceptionSyncStore> {
  const db = await openDatabaseAsync('recepcion-offline.db');
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS pending_text_size (
      scope TEXT PRIMARY KEY NOT NULL,
      id TEXT NOT NULL,
      value TEXT NOT NULL CHECK (value IN ('small', 'normal', 'large', 'very-large', 'huge'))
    )
  `);
  return {
    readPending: (scope) =>
      db.getFirstAsync<PendingTextSize>('SELECT id, value FROM pending_text_size WHERE scope = ?', scope),
    async writePending(scope, { id, value }) {
      await db.runAsync(
        `INSERT INTO pending_text_size (scope, id, value) VALUES (?, ?, ?)
         ON CONFLICT(scope) DO UPDATE SET id = excluded.id, value = excluded.value`,
        scope, id, value,
      );
    },
    async acknowledge(scope, id) {
      await db.runAsync('DELETE FROM pending_text_size WHERE scope = ? AND id = ?', scope, id);
    },
  };
}

let storePromise: Promise<ReceptionSyncStore> | undefined;

export function openReceptionSyncStore(): Promise<ReceptionSyncStore> {
  storePromise ??= createStore().catch((error: unknown) => {
    storePromise = undefined;
    throw error;
  });
  return storePromise;
}
