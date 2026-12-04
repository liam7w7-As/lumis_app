import * as SecureStore from 'expo-secure-store';
import { RECEPTION_API_URL } from './api';
import { isReceptionSession, type ReceptionSession } from './types';

const KEY = 'lumis_recepcion_session_v1';

export async function loadSavedSession(): Promise<ReceptionSession | null> {
  const raw = await SecureStore.getItemAsync(KEY);
  if (!raw) return null;
  try {
    const record = JSON.parse(raw);
    if (record.url === RECEPTION_API_URL && isReceptionSession(record.session)
      && Date.parse(record.session.expiresAt) > Date.now()) {
      return record.session;
    }
  } catch {
    // La entrada local ya no se puede usar.
  }
  await SecureStore.deleteItemAsync(KEY);
  return null;
}

export function saveSession(session: ReceptionSession | null): Promise<void> {
  return session
    ? SecureStore.setItemAsync(KEY, JSON.stringify({ url: RECEPTION_API_URL, session }))
    : SecureStore.deleteItemAsync(KEY);
}
