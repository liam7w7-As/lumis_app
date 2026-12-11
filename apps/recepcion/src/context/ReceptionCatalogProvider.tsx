import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { receptionCatalogApi, RECEPTION_API_URL } from '../lib/api';
import { localCatalogDay } from '../lib/catalogDate';
import { createCatalogId } from '../lib/catalogId';
import { cleanCatalogUnit, validCatalogUnit } from '../lib/catalogUnits';
import type { CatalogPdfDocument } from '../lib/catalogPdfFile';
import { openCatalogStore } from '../lib/catalogStore';
import { createCatalogSync, emptyCatalog, type CatalogSyncSnapshot } from '../lib/catalogSync';
import type { CatalogOperation } from '../lib/catalogTypes';
import type { ReceptionUser } from '../lib/types';
import { useReceptionSession } from './ReceptionSessionProvider';

type CatalogEngine = ReturnType<typeof createCatalogSync>;

export interface ReceptionCatalogRuntime {
  scope: string;
  transport: ReturnType<typeof receptionCatalogApi>;
  writable: boolean;
  canEnqueue(operation: CatalogOperation): boolean;
  shouldRevokeAccess(failure: unknown): boolean;
}

interface CatalogContextValue extends CatalogSyncSnapshot {
  preview: CatalogPdfDocument | null;
  setPreview(document: CatalogPdfDocument | null): void;
  refresh(): Promise<void>;
  enqueue(operation: CatalogOperation): Promise<void>;
  addUnit(name: string): Promise<void>;
  loadPhoto(productId: string, version: string, index?: number): Promise<string | null>;
}

const CatalogContext = createContext<CatalogContextValue | null>(null);
const initial: CatalogSyncSnapshot = {
  catalog: emptyCatalog(),
  ready: false, pendingCount: 0, syncing: false, lastSyncAt: null, error: null,
};

function ScopedCatalogController({ token, scope, role, runtime, changed }: {
  token: string;
  scope: string;
  role: ReceptionUser['role'];
  runtime?: ReceptionCatalogRuntime;
  changed(scope: string, value: CatalogContextValue): void;
}) {
  const { online, refresh: refreshSession, snapshot: session } = useReceptionSession();
  const [snapshot, setSnapshot] = useState(initial);
  const [preview, setPreview] = useState<CatalogPdfDocument | null>(null);
  const [openAttempt, setOpenAttempt] = useState(0);
  const engine = useRef<CatalogEngine | null>(null);
  const connected = useRef(online);
  const policy = useRef(runtime);
  useLayoutEffect(() => { policy.current = runtime; }, [runtime]);
  const transport = runtime?.transport;
  const revokePolicy = runtime?.shouldRevokeAccess;

  useLayoutEffect(() => { engine.current?.setWritable(runtime?.writable ?? true); }, [runtime?.writable]);

  useEffect(() => {
    connected.current = online;
    engine.current?.setOnline(online);
  }, [online]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const store = await openCatalogStore();
        if (!active) return;
        const sync = createCatalogSync({
          scope, store, ...(transport ?? receptionCatalogApi(token, role)),
          changed: next => { if (active) setSnapshot(next); },
          accessChanged: () => { void refreshSession(); },
          ...(revokePolicy ? { shouldRevokeAccess: revokePolicy } : {}),
        });
        engine.current = sync;
        sync.setWritable(policy.current?.writable ?? true);
        await sync.initialize();
        if (active) sync.setOnline(connected.current);
      } catch {
        if (!active) return;
        engine.current?.stop();
        engine.current = null;
        setSnapshot({ ...initial, error: 'No se pudo abrir el catálogo guardado de este teléfono.' });
      }
    })();
    return () => {
      active = false;
      engine.current?.stop();
      engine.current = null;
    };
  }, [openAttempt, refreshSession, role, transport, revokePolicy, scope, token]);

  // Integrated profiles are refreshed by Lumis even while this module is closed.
  useEffect(() => { if (runtime && online) void engine.current?.refresh(); }, [runtime, online]);

  const profileSyncedAt = session?.lastSyncAt;
  useEffect(() => {
    if (profileSyncedAt) void engine.current?.refresh();
  }, [profileSyncedAt]);

  const refresh = useCallback(async () => {
    if (engine.current) await engine.current.refresh();
    else setOpenAttempt(value => value + 1);
  }, []);
  const enqueue = useCallback(async (operation: CatalogOperation) => {
    if (policy.current && !policy.current.canEnqueue(operation)) {
      throw new Error('Tu acceso actual es de consulta. No se guardó ningún cambio.');
    }
    if (role !== 'admin' && (operation.kind !== 'set-art' || operation.done !== true)) {
      throw new Error('Solo el administrador puede modificar esos datos del catálogo.');
    }
    if (!engine.current) throw new Error('No se pudo abrir el catálogo guardado de este teléfono.');
    const queued = operation.kind === 'save-product' && operation.firstLot && !operation.createdOn
      ? { ...operation, createdOn: localCatalogDay() } : operation;
    await engine.current.enqueue(queued);
  }, [role]);
  const loadPhoto = useCallback((productId: string, version: string, index?: number) => (
    engine.current?.loadPhoto(productId, version, index) ?? Promise.resolve(null)
  ), []);
  const addUnit = useCallback(async (name: string) => {
    if (!validCatalogUnit(name)) throw new Error('Escribe una unidad de hasta 20 caracteres, sin saltos de línea.');
    await enqueue({ id: createCatalogId(), kind: 'save-unit', name: cleanCatalogUnit(name) });
  }, [enqueue]);

  const value = useMemo(() => ({ ...snapshot, preview, setPreview, refresh, enqueue, addUnit, loadPhoto }),
    [snapshot, preview, refresh, enqueue, addUnit, loadPhoto]);
  useEffect(() => { changed(scope, value); }, [changed, scope, value]);
  return null;
}

const waiting: CatalogContextValue = {
  ...initial, preview: null, setPreview: () => {}, refresh: async () => {}, loadPhoto: async () => null,
  enqueue: async () => { throw new Error('Espera a que se abra el catálogo de Recepción.'); },
  addUnit: async () => { throw new Error('Espera a que se abra el catálogo de Recepción.'); },
};

export function ReceptionCatalogProvider({ children, runtime }: { children: ReactNode; runtime?: ReceptionCatalogRuntime }) {
  const { snapshot, token } = useReceptionSession();
  const identity = snapshot?.user;
  const scope = identity && token ? runtime?.scope ?? JSON.stringify([RECEPTION_API_URL, identity.businessId, identity.id, identity.role]) : '';
  const [current, setCurrent] = useState<{ scope: string; value: CatalogContextValue } | null>(null);
  const changed = useCallback((key: string, value: CatalogContextValue) => { setCurrent({ scope: key, value }); }, []);
  // Keep the navigator in one stable place while identities/permissions change.
  return <CatalogContext.Provider value={scope && current?.scope === scope ? current.value : waiting}>
    {children}
    {scope && token && identity && <ScopedCatalogController key={scope + token} token={token} scope={scope}
      role={identity.role} runtime={runtime} changed={changed} />}
  </CatalogContext.Provider>;
}

export function useReceptionCatalog() {
  const context = useContext(CatalogContext);
  if (!context) throw new Error('El catálogo de Recepción necesita una sesión activa.');
  return context;
}
