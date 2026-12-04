import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useReceptionSession } from '../context/ReceptionSessionProvider';
import type { CreateReceptionUser, ReceptionUser } from '../lib/types';
import { TeamScreen } from '../ui/ReceptionScreens';

export default function TeamRoute() {
  const { snapshot, online, listUsers, createUser } = useReceptionSession();
  const [users, setUsers] = useState<ReceptionUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currentRequest = useRef(0);

  const refresh = useCallback(async () => {
    if (!online) return;
    const request = ++currentRequest.current;
    setLoading(true);
    setError(null);
    try {
      const members = await listUsers();
      if (currentRequest.current === request) setUsers(members);
    } catch (err) {
      if (currentRequest.current === request) {
        setError(err instanceof Error ? err.message : 'No se pudo cargar el equipo.');
      }
    } finally {
      if (currentRequest.current === request) setLoading(false);
    }
  }, [online, listUsers]);

  useFocusEffect(useCallback(() => {
    void refresh();
    return () => { currentRequest.current++; };
  }, [refresh]));

  const addUser = async (input: CreateReceptionUser) => {
    if (!online) throw new Error('Conéctate a internet para crear la cuenta.');
    const created = await createUser(input);
    currentRequest.current++;
    setLoading(false);
    setUsers(previous => previous.some(member => member.id === created.id) ? previous : [...previous, created]);
    void refresh();
  };

  if (!snapshot || snapshot.user.role !== 'admin') return null;
  return <TeamScreen user={snapshot.user} users={users} status={online ? snapshot.status : 'offline'}
    loading={loading && online} error={error} onRefresh={refresh} onCreateUser={addUser}
    onBack={() => router.back()} />;
}
