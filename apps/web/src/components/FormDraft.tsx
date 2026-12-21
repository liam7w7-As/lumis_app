import { useMemo, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { usePathname } from 'expo-router';
import { createFormDraft, checkedDraft, draftKey } from '../lib/formDrafts';
import { Icon } from './Icon';
import { useFeedback } from './Feedback';

export function useFormDraft<T extends object>(form: string, initial: () => T, enabled = true) {
  const { user } = useWorkspace();
  const path = usePathname();
  const key = draftKey(user.businessId, user.id, form + ':' + path);
  const store = useMemo(() => {
    const empty = initial();
    let storage = null;
    try { if (enabled && typeof window !== 'undefined') storage = window.localStorage; } catch { /* Report on the first attempted write. */ }
    if (!enabled) storage = { getItem: () => null, setItem() {}, removeItem() {} };
    return createFormDraft(key, () => empty, storage, value => checkedDraft(value, empty));
    // A form is rehydrated once per account and form, never when its initial props change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const setValue: Dispatch<SetStateAction<T>> = store.update;
  return [state.value, setValue, { ...state, clear: store.clear, retry: store.retry, operation: store.operation }] as const;
}

export function draftField<T, K extends keyof T>(value: T, setValue: Dispatch<SetStateAction<T>>, key: K): [T[K], Dispatch<SetStateAction<T[K]>>] {
  return [value[key], action => setValue(previous => ({ ...previous, [key]: typeof action === 'function' ? (action as (v: T[K]) => T[K])(previous[key]) : action }))];
}

export function FormDraftStatus({ draft, disabled = false }: { draft: { saved: boolean; dirty: boolean; error: string; clear(): void; retry(): void }; disabled?: boolean }) {
  const feedback = useFeedback();
  return <>{draft.dirty && <div className="draft-actions">
    <span className={'draft-dot' + (draft.saved ? ' saved' : '')} role="status" aria-label={draft.saved ? 'Borrador guardado en este navegador' : 'Borrador pendiente de guardar'} />
    <button type="button" className="icon-button" disabled={disabled} aria-label="Descartar borrador" title="Descartar borrador" onClick={() => feedback.show({ title: '¿Descartar el borrador?', message: 'Se borrarán los datos que has preparado en este formulario.', actionLabel: 'Descartar', action: async () => draft.clear() })}><Icon name="trash" /></button>
  </div>}{draft.error && <p className="field-error" role="alert">{draft.error} <button type="button" className="text-button" onClick={draft.retry}>Reintentar</button></p>}</>;
}
