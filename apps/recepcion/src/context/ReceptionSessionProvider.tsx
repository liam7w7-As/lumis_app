import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import * as Network from 'expo-network';
import { receptionApi, RECEPTION_API_URL } from '../lib/api';
import { loadSavedSession, saveSession } from '../lib/sessionStorage';
import { openReceptionSyncStore } from '../lib/sqlite';
import { createReceptionSync, type ReceptionSyncSnapshot } from '../lib/sync';
import type { CreateReceptionUser, ReceptionSession, ReceptionUser, TextSize } from '../lib/types';

export interface ReceptionContextValue {
  loading: boolean;
  online: boolean;
  notice: string | null;
  snapshot: ReceptionSyncSnapshot | null;
  token: string | null;
  login(username: string, password: string): Promise<void>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
  changeTextSize(textSize: TextSize): Promise<void>;
  listUsers(): Promise<ReceptionUser[]>;
  createUser(input: CreateReceptionUser): Promise<ReceptionUser>;
}

const ReceptionContext = createContext<ReceptionContextValue | null>(null);

/** The integrated module receives the already authenticated Lumis identity. */
export function ReceptionSessionBridge({ value, children }: { value: ReceptionContextValue; children: ReactNode }) {
  return <ReceptionContext.Provider value={value}>{children}</ReceptionContext.Provider>;
}
type SyncEngine = ReturnType<typeof createReceptionSync>;
const isOnline = (state: Network.NetworkState) =>
  state.isConnected !== false && state.isInternetReachable !== false;

export function ReceptionSessionProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<ReceptionSyncSnapshot | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [online, setOnline] = useState(true);
  const connected = useRef(true);
  const current = useRef<{ session: ReceptionSession; engine: SyncEngine } | null>(null);
  const revision = useRef(0);
  const sessionWrites = useRef(Promise.resolve());

  const releaseSession = useCallback(() => {
    revision.current++;
    current.current?.engine.stop();
    current.current = null;
  }, []);

  const persistSession = useCallback((session: ReceptionSession | null) => {
    const write = sessionWrites.current.catch(() => {}).then(() => saveSession(session));
    sessionWrites.current = write;
    return write;
  }, []);

  const endSession = useCallback(async (message: string | null) => {
    releaseSession();
    setToken(null);
    setSnapshot(null);
    setNotice(message);
    try {
      await persistSession(null);
    } catch {
      setNotice('No se pudo borrar la sesión guardada de este teléfono.');
    }
  }, [persistSession, releaseSession]);

  const openSession = useCallback(async (session: ReceptionSession, request: number) => {
    if (Date.parse(session.expiresAt) <= Date.now()) throw new Error('La sesión venció. Vuelve a iniciar sesión con internet.');
    const store = await openReceptionSyncStore();
    if (request !== revision.current) return;
    const scope = JSON.stringify([RECEPTION_API_URL, session.user.businessId, session.user.id]);
    let storedProfile = JSON.stringify(session.user);
    const engine = createReceptionSync({
      scope, initialUser: session.user, store,
      me: () => receptionApi.me(session.token),
      saveTextSize: value => receptionApi.saveTextSize(session.token, value),
      changed: next => {
        if (request !== revision.current || current.current?.session.token !== session.token) return;
        const profile = JSON.stringify(next.user);
        if (profile !== storedProfile) {
          storedProfile = profile;
          const updated = { ...session, user: next.user };
          current.current.session = updated;
          void persistSession(updated).catch(() => {
            storedProfile = '';
          });
        }
        setSnapshot(next);
      },
      sessionExpired: () => {
        if (request === revision.current) void endSession('Tu sesión venció o cambió tu acceso. Vuelve a iniciar sesión.');
      },
    });
    await engine.initialize();
    if (request !== revision.current) {
      engine.stop();
      return;
    }
    current.current = { session, engine };
    setToken(session.token);
    setSnapshot(engine.snapshot());
    engine.setOnline(connected.current);
  }, [endSession, persistSession]);

  const refresh = useCallback(async () => {
    const active = current.current;
    if (!active) return;
    if (Date.parse(active.session.expiresAt) <= Date.now()) {
      await endSession('Tu sesión venció. Vuelve a iniciar sesión con internet.');
      return;
    }
    await active.engine.refresh();
  }, [endSession]);

  useEffect(() => {
    const request = ++revision.current;
    let networkEvent = 0;
    let mounted = true;

    const updateNetwork = (state: Network.NetworkState) => {
      connected.current = isOnline(state);
      setOnline(connected.current);
      current.current?.engine.setOnline(connected.current);
    };

    const subscription = Network.addNetworkStateListener(state => {
      networkEvent++;
      updateNetwork(state);
    });
    const checkNetwork = async () => {
      const observed = networkEvent;
      try {
        const state = await Network.getNetworkStateAsync();
        if (mounted && observed === networkEvent) updateNetwork(state);
      } catch {
        // La propia solicitud a la API determina si el servidor responde.
      }
    };
    const onForeground = async () => {
      await checkNetwork();
      if (mounted) await refresh();
    };
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') void onForeground();
    });
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') void onForeground();
    }, 30000);

    void (async () => {
      try {
        const [session] = await Promise.all([loadSavedSession(), checkNetwork()]);
        if (session && revision.current === request) await openSession(session, request);
      } catch {
        if (revision.current === request) setNotice('No se pudo abrir la sesión guardada. Inicia sesión de nuevo.');
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    return () => {
      mounted = false;
      releaseSession();
      subscription.remove();
      foreground.remove();
      clearInterval(interval);
    };
  }, [openSession, refresh, releaseSession]);

  const login = async (username: string, password: string) => {
    const request = ++revision.current;
    setNotice(null);
    const session = await receptionApi.login(username, password);
    if (request !== revision.current) return;
    await persistSession(session);
    try {
      await openSession(session, request);
    } catch (error) {
      if (request === revision.current) await endSession(null);
      throw error;
    }
  };

  const teamToken = useCallback(() => {
    const active = current.current;
    if (!active || active.engine.snapshot().user.role !== 'admin') {
      throw new Error('Solo el administrador puede gestionar usuarios.');
    }
    return active.session.token;
  }, []);
  const listUsers = useCallback(async () => receptionApi.listUsers(teamToken()), [teamToken]);
  const createUser = useCallback(async (input: CreateReceptionUser) => (
    receptionApi.createUser(teamToken(), input)
  ), [teamToken]);

  return <ReceptionContext.Provider value={{
    loading, online, notice, snapshot, token, login, refresh,
    logout: () => endSession(null),
    changeTextSize: async size => { await current.current?.engine.setTextSize(size); },
    listUsers, createUser,
  }}>{children}</ReceptionContext.Provider>;
}

export function useReceptionSession() {
  const context = useContext(ReceptionContext);
  if (!context) throw new Error('La sesión de Recepción necesita su proveedor.');
  return context;
}
