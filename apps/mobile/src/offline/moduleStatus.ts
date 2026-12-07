import type { Status } from './types';

export interface ModuleSyncStatus {
  key: 'reception' | 'catalog';
  label: string;
  enabled: boolean;
  pendingCount: number;
  syncing: boolean;
  error: string | null;
  lastSyncAt: number | null;
}

/** Only the current account's accessible module snapshots may contribute to the badge. */
export function combineSyncStatus(commercial: Status, modules: readonly ModuleSyncStatus[]): Status {
  const active = modules.filter(module => module.enabled);
  const failures = active.filter(module => module.error && !module.syncing);
  return {
    ...commercial,
    pending: commercial.pending + active.reduce((total, module) => total + module.pendingCount, 0),
    syncing: commercial.syncing || active.some(module => module.syncing),
    errors: commercial.errors + (commercial.online ? failures.length : 0),
    message: commercial.message || (commercial.online ? failures[0]?.error ?? undefined : undefined),
  };
}

/** A failed retry must not prevent the other independent queues from resuming. */
export async function retrySyncModules(operations: readonly (() => Promise<unknown>)[]) {
  const results = await Promise.allSettled(operations.map(async operation => operation()));
  const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failure) throw failure.reason;
}
