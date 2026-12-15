import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Network from 'expo-network';
import { ReceptionSessionBridge, type ReceptionContextValue } from '../../../recepcion/src/context/ReceptionSessionProvider';
import { ReceptionCatalogProvider, type ReceptionCatalogRuntime } from '../../../recepcion/src/context/ReceptionCatalogProvider';
import { ReceptionVoiceProvider } from '../../../recepcion/src/context/ReceptionVoiceProvider';
import { ReceptionHostProvider } from '../../../recepcion/src/ui/ReceptionHost';
import { createReceptionSync, type ReceptionSyncSnapshot } from '../../../recepcion/src/lib/sync';
import { openReceptionSyncStore } from '../../../recepcion/src/lib/sqlite';
import type { ReceptionUser } from '../../../recepcion/src/lib/types';
import type { ReceptionModuleSession } from './client';
import { createReceptionModuleClient } from './client';
import { moduleCatalogScope } from './session';
import { createReceptionCatalogClient, moduleAccessRevoked } from './catalogClient';
import { useReceptionModule } from './ReceptionModuleProvider';
import { useAuth } from '../context/AuthContext';
import { API_URL, IS_NOVALED } from '../lib/backend';
import { mediaUrl, requestOnline } from '../lib/api';
import { loadRemoteImage } from '../lib/remoteImage';
import { PrimaryButton } from '../components/PrimaryButton';
import { useTheme } from '../theme/ThemeContext';

export function receptionUser(session: ReceptionModuleSession): ReceptionUser {
  return { id: session.memberId, businessId: session.businessId, businessName: session.business.nombre,
    name: session.user.name, username: session.user.username, role: session.role === 'admin' ? 'admin' : 'designer',
    textSize: session.textSize };
}

/** Lives above navigation: leaving Reception does not strand its SQLite outbox. */
export function ReceptionEmbeddedDataProvider({ children }: { children: ReactNode }) {
  const { token: authToken, user } = useAuth();
  const module = useReceptionModule();
  const refreshModule = module.refresh;
  const network = Network.useNetworkState();
  const connected = network.isConnected !== false && network.isInternetReachable !== false;
  const token = authToken ?? '';
  const session = IS_NOVALED ? null : module.session;
  const scope = session && user && token ? moduleCatalogScope({ apiUrl: API_URL, accountId: user.id, businessId: user.businessId, role: user.role }, session) : '';
  useEffect(() => { if (connected && !IS_NOVALED && token) void refreshModule(); }, [connected, refreshModule, token]);
  const sessionRef = useRef(session);
  useLayoutEffect(() => { sessionRef.current = session; }, [session]);
  const online = connected && module.status === 'online';
  const onlineRef = useRef(online);
  useLayoutEffect(() => { onlineRef.current = online; }, [online]);
  const [storedProfile, setProfile] = useState<{ scope: string; value: ReceptionSyncSnapshot } | null>(null);
  const profile = storedProfile?.scope === scope ? storedProfile.value : null;
  const [notice, setNotice] = useState<string | null>(null);
  const [preferenceAttempt, setPreferenceAttempt] = useState(0);
  const preferences = useRef<ReturnType<typeof createReceptionSync> | null>(null);
  const client = useMemo(() => createReceptionModuleClient(requestOnline, token), [token]);
  const transport = useMemo(() => createReceptionCatalogClient(requestOnline, token, session?.role ?? 'viewer'), [token, session?.role]);

  useEffect(() => {
    if (!scope || !token || !sessionRef.current) return;
    let active = true;
    let owned: ReturnType<typeof createReceptionSync> | null = null;
    const initialUser = receptionUser(sessionRef.current);
    void (async () => {
      try {
        const store = await openReceptionSyncStore();
        if (!active) return;
        const engine = createReceptionSync({
          scope: scope + ':preferences', initialUser, store,
          me: async () => receptionUser(await client.session()),
          saveTextSize: async size => {
            const next = await client.preferences(size);
            void refreshModule();
            return receptionUser(next);
          },
          changed: next => { if (active) setProfile({ scope, value: next }); },
          sessionExpired: () => { if (active) void refreshModule(); },
        });
        owned = engine;
        await engine.initialize();
        if (!active) { engine.stop(); return; }
        preferences.current = engine;
        setNotice(null);
        engine.setOnline(onlineRef.current);
      } catch {
        owned?.stop();
        if (active) setNotice('No se pudieron abrir las preferencias guardadas de Recepción.');
      }
    })();
    return () => { active = false; owned?.stop(); if (preferences.current === owned) preferences.current = null; };
  }, [client, refreshModule, scope, token, preferenceAttempt]);
  useEffect(() => { preferences.current?.setOnline(online); }, [online]);
  useEffect(() => { if (online) void preferences.current?.refresh(); }, [online, session?.textSize]);

  const refresh = useCallback(async () => {
    await Promise.all([refreshModule(), preferences.current?.refresh()]);
    if (!preferences.current) setPreferenceAttempt(attempt => attempt + 1);
  }, [refreshModule]);
  const context = useMemo<ReceptionContextValue>(() => ({
    loading: false, online, notice, token,
    snapshot: session && scope ? {
      user: { ...receptionUser(session), textSize: profile?.user.textSize ?? session.textSize },
      status: !online ? 'offline' : profile?.status === 'pending' || profile?.status === 'syncing' ? profile.status : 'online',
      error: profile?.error ?? null, lastSyncAt: profile?.lastSyncAt ?? null,
    } : null,
    refresh,
    login: async () => { throw new Error('Usa la sesión de Lumis para acceder a Recepción.'); },
    logout: async () => { router.replace('/dashboard'); },
    changeTextSize: async size => {
      if (!preferences.current) throw new Error('Espera a que se abran las preferencias de Recepción.');
      await preferences.current.setTextSize(size);
    },
    listUsers: async () => { throw new Error('Gestiona los usuarios desde Configuración de Lumis.'); },
    createUser: async () => { throw new Error('Registra vendedores desde Configuración de Lumis.'); },
  }), [online, notice, token, session, profile, refresh, scope]);
  const runtime = useMemo<ReceptionCatalogRuntime | undefined>(() => session && scope ? ({
    scope, transport, writable: !session.readOnly, shouldRevokeAccess: moduleAccessRevoked,
    canEnqueue: operation => {
      const current = sessionRef.current;
      return !!current && !current.readOnly && (operation.kind === 'set-art'
        ? current.permissions.markArt && (current.role === 'admin' || operation.done === true)
        : current.permissions.writeCatalog);
    },
  }) : undefined, [scope, transport, session]);
  return <ReceptionSessionBridge value={context}><ReceptionCatalogProvider runtime={runtime}>
    {children}
  </ReceptionCatalogProvider></ReceptionSessionBridge>;
}

/** Only the module routes are gated; Lumis itself continues to work without this grant. */
export function IntegratedReceptionProvider({ children }: { children: ReactNode }) {
  const module = useReceptionModule();
  const { token, user } = useAuth();
  const { colors, dark } = useTheme();
  const [logo, setLogo] = useState<{ identity: string; dataUri: string } | null>(null);
  const logoUrl = module.session?.business.logo_url;
  const logoIdentity = JSON.stringify([token, module.session?.businessId, logoUrl]);
  useEffect(() => {
    let active = true;
    if (token && logoUrl) {
      void loadRemoteImage(mediaUrl(logoUrl)!, token).then(image => {
        if (active) setLogo({ identity: logoIdentity, dataUri: image.dataUri });
      }).catch(() => {});
    }
    return () => { active = false; };
  }, [token, logoUrl, logoIdentity]);
  const palette = useMemo(() => ({
    background: colors.background, surface: colors.surface, text: colors.text, muted: colors.muted,
    placeholder: colors.icon, accent: colors.primary, onAccent: colors.onPrimary, tint: dark ? '#29243e' : '#efecff',
    border: colors.border, inputBorder: colors.border, input: colors.background, error: colors.error,
    errorBackground: dark ? '#3b252d' : '#fff0f2', success: dark ? '#81d8b6' : '#197556',
    successBackground: dark ? '#19392f' : '#eaf7f0', warning: dark ? '#edc98c' : '#8a5a10',
    warningBackground: dark ? '#3d3321' : '#fff6e7',
  }), [colors, dark]);
  const role = module.session?.role;
  const reader = useMemo(() => token && role
    ? createReceptionCatalogClient(requestOnline, token, role).readSheet : undefined, [token, role]);
  if (IS_NOVALED || !module.session) {
    const loading = !module.ready || module.status === 'loading';
    return <View style={[styles.gate, { backgroundColor: colors.background }]}>
      {loading && <ActivityIndicator accessibilityLabel="Abriendo Recepción" color={colors.primary} size="large" />}
      <Text style={[styles.title, { color: colors.text }]}>{loading ? 'Abriendo Recepción…' : module.status === 'denied' ? 'Acceso a Recepción' : 'Conecta Recepción'}</Text>
      <Text style={[styles.message, { color: colors.muted }]}>{loading ? 'Preparando tus datos y permisos.' : module.status === 'denied'
        ? 'El administrador de tu empresa puede habilitar tu acceso desde Configuración → Usuarios.'
        : module.error || 'Conéctate una vez para preparar Recepción en este teléfono.'}</Text>
      {!loading && <PrimaryButton title="Reintentar" onPress={() => { void module.refresh(); }} />}
      <PrimaryButton title="Volver a Lumis" onPress={() => router.replace('/dashboard')} />
    </View>;
  }
  const session = module.session;
  const identity = JSON.stringify(['lumis-reception-voice', API_URL, session.businessId, user?.id, session.memberId]);
  return <ReceptionHostProvider basePath="/recepcion" integrated colors={palette} businessName={session.business.nombre} currency={session.business.moneda}
    logoUri={logo?.identity === logoIdentity ? logo.dataUri : null}
    permissions={session.permissions} readOnly={session.readOnly} readSheet={reader} onOpenSettings={() => router.push('/settings')}>
    <ReceptionVoiceProvider scope={identity} transcribe={async (base64, format, signal) => (await requestOnline<{ text: string }>('/api/voice/transcribe', {
      method: 'POST', token: token!, signal, timeoutMs: 45000, body: { source: 'reception', base64, format },
    })).data.text}>{children}</ReceptionVoiceProvider>
  </ReceptionHostProvider>;
}

const styles = StyleSheet.create({
  gate: { flex: 1, justifyContent: 'center', padding: 24, gap: 18 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 24, textAlign: 'center' },
  message: { fontFamily: 'Poppins', fontSize: 15, textAlign: 'center' },
});
