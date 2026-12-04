import type { ReceptionUser, TextSize } from './types';

export interface PendingTextSize {
  id: string;
  value: TextSize;
}

export interface ReceptionSyncStore {
  readPending(scope: string): Promise<PendingTextSize | null>;
  writePending(scope: string, pending: PendingTextSize): Promise<void>;
  acknowledge(scope: string, id: string): Promise<void>;
}

export interface ReceptionSyncSnapshot {
  user: ReceptionUser;
  status: 'online' | 'offline' | 'syncing' | 'pending';
  error: string | null;
  lastSyncAt: number | null;
}

interface SyncOptions {
  scope: string;
  initialUser: ReceptionUser;
  store: ReceptionSyncStore;
  me(): Promise<ReceptionUser>;
  saveTextSize(value: TextSize): Promise<ReceptionUser>;
  changed?(snapshot: ReceptionSyncSnapshot): void;
  sessionExpired?(error: unknown): void;
}

export function createReceptionSync({
  scope, initialUser, store, me, saveTextSize, changed, sessionExpired,
}: SyncOptions) {
  let remoteUser = initialUser;
  let pending: PendingTextSize | null = null;
  let online = false;
  let stopped = false;
  let requested = false;
  let syncing = false;
  let error: string | null = null;
  let lastSyncAt: number | null = null;
  let task: Promise<void> | null = null;
  let writes = Promise.resolve();

  const snapshot = (): ReceptionSyncSnapshot => ({
    user: pending ? { ...remoteUser, textSize: pending.value } : remoteUser,
    status: !online ? 'offline' : syncing ? 'syncing' : pending || error ? 'pending' : 'online',
    error,
    lastSyncAt,
  });
  const publish = () => { if (!stopped) changed?.(snapshot()); };
  const ready = store.readPending(scope).then((stored) => {
    if (stopped) return;
    pending = stored;
    publish();
  });

  // Serialize only local writes, so the next edit can be saved while HTTP is in flight.
  function write(action: () => Promise<void>) {
    const result = writes.then(action);
    writes = result.catch(() => {});
    return result;
  }

  async function sync() {
    let attempted = false;
    try {
      await ready;
      if (stopped || !online) return;
      syncing = true;
      publish();
      while (requested && online && !stopped) {
        requested = false;
        await writes;
        if (!online || stopped) break;
        attempted = true;
        const outgoing = pending;
        const user = outgoing ? await saveTextSize(outgoing.value) : await me();
        if (stopped) break;
        if (user.id !== initialUser.id || user.businessId !== initialUser.businessId) {
          throw new Error('La cuenta sincronizada no coincide con la sesión.');
        }
        await write(async () => {
          if (stopped) return;
          if (outgoing) await store.acknowledge(scope, outgoing.id);
          if (stopped) return;
          if (outgoing && pending?.id === outgoing.id) pending = null;
          remoteUser = user;
          lastSyncAt = Date.now();
          error = null;
        });
        // An edit made during the request must be sent in a separate request.
        if (pending) requested = true;
      }
    } catch (failure) {
      if (stopped) return;
      const status = (failure as { status?: unknown } | null)?.status;
      if (status === 401 || status === 403) {
        stopped = true;
        sessionExpired?.(failure);
        return;
      }
      error = 'No se pudo sincronizar. Vuelve a intentarlo al recuperar la conexión.';
      if (!attempted) requested = false;
    } finally {
      syncing = false;
      task = null;
      publish();
      // A reconnect or edit may have arrived before a failed request settled.
      if (requested && online && !stopped) await refresh();
    }
  }

  function refresh(): Promise<void> {
    if (!online || stopped) return Promise.resolve();
    requested = true;
    task ??= Promise.resolve().then(sync);
    return task;
  }

  return {
    initialize: () => ready,
    snapshot,
    setOnline(value: boolean) {
      if (stopped) return;
      if (online === value && !(value && error)) return;
      const reconnected = value && (!online || error !== null);
      online = value;
      if (reconnected) void refresh();
      publish();
    },
    refresh,
    async setTextSize(value: TextSize) {
      await ready;
      await write(async () => {
        if (stopped || value === snapshot().user.textSize) return;
        const operation = { id: `${Date.now()}-${Math.random()}`, value };
        await store.writePending(scope, operation);
        if (stopped) return;
        pending = operation;
        error = null;
        publish();
      });
      if (pending && online && !stopped) void refresh();
    },
    stop() { stopped = true; },
  };
}
