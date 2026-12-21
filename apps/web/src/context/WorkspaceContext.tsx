import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { webApi, type RequestOptions, type WebReply } from '../lib/api';
import { workspacePolicy, type Business, type CompanyLicense, type User } from '../lib/models';
import { createLicenseMonitor } from '../../../mobile/src/lib/licenseMonitor';
import { contrastText, forBackground, forDarkBackground } from '../../../mobile/src/lib/brandColors';
import { useSession } from './SessionContext';
import { rememberLoginColor } from '../lib/loginAppearance';

type Request = <T>(path: string, options?: RequestOptions) => Promise<WebReply<T>>;
type Value = { user: User; business: Business | null; loading: boolean; error: string; license: CompanyLicense | null; licenseError: string;
  policy: ReturnType<typeof workspacePolicy>; dark: boolean; request: Request; refresh(): Promise<void>; saveBusiness(patch: Partial<Business>): Promise<Business>;
  changeTheme(mode: User['themeMode']): Promise<void>; licenseStore: ReturnType<typeof createLicenseMonitor> };
const Context = createContext<Value | null>(null);
const systemSnapshot = () => typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
const systemSubscribe = (listener: () => void) => { const query = window.matchMedia('(prefers-color-scheme: dark)'); query.addEventListener('change', listener); return () => query.removeEventListener('change', listener); };

export function WorkspaceProvider({ user, children }: { user: User; children: ReactNode }) {
  const session = useSession();
  const [business, setBusiness] = useState<Business | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const alive = useRef(true), revision = useRef(0), queue = useRef(Promise.resolve());
  const request: Request = useCallback((path, options) => webApi.request(path, { ...options, accountId: user.id }), [user.id]);
  const licenseStore = useMemo(() => createLicenseMonitor({ fetchLicense: () => request<{ license: CompanyLicense }>('/api/license').then(reply => reply.data.license),
    readLocal: async () => null, writeLocal: async () => {} }), [request]);
  const licenseState = useSyncExternalStore(licenseStore.subscribe, licenseStore.getSnapshot, licenseStore.getSnapshot);
  const refresh = useCallback(() => {
    const version = revision.current;
    return queue.current.then(() => request<{ business: Business | null }>('/api/business')).then(({ data }) => {
      if (alive.current && version === revision.current) {
        if (!data.business || data.business.id !== user.businessId) throw Error('No se pudo verificar la empresa de tu cuenta.');
        setBusiness(data.business); setError('');
      }
    }).catch(cause => { if (alive.current && version === revision.current) setError(cause instanceof Error ? cause.message : 'No se pudo cargar tu empresa.'); })
      .finally(() => { if (alive.current) setLoading(false); });
  }, [request, user.businessId]);
  useEffect(() => {
    alive.current = true; licenseStore.resume(); void refresh(); void licenseStore.refresh();
    const resume = () => { if (!document.hidden) { void refresh(); void licenseStore.refresh(); } };
    const unsubscribe = webApi.subscribeErrors(cause => { if (cause.status === 403) void licenseStore.refresh(); });
    const interval = setInterval(() => { if (!document.hidden) void licenseStore.refresh(); }, 30000);
    window.addEventListener('focus', resume); window.addEventListener('online', resume); document.addEventListener('visibilitychange', resume);
    return () => { alive.current = false; licenseStore.dispose(); clearInterval(interval); unsubscribe(); window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume); document.removeEventListener('visibilitychange', resume); };
  }, [licenseStore, refresh]);
  const saveBusiness = useCallback((patch: Partial<Business>) => {
    revision.current++;
    const operation = queue.current.catch(() => {}).then(async () => {
      const { data } = await request<{ business: Business }>('/api/business', { method: 'PUT', body: patch });
      if (data.business?.id !== user.businessId) throw Error('No se pudo verificar la empresa actualizada.');
      if (alive.current) setBusiness(data.business);
      return data.business;
    });
    queue.current = operation.then(() => {}, () => {}); return operation;
  }, [request, user.businessId]);
  const changeTheme = async (themeMode: User['themeMode']) => { await request('/api/auth/preferences', { method: 'PATCH', body: { themeMode } }); await session.refresh(); };
  const systemDark = useSyncExternalStore(systemSubscribe, systemSnapshot, () => false);
  useEffect(() => { if (business) rememberLoginColor(business.color_primario ?? null); }, [business]);
  const dark = user.themeMode === 'dark' || user.themeMode === 'system' && systemDark;
  const primary = business?.color_primario ? (dark ? forDarkBackground(business.color_primario) : forBackground(business.color_primario)) : dark ? '#7a5cff' : '#5b3df5';
  const variables = { '--primary': primary, '--on-primary': contrastText(primary), '--background': dark ? '#12121a' : '#f6f7fc',
    '--surface': dark ? '#1d1d29' : '#ffffff', '--text': dark ? '#f2f3f7' : '#14142b', '--muted': dark ? '#9aa0b5' : '#8a8fa3',
    '--border': dark ? '#3a3f55' : '#c6ccda', '--error': dark ? '#ff8585' : '#c0392b', '--tint': primary + '15', colorScheme: dark ? 'dark' : 'light' } as CSSProperties;
  return <Context.Provider value={{ user, business, loading, error, license: licenseState.license, licenseError: licenseState.error,
    policy: workspacePolicy(user, licenseState.license, licenseState.error), dark, request, refresh, saveBusiness, changeTheme, licenseStore }}>
    <div className={'lumis-app' + (dark ? ' dark' : '')} style={variables}>{children}</div>
  </Context.Provider>;
}
export function useWorkspace() { const value = useContext(Context); if (!value) throw Error('WorkspaceProvider is required'); return value; }
