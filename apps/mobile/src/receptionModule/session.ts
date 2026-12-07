import type { ReceptionModuleSession } from './client';

export interface ModuleIdentity { apiUrl: string; accountId: number; businessId: number; role: 'admin' | 'seller' }
export type ModuleStatus = 'loading' | 'online' | 'offline' | 'denied' | 'expired' | 'unavailable';
export interface ModuleSnapshot { ready: boolean; status: ModuleStatus; session: ReceptionModuleSession | null; error: string }
const identityKey = (identity: ModuleIdentity) => JSON.stringify(['lumis-reception', 1, identity.apiUrl.replace(/\/+$/, ''), identity.businessId, identity.accountId, identity.role]);

/** Full identity also lives inside the cache, so a storage-key collision cannot grant access. */
export function moduleCacheKey(identity: ModuleIdentity) {
  let hash = 2166136261;
  for (const character of identityKey(identity)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return 'lumis_reception_session_v1_' + (hash >>> 0).toString(16);
}

/** A Reception member ID is a separate namespace from the Lumis account ID. */
export function moduleCatalogScope(identity: ModuleIdentity, session: ReceptionModuleSession) {
  return JSON.stringify([identityKey(identity), session.memberId, session.role]);
}

export function asReadOnly(session: ReceptionModuleSession): ReceptionModuleSession {
  // Identity management remains available to administrators even after a license expires.
  return { ...session, readOnly: true, permissions: { ...session.permissions, writeCatalog: false, markArt: false, scan: false } };
}

function validSession(value: unknown, identity: ModuleIdentity): value is ReceptionModuleSession {
  if (!value || typeof value !== 'object') return false;
  const session = value as ReceptionModuleSession;
  const positiveId = (id: number) => Number.isSafeInteger(id) && id > 0;
  return session.version === 1 && session.source === 'lumis' && session.accountId === identity.accountId
    && session.businessId === identity.businessId && positiveId(session.memberId)
    && session.business?.id === identity.businessId && session.user?.role === identity.role
    && (identity.role === 'admin' ? session.role === 'admin' : ['viewer', 'designer'].includes(session.role))
    && typeof session.business.nombre === 'string' && typeof session.business.color_primario === 'string'
    && typeof session.business.moneda === 'string' && (session.business.logo_url === null || typeof session.business.logo_url === 'string')
    && (session.business.sello_url === null || typeof session.business.sello_url === 'string')
    && typeof session.user.name === 'string' && typeof session.user.username === 'string'
    && ['small', 'normal', 'large', 'very-large', 'huge'].includes(session.textSize)
    && ['system', 'light', 'dark'].includes(session.themeMode)
    && typeof session.readOnly === 'boolean' && ['free', 'pro', 'plus'].includes(session.license?.plan)
    && ['active', 'expired', 'suspended'].includes(session.license.state)
    && (session.license.expiresAt === null || typeof session.license.expiresAt === 'string' && Number.isFinite(Date.parse(session.license.expiresAt)))
    && typeof session.expiresAt === 'string' && Number.isFinite(Date.parse(session.expiresAt))
    && ['readCatalog', 'writeCatalog', 'viewCosts', 'markArt', 'manageAccess', 'scan'].every(key => typeof session.permissions?.[key as keyof typeof session.permissions] === 'boolean')
    && session.permissions.readCatalog
    && (session.role === 'admin' || !session.permissions.writeCatalog && !session.permissions.viewCosts && !session.permissions.manageAccess && !session.permissions.scan)
    && (session.role !== 'viewer' || !session.permissions.markArt);
}

function usable(value: unknown, identity: ModuleIdentity, now: number) {
  if (!validSession(value, identity) || Date.parse(value.expiresAt) <= now) return null;
  // A paid license may expire while the device is offline. Reading remains possible.
  const expired = value.license.plan !== 'free' && (!value.license.expiresAt || Date.parse(value.license.expiresAt) <= now);
  return value.readOnly || value.license.state !== 'active' || expired ? asReadOnly(value) : value;
}

export function createReceptionModuleSession(identity: ModuleIdentity, io: {
  fetchSession: () => Promise<ReceptionModuleSession>;
  read: () => Promise<string | null>;
  write: (value: string) => Promise<void>;
  remove: () => Promise<void>;
  now?: () => number;
}) {
  let snapshot: ModuleSnapshot = { ready: false, status: 'loading', session: null, error: '' };
  let active = true;
  let epoch = 0;
  let loaded = false;
  let flight: Promise<void> | null = null;
  let lastRaw: string | null = null;
  const now = io.now ?? Date.now;
  const listeners = new Set<() => void>();
  const publish = (next: ModuleSnapshot) => { if (active) { snapshot = next; listeners.forEach(listener => listener()); } };
  const cache = (session: ReceptionModuleSession) => JSON.stringify({ version: 1, identity: identityKey(identity), session });
  const refresh = (): Promise<void> => {
    if (!active) return Promise.resolve();
    if (flight) return flight;
    const generation = epoch;
    const current = () => active && generation === epoch;
    const job = (async () => {
      if (!loaded) {
        loaded = true;
        try {
          const raw = await io.read();
          if (!current()) return;
          lastRaw = raw;
          const parsed = JSON.parse(raw ?? 'null');
          const local = parsed?.version === 1 && parsed.identity === identityKey(identity) ? usable(parsed.session, identity, now()) : null;
          if (current() && local) publish({ ready: true, status: 'offline', session: local, error: '' });
        } catch { /* A missing or corrupt cache never grants access. */ }
      }
      if (!current()) return;
      try {
        const response = await io.fetchSession();
        if (!current()) return;
        const next = usable(response, identity, now());
        if (!next) {
          publish({ ready: true, status: 'expired', session: null, error: 'Vuelve a iniciar sesión para acceder a Recepción.' });
          await io.remove().catch(() => {});
          return;
        }
        publish({ ready: true, status: 'online', session: next, error: '' });
        const raw = cache(next);
        if (raw !== lastRaw) { await io.write(raw).catch(() => {}); if (current()) lastRaw = raw; }
      } catch (error) {
        if (!current()) return;
        const failure = error as { status?: number; code?: string; message?: string };
        const denied = failure.status === 401 || failure.status === 403 && failure.code === 'RECEPTION_ACCESS_DENIED';
        const license = failure.status === 403 && /^(LICENSE_|PLAN_|USER_LIMIT)/.test(failure.code ?? '');
        const local = usable(snapshot.session, identity, now());
        if (denied || failure.status === 404 || failure.status === 403 && !license) {
          publish({ ready: true, status: denied || failure.status === 403 ? 'denied' : 'unavailable', session: null, error: failure.message ?? '' });
          await io.remove().catch(() => {});
        } else if (local) {
          const next = license ? asReadOnly(local) : local;
          publish({ ready: true, status: 'offline', session: next, error: failure.message ?? 'No se pudo actualizar Recepción.' });
          if (license) await io.write(cache(next)).catch(() => {});
        } else {
          publish({ ready: true, status: snapshot.session ? 'expired' : 'unavailable', session: null, error: failure.message ?? 'Conéctate una vez para habilitar Recepción.' });
        }
      }
    })().finally(() => { if (flight === job) flight = null; });
    flight = job;
    return job;
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh,
    checkExpiry() {
      if (!active || !snapshot.session) return;
      const next = usable(snapshot.session, identity, now());
      if (!next) publish({ ready: true, status: 'expired', session: null, error: 'Vuelve a iniciar sesión para acceder a Recepción.' });
      else if (next.readOnly !== snapshot.session.readOnly) publish({ ...snapshot, session: next });
    },
    resume() { active = true; },
    dispose() { active = false; epoch++; flight = null; loaded = false; },
  };
}
