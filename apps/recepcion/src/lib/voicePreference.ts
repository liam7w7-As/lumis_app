import { openDatabaseAsync } from 'expo-sqlite';

let connection: ReturnType<typeof openDatabaseAsync> | undefined;
function database() {
  connection ??= (async () => {
    const db = await openDatabaseAsync('recepcion-voice.db');
    await db.execAsync('CREATE TABLE IF NOT EXISTS voice_preferences (scope TEXT PRIMARY KEY NOT NULL, enabled INTEGER NOT NULL)');
    return db;
  })().catch(error => { connection = undefined; throw error; });
  return connection;
}

export async function loadVoicePreference(scope: string): Promise<boolean> {
  const db = await database();
  const row = await db.getFirstAsync<{ enabled: number }>('SELECT enabled FROM voice_preferences WHERE scope = ?', scope);
  // Make dictation discoverable on first use, while respecting an explicit off preference.
  return row ? row.enabled === 1 : true;
}

export async function saveVoicePreference(scope: string, enabled: boolean): Promise<void> {
  const db = await database();
  await db.runAsync(`INSERT INTO voice_preferences (scope, enabled) VALUES (?, ?)
    ON CONFLICT(scope) DO UPDATE SET enabled = excluded.enabled`, scope, enabled ? 1 : 0);
}
