import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import * as Network from 'expo-network';
import { useAuth } from '../context/AuthContext';
import { useLicense } from '../context/LicenseContext';
import { API_URL, IS_NOVALED } from '../lib/backend';
import { requestOnline, type User } from '../lib/api';
import { openSupplierCatalogStore } from './store';
import { createSupplierCatalogSync, initialSupplierCatalogState, type SupplierCatalogSyncSnapshot } from './sync';
import { supplierCatalogScope, type SupplierCatalogOperation } from './model';
import { createSupplierCatalogClient } from './client';

export interface SupplierCatalogContextValue extends SupplierCatalogSyncSnapshot {
  canManage: boolean;
  readOnly: boolean;
  enqueue(operation: SupplierCatalogOperation, scanDraftKey?: string): Promise<void>;
  enqueueBatch(operations: SupplierCatalogOperation[], scanDraftKey?: string): Promise<void>;
  refresh(): Promise<void>;
  discardOperation(id: string): Promise<void>;
}
const unavailable = async () => { throw new Error('Espera a que se abra el catálogo de proveedores.'); };
const fallback: SupplierCatalogContextValue = { ...initialSupplierCatalogState(), canManage: false, readOnly: true,
  enqueue: unavailable, enqueueBatch: unavailable, refresh: async () => {}, discardOperation: unavailable };
const Context = createContext<SupplierCatalogContextValue>(fallback);
type CatalogEngine = ReturnType<typeof createSupplierCatalogSync>;
type ScopedEngine = { identity: string; engine: CatalogEngine };

function CatalogController({ scope, identity, token, businessId, role, online, writable, changed, accessChanged, engineRef }: {
  scope: string; identity: string; token: string; businessId: number; role: 'admin' | 'seller'; online: boolean; writable: boolean;
  changed(scope: string, value: SupplierCatalogSyncSnapshot): void;
  accessChanged(error: unknown): void;
  engineRef: { current: ScopedEngine | null };
}) {
  const client = useMemo(() => createSupplierCatalogClient(requestOnline, token, businessId, role), [token, businessId, role]);
  const connected = useRef(online), allowed = useRef(writable);
  useLayoutEffect(() => {
    connected.current = online; allowed.current = writable;
    if (engineRef.current?.identity === identity) engineRef.current.engine.setWritable(writable);
  }, [online, writable, engineRef, identity]);
  useEffect(() => { if (engineRef.current?.identity === identity) engineRef.current.engine.setOnline(online); }, [engineRef, identity, online]);
  useEffect(() => {
    let active = true;
    let owned: ReturnType<typeof createSupplierCatalogSync> | null = null;
    void (async () => {
      try {
        const store = await openSupplierCatalogStore();
        if (!active) return;
        owned = createSupplierCatalogSync({ scope, store, ...client,
          changed: next => { if (active) changed(scope, next); },
          accessChanged: error => { if (active) accessChanged(error); },
        });
        engineRef.current = { identity, engine: owned };
        owned.setWritable(allowed.current);
        await owned.initialize();
        if (active) owned.setOnline(connected.current);
      } catch {
        if (active) changed(scope, { ...initialSupplierCatalogState(), error: 'No se pudo abrir el catálogo guardado de proveedores.' });
      }
    })();
    const refresh = () => { if (engineRef.current?.identity === identity) void engineRef.current.engine.refresh(); };
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    const interval = setInterval(() => { if (AppState.currentState === 'active') refresh(); }, 30000);
    return () => { active = false; owned?.stop(); if (engineRef.current?.engine === owned) engineRef.current = null; foreground.remove(); clearInterval(interval); };
  }, [scope, identity, client, changed, accessChanged, engineRef]);
  return null;
}

/** Stable provider hierarchy keeps unrelated quotation/sale forms mounted. */
export function SupplierCatalogProvider({ children }: { children: ReactNode }) {
  const { token, user, updateUser } = useAuth();
  const { license, refresh: refreshLicense } = useLicense();
  const network = Network.useNetworkState();
  const scope = !IS_NOVALED && token && user ? supplierCatalogScope(API_URL, user.businessId, user.id, user.role) : '';
  const online = network.isConnected !== false && network.isInternetReachable !== false;
  const writable = user?.role === 'admin' && license?.readOnly === false;
  const engine = useRef<ScopedEngine | null>(null);
  const owner = scope + ':' + token;
  const identity = useRef(owner);
  const writeAccess = useRef(writable);
  useLayoutEffect(() => { identity.current = owner; writeAccess.current = writable; }, [owner, writable]);
  const [stored, setStored] = useState<{ scope: string; value: SupplierCatalogSyncSnapshot } | null>(null);
  const [openAttempt, setOpenAttempt] = useState(0);
  const state = stored?.scope === scope && scope ? stored.value : fallback;
  const changed = useCallback((key: string, value: SupplierCatalogSyncSnapshot) => { setStored({ scope: key, value }); }, []);
  const accessChanged = useCallback((error: unknown) => {
    const failure = error as { code?: string };
    if (/^(LICENSE_|PLAN_|USER_LIMIT)/.test(failure.code ?? '')) { void refreshLicense(); return; }
    if (!token) return;
    void requestOnline<{ user: User }>('/api/auth/me', { token }).then(response => {
      if (identity.current === owner) updateUser(response.data.user);
    }).catch(() => {});
  }, [refreshLicense, token, owner, updateUser]);
  const value = useMemo<SupplierCatalogContextValue>(() => ({ ...state,
    canManage: writable && state.ready && !state.blockedOperationId,
    readOnly: !writable || !state.ready || !!state.blockedOperationId,
    enqueue: async (operation, scanDraftKey) => {
      if (identity.current !== owner || engine.current?.identity !== owner) throw new Error('Tu sesión cambió. Vuelve a abrir el catálogo.');
      if (!writable || !writeAccess.current) throw new Error('Tu acceso actual es de consulta. No se guardó el cambio.');
      await engine.current.engine.enqueue(operation, scanDraftKey);
    },
    enqueueBatch: async (operations, scanDraftKey) => {
      if (identity.current !== owner || engine.current?.identity !== owner) throw new Error('Tu sesión cambió. Vuelve a abrir el catálogo.');
      if (!writable || !writeAccess.current) throw new Error('Tu acceso actual es de consulta. No se guardó el cambio.');
      await engine.current.engine.enqueueBatch(operations, scanDraftKey);
    },
    refresh: async () => {
      if (identity.current !== owner) return;
      if (!state.ready) setOpenAttempt(value => value + 1);
      else if (engine.current?.identity === owner) await engine.current.engine.refresh();
    },
    discardOperation: async id => {
      if (identity.current !== owner || engine.current?.identity !== owner) throw new Error('Tu sesión cambió. Vuelve a abrir el catálogo.');
      if (user?.role !== 'admin') throw new Error('Tu acceso no permite revisar este cambio.');
      await engine.current.engine.discardOperation(id);
    },
  }), [state, writable, user?.role, owner]);
  return <Context.Provider value={value}>
    {children}
    {scope && token && user && <CatalogController key={owner + openAttempt} scope={scope} identity={owner} token={token} businessId={user.businessId}
      role={user.role} online={online} writable={writable} changed={changed} accessChanged={accessChanged} engineRef={engine} />}
  </Context.Provider>;
}

export const useSupplierCatalog = () => useContext(Context);
