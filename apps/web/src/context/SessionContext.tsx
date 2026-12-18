import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { webApi } from '../lib/api';
import { createSessionStore } from '../lib/sessionStore';

const Context = createContext<(ReturnType<typeof createSessionStore> & { state: ReturnType<ReturnType<typeof createSessionStore>['getSnapshot']> }) | null>(null);
export function SessionProvider({ children }: { children: ReactNode }) {
  const store = useMemo(() => createSessionStore(webApi), []);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => {
    store.resume();
    const unsubscribe = webApi.subscribeErrors(error => {
      if (error.status === 401) store.expire();
      else if (error.code === 'SESSION_CHANGED') store.sessionChanged();
    });
    void store.refresh();
    const refresh = () => { if (!document.hidden) void store.refresh(); };
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('lumis-web-session');
    if (channel) channel.onmessage = () => store.sessionChanged();
    window.addEventListener('focus', refresh); window.addEventListener('online', refresh); document.addEventListener('visibilitychange', refresh);
    const timer = setInterval(refresh, 60000);
    return () => { unsubscribe(); channel?.close(); clearInterval(timer); window.removeEventListener('focus', refresh); window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh); store.dispose(); };
  }, [store]);
  return <Context.Provider value={{ ...store, state }}>{children}</Context.Provider>;
}
export function useSession() { const value = useContext(Context); if (!value) throw Error('SessionProvider is required'); return value; }
export function broadcastSession() {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel('lumis-web-session'); channel.postMessage('changed'); channel.close();
}
