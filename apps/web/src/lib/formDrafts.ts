import type { SetStateAction } from 'react';

export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export function draftKey(businessId: number, userId: number, form: string) {
  return `lumis.web.form.v1.${businessId}.${userId}.${encodeURIComponent(form)}`;
}
export function createFormDraft<T>(key: string, initial: () => T, storage: DraftStorage | null,
  parse: (value: unknown) => T) {
  const empty = initial();
  let operations: Record<string, string> = {};
  let snapshot = { value: empty, saved: false, restored: false, error: '', id: '', dirty: false };
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<typeof snapshot>) => {
    snapshot = { ...snapshot, ...patch }; listeners.forEach(listener => listener());
  };
  const freshId = () => crypto.randomUUID();
  // The browser origin and the authenticated account each have their own drafts.
  try {
    const raw = storage?.getItem(key);
    if (raw) {
      const record = JSON.parse(raw);
      if (record.version !== 1 || typeof record.id !== 'string' || !/^[\da-f-]{36}$/i.test(record.id)) throw Error('Invalid draft');
      snapshot = { ...snapshot, value: parse(record.value), id: record.id, saved: true, restored: true, dirty: true };
      if (record.operations && typeof record.operations === 'object') operations = Object.fromEntries(Object.entries(record.operations).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && /^[\da-f-]{36}$/i.test(entry[1])));
    }
  } catch { snapshot = { ...snapshot, error: 'No se pudo recuperar el borrador de este navegador.' }; }
  const save = () => {
    try {
      if (!storage) throw Error('Storage unavailable');
      storage.setItem(key, JSON.stringify({ version: 1, id: snapshot.id, value: snapshot.value, operations }));
      publish({ saved: true, error: '' });
    } catch { publish({ saved: false, error: 'No se pudo guardar el borrador en este navegador. Mantén esta página abierta y vuelve a intentarlo.' }); }
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    update(action: SetStateAction<T>) {
      const value = typeof action === 'function' ? (action as (previous: T) => T)(snapshot.value) : action;
      publish({ value, id: snapshot.id || freshId(), saved: false, dirty: true });
      save();
    },
    retry: save,
    operation(path: string, body: unknown) {
      const fingerprint = JSON.stringify([path, body]);
      if (!operations[fingerprint]) {
        operations[fingerprint] = freshId();
        if (!snapshot.id) publish({ id: freshId(), dirty: true });
        save();
      }
      return operations[fingerprint];
    },
    clear() {
      try {
        if (storage) storage.removeItem(key);
        operations = {};
        publish({ value: initial(), id: '', saved: false, restored: false, error: '', dirty: false });
      } catch { publish({ error: 'No se pudo eliminar el borrador de este navegador.' }); }
    },
  };
}

export function checkedDraft<T extends object>(value: unknown, defaults: T): T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid draft');
  const record = value as Record<string, unknown>;
  for (const [key, fallback] of Object.entries(defaults)) {
    const field = record[key];
    if (!(key in record) || (fallback !== null && (Array.isArray(fallback) ? !Array.isArray(field) : typeof field !== typeof fallback))) throw Error('Invalid draft');
  }
  return value as T;
}
