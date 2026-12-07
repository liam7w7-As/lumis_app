import { feedback } from '../lib/feedback';
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { ApiError, api, requestOnline, type User } from '../lib/api';
import { IS_NOVALED } from '../lib/backend';
import type { ReceptionModuleAccess, ReceptionModuleMember } from '../../../api/src/contracts/receptionModule';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { FormModal } from './FormModal';
import { PrimaryButton } from './PrimaryButton';
import { ReceptionAccessControls } from './ReceptionAccessControls';

type TeamMember = Pick<User, 'id' | 'name' | 'username' | 'role'> & {
  enabled?: boolean;
  receptionAccess?: ReceptionModuleMember['access'];
};
const ACCESS_PATH = '/api/modules/recepcion/access';

function receptionTeam(data: { users: ReceptionModuleMember[] }): TeamMember[] {
  if (!data || !Array.isArray(data.users) || data.users.some(member => !member
    || !Number.isSafeInteger(member.accountId) || member.accountId <= 0
    || typeof member.name !== 'string' || typeof member.username !== 'string'
    || typeof member.enabled !== 'boolean'
    || (member.role === 'admin' ? member.access !== 'admin'
      : member.role !== 'seller' || !['none', 'view', 'design'].includes(member.access)))) {
    throw new ApiError(502, 'No se pudieron verificar los permisos del equipo. Vuelve a cargar la lista.', 'INVALID_RESPONSE');
  }
  return data.users.map(member => ({
    id: member.accountId, name: member.name, username: member.username, role: member.role,
    enabled: member.enabled, receptionAccess: member.access,
  }));
}

function withoutReceptionAccess(members: TeamMember[]): TeamMember[] {
  return members.map(({ id, name, username, role, enabled }) => ({ id, name, username, role, enabled }));
}

export function TeamUsers({ onCreated }: { onCreated: () => void }) {
  const { token, user } = useAuth();
  const { colors } = useTheme();
  const scope = JSON.stringify([token, user?.businessId, user?.id, user?.role]);
  const [team, setTeam] = useState<{ scope: string; users: TeamMember[] } | null>(null);
  const users = team?.scope === scope ? team.users : [];
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<{ scope: string; id: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const submitLock = useRef(false);
  const accessLock = useRef<{ scope: string; id: number } | null>(null);
  const loadRevision = useRef(0);
  const focusRevision = useRef(0);
  const load = useCallback(async (notify = true) => {
    if (!token || user?.role !== 'admin') return;
    const revision = ++loadRevision.current;
    setLoading(true);
    setLoadError(null);
    try {
      const members = IS_NOVALED ? (await api.users(token)).users
        : receptionTeam((await requestOnline<{ users: ReceptionModuleMember[] }>(ACCESS_PATH, { token })).data);
      if (revision === loadRevision.current) setTeam({ scope, users: members });
    } catch (err) {
      if (revision !== loadRevision.current) return;
      if (!IS_NOVALED && err instanceof ApiError && (err.status === 0 || err.status === 404)) {
        const message = err.status === 404
          ? 'Los permisos de Recepción aún no están disponibles. Vuelve a cargar la lista más tarde para cambiarlos.'
          : 'No se pudieron consultar los permisos de Recepción. Comprueba tu conexión antes de cambiarlos.';
        try {
          const fallback = await api.users(token);
          if (revision !== loadRevision.current) return;
          setTeam({ scope, users: withoutReceptionAccess(fallback.users) });
        } catch (fallbackError) {
          if (revision !== loadRevision.current) return;
          if (fallbackError instanceof ApiError && (fallbackError.status === 401 || fallbackError.status === 403)) {
            setTeam(null);
            setLoadError(fallbackError.message);
            if (notify) feedback.alert('Usuarios', fallbackError.message);
            return;
          }
          setTeam(previous => previous?.scope === scope
            ? { scope, users: withoutReceptionAccess(previous.users) } : null);
        }
        setLoadError(message);
        if (notify) feedback.alert('Permisos de Recepción', message);
        return;
      }
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) setTeam(null);
      const message = err instanceof Error ? err.message : 'No se pudo cargar el equipo';
      setLoadError(message);
      if (notify) feedback.alert('Usuarios', message);
    } finally { if (revision === loadRevision.current) setLoading(false); }
  }, [scope, token, user?.role]);
  useFocusEffect(useCallback(() => {
    void load();
    return () => { loadRevision.current++; focusRevision.current++; };
  }, [load]));

  const changeAccess = async (member: TeamMember, access: ReceptionModuleAccess) => {
    if (IS_NOVALED || !token || user?.role !== 'admin' || member.role !== 'seller'
      || member.receptionAccess === access || loading || loadError
      || (!member.enabled && access !== 'none') || accessLock.current?.scope === scope) return;
    const lock = { scope, id: member.id };
    const revision = focusRevision.current;
    accessLock.current = lock;
    setSaving(lock);
    try {
      const result = await requestOnline<{ users: ReceptionModuleMember[] }>(`${ACCESS_PATH}/${member.id}`, {
        method: 'PUT', token, body: { access },
      });
      const members = receptionTeam(result.data);
      if (members.find(current => current.id === member.id)?.receptionAccess !== access) {
        throw new ApiError(502, 'El servidor no confirmó el permiso solicitado. Vuelve a cargar la lista.', 'INVALID_RESPONSE');
      }
      if (accessLock.current !== lock || revision !== focusRevision.current) return;
      setTeam({ scope, users: members });
      feedback.alert('Acceso actualizado', access === 'none'
        ? `${member.name} ya no tiene acceso a Recepción.`
        : `${member.name} tiene acceso de ${access === 'view' ? 'consulta' : 'diseño'} a Recepción.`);
      if (access === 'none') await load();
    } catch (err) {
      if (accessLock.current !== lock || revision !== focusRevision.current) return;
      feedback.alert('No se pudo actualizar el acceso', err instanceof Error ? err.message : 'Comprueba tu conexión y vuelve a intentarlo.');
      // A rejected or timed-out request may follow a change on another device.
      // Read the current permissions without ever queuing another write.
      await load(false);
    } finally {
      if (accessLock.current === lock) { accessLock.current = null; setSaving(null); }
    }
  };
  const save = async () => {
    if (!token || user?.role !== 'admin' || submitLock.current) return;
    if (name.trim().length < 2 || name.trim().length > 120 || !/^[a-zA-Z0-9._-]{3,60}$/.test(username.trim()) || password.length < 8 || password.length > 72) {
      feedback.alert('Revisa los datos', 'Escribe un nombre de 2 a 120 caracteres, un usuario de 3 a 60 caracteres (letras, números, punto, guion o guion bajo) y una contraseña de 8 a 72 caracteres.');
      return;
    }
    submitLock.current = true;
    const revision = focusRevision.current;
    setBusy(true);
    try {
      const { user: created } = await api.createUser({ name: name.trim(), username: username.trim(), password }, token);
      if (revision !== focusRevision.current) return;
      setTeam(prev => ({ scope, users: [...(prev?.scope === scope ? prev.users : []), created] }));
      setOpen(false); setName(''); setUsername(''); setPassword('');
      onCreated();
      feedback.alert('Vendedor registrado', 'Ya puede iniciar sesión con su usuario y contraseña en esta empresa.');
      await load();
    } catch (err) {
      if (revision === focusRevision.current) feedback.alert('Error', err instanceof Error ? err.message : 'No se pudo registrar');
    }
    finally { submitLock.current = false; setBusy(false); }
  };
  if (user?.role !== 'admin') return null;
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text style={[styles.title, { color: colors.text }]}>Usuarios de la empresa</Text>
      {loading && <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>Cargando usuarios y permisos…</Text>}
      {loadError && <View style={styles.row}>
        <Text accessibilityRole="alert" style={{ color: colors.error }}>{loadError}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Volver a cargar usuarios" onPress={() => { void load(); }}
          disabled={loading || saving?.scope === scope} style={styles.retry}>
          <Text style={{ color: colors.primary, fontWeight: '700' }}>Volver a cargar</Text>
        </Pressable>
      </View>}
      {users.map((member) => <View key={member.id} style={styles.row}>
        <Text style={{ color: colors.text, flex: 1 }}>{member.name} · @{member.username}</Text>
        <Text style={{ color: colors.muted }}>{member.role === 'admin' ? 'Administrador' : 'Vendedor'}{member.enabled === false ? ' · Deshabilitado' : ''}</Text>
        {!IS_NOVALED && (member.receptionAccess === undefined
          ? <Text style={{ color: colors.muted }}>Recepción · Permisos no disponibles</Text>
          : member.role === 'admin'
          ? <Text style={{ color: colors.muted }}>Recepción · Acceso completo</Text>
          : member.receptionAccess && member.receptionAccess !== 'admin' && <ReceptionAccessControls
            name={member.name} access={member.receptionAccess} enabled={member.enabled !== false}
            disabled={loading || !!loadError || saving?.scope === scope || busy}
            busy={saving?.scope === scope && saving.id === member.id}
            onChange={access => { void changeAccess(member, access); }} />)}
      </View>)}
      <Pressable onPress={() => setOpen(true)} disabled={saving?.scope === scope} style={[styles.add, { borderColor: colors.primary }]}>
        <Text style={{ color: colors.primary, fontWeight: '700' }}>Agregar vendedor</Text>
      </Pressable>
      <FormModal visible={open} title="Registrar vendedor" icon="person-add-outline" onClose={() => { if (!busy) { setOpen(false); setPassword(''); } }}>
        <Text style={{ color: colors.muted }}>Tendrá acceso a las ventas, cotizaciones y catálogo de esta empresa.</Text>
        <TextInput accessibilityLabel="Nombre del vendedor" placeholder="Nombre completo" value={name} onChangeText={setName}
          autoFocus autoCapitalize="words" maxLength={120} editable={!busy} placeholderTextColor={colors.muted} style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
        <TextInput accessibilityLabel="Usuario del vendedor" placeholder="Usuario" value={username} onChangeText={setUsername}
          autoCapitalize="none" autoCorrect={false} maxLength={60} editable={!busy} placeholderTextColor={colors.muted} style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
        <TextInput accessibilityLabel="Contraseña del vendedor" placeholder="Contraseña (mínimo 8 caracteres)" value={password}
          onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} maxLength={72} editable={!busy}
          placeholderTextColor={colors.muted} style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
        <PrimaryButton title="Guardar vendedor" onPress={save} loading={busy} />
      </FormModal>
    </View>
  );
}
const styles = StyleSheet.create({
  card: { padding: 20, borderRadius: 20, borderWidth: 1, gap: 16 },
  title: { fontSize: 18, fontFamily: 'Poppins', fontWeight: '700' },
  row: { gap: 4 }, add: { borderWidth: 1, borderRadius: 12, padding: 14, alignItems: 'center' },
  retry: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: 44, paddingHorizontal: 4 },
  input: { borderWidth: 1, borderRadius: 12, padding: 14, fontSize: 16, minHeight: 50 },
});
