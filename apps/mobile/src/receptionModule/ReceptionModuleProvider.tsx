import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useAuth } from '../context/AuthContext';
import { useBusiness } from '../context/BusinessContext';
import { useLicense } from '../context/LicenseContext';
import { requestOnline } from '../lib/api';
import { API_URL, IS_NOVALED } from '../lib/backend';
import { createReceptionModuleClient, type ReceptionModuleAccess, type ReceptionModuleMember, type ReceptionTextSize } from './client';
import { asReadOnly, createReceptionModuleSession, moduleCacheKey, type ModuleIdentity, type ModuleSnapshot } from './session';

interface ReceptionModuleValue extends ModuleSnapshot {
  refresh: () => Promise<void>;
  setTextSize: (size: ReceptionTextSize) => Promise<void>;
  members: () => Promise<ReceptionModuleMember[]>;
  setAccess: (accountId: number, access: ReceptionModuleAccess) => Promise<ReceptionModuleMember[]>;
}
const unavailable: ReceptionModuleValue = {
  ready: true, status: 'unavailable', session: null, error: '', refresh: async () => {},
  setTextSize: async () => {}, members: async () => [], setAccess: async () => [],
};
const Context = createContext<ReceptionModuleValue>(unavailable);
// A profile contains no credential. Serialize native storage across remounts of the same account.
const disk = new Map<string, Promise<unknown>>();
function serialized<T>(key: string, work: () => Promise<T>): Promise<T> {
  const operation = (disk.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
  disk.set(key, operation);
  void operation.finally(() => { if (disk.get(key) === operation) disk.delete(key); }).catch(() => {});
  return operation;
}

export function ReceptionModuleProvider({ children }: { children: ReactNode }) {
  const { token, user } = useAuth();
  // Novaled retains its own backend and authentication domain.
  if (IS_NOVALED || !token || !user) return <Context.Provider value={unavailable}>{children}</Context.Provider>;
  return <ReceptionModuleSession key={JSON.stringify([token, user.id, user.businessId, user.role])}
    token={token} accountId={user.id} businessId={user.businessId} role={user.role}>{children}</ReceptionModuleSession>;
}

function ReceptionModuleSession({ children, token, accountId, businessId, role }: {
  children: ReactNode; token: string; accountId: number; businessId: number; role: 'admin' | 'seller';
}) {
  const { user } = useAuth();
  const { business } = useBusiness();
  const { license } = useLicense();
  const active = useRef(true);
  const client = useMemo(() => createReceptionModuleClient(requestOnline, token), [token]);
  const store = useMemo(() => {
    const identity: ModuleIdentity = { apiUrl: API_URL, accountId, businessId, role };
    const key = moduleCacheKey(identity);
    return createReceptionModuleSession(identity, {
      fetchSession: client.session,
      read: () => serialized(key, () => SecureStore.getItemAsync(key)),
      write: value => serialized(key, () => SecureStore.setItemAsync(key, value)),
      remove: () => serialized(key, () => SecureStore.deleteItemAsync(key)),
    });
  }, [client, accountId, businessId, role]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => {
    active.current = true;
    store.resume();
    void store.refresh();
    const interval = setInterval(() => { if (AppState.currentState === 'active') void store.refresh(); }, 30000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void store.refresh(); });
    return () => { active.current = false; clearInterval(interval); subscription.remove(); store.dispose(); };
  }, [store]);
  useEffect(() => {
    if (!snapshot.session) return;
    const deadlines = [Date.parse(snapshot.session.expiresAt)];
    if (!snapshot.session.readOnly && snapshot.session.license.plan !== 'free' && snapshot.session.license.expiresAt)
      deadlines.push(Date.parse(snapshot.session.license.expiresAt));
    const timer = setTimeout(store.checkExpiry, Math.max(0, Math.min(2147483647, Math.min(...deadlines) - Date.now())));
    return () => clearTimeout(timer);
  }, [store, snapshot.session]);

  const value = useMemo<ReceptionModuleValue>(() => {
    let session = snapshot.session;
    if (session) {
      // Configuration continues to belong to Lumis; this module never forks its branding or theme.
      session = { ...session, themeMode: user?.themeMode ?? session.themeMode,
        business: business?.id === businessId ? {
          id: business.id, nombre: business.nombre, color_primario: business.color_primario, moneda: business.moneda,
          logo_url: business.logo_url, sello_url: business.sello_url,
        } : session.business };
      if (license?.readOnly) session = asReadOnly(session);
    }
    return {
      ...snapshot, session, refresh: store.refresh,
      setTextSize: async size => {
        await client.preferences(size);
        if (active.current) await store.refresh();
      },
      members: async () => { const users = await client.members(); return active.current ? users : []; },
      setAccess: async (id, access) => { const users = await client.access(id, access); return active.current ? users : []; },
    };
  }, [snapshot, store, client, user?.themeMode, business, businessId, license?.readOnly]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useReceptionModule = () => useContext(Context);
