import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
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

interface CatalogContextValue extends CatalogSyncSnapshot {
  preview: CatalogPdfDocument | null;
  setPreview(document: CatalogPdfDocument | null): void;
  refresh(): Promise<void>;
  enqueue(operation: CatalogOperation): Promise<void>;
  addUnit(name: string): Promise<void>;
  loadPhoto(productId: string, version: string): Promise<string | null>;
}

const CatalogContext = createContext<CatalogContextValue | null>(null);
const initial: CatalogSyncSnapshot = {
  catalog: emptyCatalog(),
  ready: false, pendingCount: 0, syncing: false, lastSyncAt: null, error: null,
};

function ScopedCatalogProvider({ children, token, scope, role }: {
  children: ReactNode;
  token: string;
  scope: string;
  role: ReceptionUser['role'];
}) {
  const { online, refresh: refreshSession, snapshot: session } = useReceptionSession();
  const [snapshot, setSnapshot] = useState(initial);
  const [preview, setPreview] = useState<CatalogPdfDocument | null>(null);
  const [openAttempt, setOpenAttempt] = useState(0);
  const engine = useRef<CatalogEngine | null>(null);
  const connected = useRef(online);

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
          scope, store, ...receptionCatalogApi(token, role), changed: setSnapshot,
          accessChanged: () => { void refreshSession(); },
        });
        engine.current = sync;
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
  }, [openAttempt, refreshSession, role, scope, token]);

  const profileSyncedAt = session?.lastSyncAt;
  useEffect(() => {
    if (profileSyncedAt) void engine.current?.refresh();
  }, [profileSyncedAt]);

  const refresh = useCallback(async () => {
    if (engine.current) await engine.current.refresh();
    else setOpenAttempt(value => value + 1);
  }, []);
  const enqueue = useCallback(async (operation: CatalogOperation) => {
    if (role !== 'admin' && (operation.kind !== 'set-art' || operation.done !== true)) {
      throw new Error('Solo el administrador puede modificar esos datos del catálogo.');
    }
    if (!engine.current) throw new Error('No se pudo abrir el catálogo guardado de este teléfono.');
    const queued = operation.kind === 'save-product' && operation.firstLot && !operation.createdOn
      ? { ...operation, createdOn: localCatalogDay() } : operation;
    await engine.current.enqueue(queued);
  }, [role]);
  const loadPhoto = useCallback((productId: string, version: string) => (
    engine.current?.loadPhoto(productId, version) ?? Promise.resolve(null)
  ), []);
  const addUnit = useCallback(async (name: string) => {
    if (!validCatalogUnit(name)) throw new Error('Escribe una unidad de hasta 20 caracteres, sin saltos de línea.');
    await enqueue({ id: createCatalogId(), kind: 'save-unit', name: cleanCatalogUnit(name) });
  }, [enqueue]);

  return <CatalogContext.Provider value={{ ...snapshot, preview, setPreview, refresh, enqueue, addUnit, loadPhoto }}>
    {children}
  </CatalogContext.Provider>;
}

export function ReceptionCatalogProvider({ children }: { children: ReactNode }) {
  const { snapshot, token } = useReceptionSession();
  if (!snapshot || !token) return children;
  const { id, businessId, role } = snapshot.user;
  const scope = JSON.stringify([RECEPTION_API_URL, businessId, id, role]);
  return <ScopedCatalogProvider key={scope} token={token} scope={scope} role={role}>
    {children}
  </ScopedCatalogProvider>;
}

export function useReceptionCatalog() {
  const context = useContext(CatalogContext);
  if (!context) throw new Error('El catálogo de Recepción necesita una sesión activa.');
  return context;
}
