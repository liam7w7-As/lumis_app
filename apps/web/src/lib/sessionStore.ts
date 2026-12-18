import { WebApiError, type createWebApi } from './api';
import { checkedUser, type User } from './models';

export type SessionState = { status: 'loading' | 'guest' | 'ready' | 'unavailable'; user: User | null; error: string | null; busy: boolean };
export function createSessionStore(api: ReturnType<typeof createWebApi>) {
  let state: SessionState = { status: 'loading', user: null, error: null, busy: false };
  let revision = 0, active = true;
  let controller: AbortController | null = null, flight: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: SessionState) => { if (active) { state = next; listeners.forEach(listener => listener()); } };
  const start = (accountId: number | null) => {
    revision++; controller?.abort(); controller = new AbortController(); flight = null; api.changeSession(accountId);
    return { id: revision, signal: controller.signal };
  };
  const expire = () => {
    const hadSession = !!state.user;
    start(null); publish({ status: 'guest', user: null, busy: false, error: hadSession ? 'Tu sesión terminó. Inicia sesión nuevamente.' : null });
  };
  const refresh = (): Promise<void> => {
    if (!active || state.busy) return Promise.resolve();
    if (flight) return flight;
    const request = { id: revision, controller: new AbortController() };
    controller = request.controller;
    const current = () => active && request.id === revision && !request.controller.signal.aborted;
    const operation = (async () => {
      try {
        const { data } = await api.request<{ user: User }>('/api/auth/me', { signal: request.controller.signal });
        if (!current()) return;
        const user = checkedUser(data.user);
        if (state.user?.id !== user.id || state.user?.businessId !== user.businessId || state.user?.role !== user.role) api.changeSession(user.id);
        publish({ status: 'ready', user, error: null, busy: false });
      } catch (error) {
        if (!current()) return;
        if (error instanceof WebApiError && error.status === 401) { expire(); return; }
        publish({ ...state, status: state.user ? 'ready' : 'unavailable', busy: false,
          error: error instanceof Error ? error.message : 'No se pudo comprobar tu sesión.' });
      }
    })().finally(() => { if (flight === operation) flight = null; });
    flight = operation; return operation;
  };
  const authenticate = async (kind: 'login' | 'register', body: object) => {
    if (state.busy) return;
    const request = start(null);
    publish({ status: 'guest', user: null, error: null, busy: true });
    try {
      const { data } = await api.request<{ user: User }>('/api/auth/' + kind, { method: 'POST', body, signal: request.signal });
      if (!active || request.id !== revision) return;
      const user = checkedUser(data.user); api.changeSession(user.id);
      publish({ status: 'ready', user, busy: false, error: null });
    } catch (error) {
      if (active && request.id === revision) publish({ status: 'guest', user: null, busy: false, error: error instanceof Error ? error.message : 'No se pudo iniciar sesión.' });
      throw error;
    }
  };
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh, expire,
    login: (username: string, password: string, remember: boolean) => authenticate('login', { username: username.trim(), password, remember }),
    register: (name: string, username: string, password: string) => authenticate('register', { name: name.trim(), username: username.trim(), password, remember: true }),
    async logout() {
      if (state.busy) return;
      const previous = state;
      const request = start(state.user?.id ?? null); publish({ ...state, busy: true });
      try {
        await api.request('/api/auth/logout', { method: 'POST', body: {}, signal: request.signal });
        if (active && request.id === revision) { start(null); publish({ status: 'guest', user: null, error: null, busy: false }); }
      } catch (error) {
        if (active && request.id === revision) publish({ ...previous, busy: false });
        throw error;
      }
    },
    sessionChanged() { start(null); publish({ status: 'loading', user: null, busy: false, error: null }); void refresh(); },
    resume() { active = true; },
    dispose() { active = false; revision++; controller?.abort(); flight = null; },
  };
}
