import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'expo-router';
import { AppState } from 'react-native';
import * as Speech from 'expo-speech';
import { RECEPTION_API_URL } from '../lib/api';
import { chooseSpanishLocale, speechChunks } from '../lib/spanishVoice';
import { loadVoicePreference, saveVoicePreference } from '../lib/voicePreference';
import { useReceptionSession } from './ReceptionSessionProvider';
import { useVoiceDictation } from '../lib/useVoiceDictation';
import type { VoiceTarget, VoiceTranscribe } from '../lib/voiceDictation';
import { requestVoiceTranscription } from '../lib/voiceApi';
import { createVoiceFocus, type VoiceField, type VoiceFocusState } from '../lib/voiceFocus';

interface VoiceContextValue {
  enabled: boolean; ready: boolean; canDictate: boolean; canRead: boolean;
  listening: string | null; preparing: boolean; processing: boolean; reading: string | null; message: string | null;
  target: VoiceFocusState['target']; surface: string | null;
  registerTarget(id: string, read: () => VoiceField | null): () => void;
  registerSurface(id: string): () => void;
  selectTarget(id: string): void;
  dictateFocused(): Promise<void>;
  setEnabled(enabled: boolean): Promise<void>;
  dictate(input: VoiceTarget): Promise<void>;
  read(id: string, text: string): Promise<void>;
  cancel(): void; dismissMessage(): void;
}
const VoiceContext = createContext<VoiceContextValue | null>(null);

function ScopedVoice({ scope, children, transcribe: integratedTranscribe }: { scope: string; children: ReactNode; transcribe?: VoiceTranscribe }) {
  const { online, token } = useReceptionSession();
  const pathname = usePathname();
  const [enabled, setEnabledState] = useState(false);
  const [ready, setReady] = useState(false);
  const [voice, setVoice] = useState<Speech.Voice | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const generation = useRef(0);
  const alive = useRef(true);
  const preferenceWrites = useRef(Promise.resolve());
  const [focusState, setFocusState] = useState<VoiceFocusState>({ target: null, surface: null });
  const focus = useMemo(() => createVoiceFocus(setFocusState), []);
  const fallbackTranscribe = useCallback<VoiceTranscribe>((base64, format, signal) => {
    if (!token) throw Error('Inicia sesión para usar el dictado por internet.');
    return requestVoiceTranscription(RECEPTION_API_URL, token, 'reception_legacy', base64, format, signal);
  }, [token]);
  const dictation = useVoiceDictation({ active: ready && enabled, scope: scope + ':' + pathname, online,
    transcribe: integratedTranscribe ?? (token ? fallbackTranscribe : undefined) });
  const stopDictation = dictation.cancel;
  const cancel = useCallback(() => {
    generation.current++;
    stopDictation();
    void Speech.stop().catch(() => {});
    setReading(null);
  }, [stopDictation]);
  useLayoutEffect(() => { focus.setCancel(cancel); }, [focus, cancel]);

  useEffect(() => {
    alive.current = true;
    void loadVoicePreference(scope).then(value => { if (alive.current) setEnabledState(value); })
      .catch(() => { if (alive.current) setMessage('No se pudo recuperar la preferencia de voz.'); })
      .finally(() => { if (alive.current) setReady(true); });
    void Speech.getAvailableVoicesAsync().then(voices => {
      const spanish = voices.filter(item => /^es(?:[-_]|$)/i.test(item.language));
      const language = chooseSpanishLocale(spanish.map(item => item.language));
      if (alive.current) setVoice(spanish.find(item => item.language === language) ?? null);
    }).catch(() => {});
    return () => { alive.current = false; cancel(); };
  }, [scope, cancel]);
  useEffect(() => { focus.clear(); return () => focus.clear(); }, [pathname, focus]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'background') cancel(); });
    return () => subscription.remove();
  }, [cancel]);

  const setEnabled = async (value: boolean) => {
    if (!value) focus.clear();
    const write = preferenceWrites.current.catch(() => {}).then(() => saveVoicePreference(scope, value));
    preferenceWrites.current = write; await write;
    if (alive.current) setEnabledState(value);
  };
  const dictate = async (input: VoiceTarget) => {
    if (!enabled) return;
    setMessage(null); const request = ++generation.current; setReading(null);
    await Speech.stop().catch(() => {});
    if (alive.current && request === generation.current) await dictation.dictate(input);
  };
  const dictateFocused = async () => {
    const field = focus.getTarget();
    if (!field) { setMessage('Selecciona el campo que quieres rellenar.'); return; }
    await dictate({ ...field, onResult: text => {
      // Always use the latest field callback, and discard an unmounted/modal target.
      const current = focus.getTarget();
      if (current?.id === field.id) current.onResult(text);
    } });
  };
  const read = async (id: string, text: string) => {
    if (!enabled || !voice) return;
    const wasReading = reading === id; cancel();
    if (wasReading) return;
    setMessage(null); const request = generation.current;
    try { await Speech.stop(); } catch {
      if (request === generation.current && alive.current) setMessage('No se pudo iniciar la lectura en voz alta.');
      return;
    }
    const chunks = speechChunks(text, Math.min(Speech.maxSpeechInputLength || 3000, 3000));
    if (request !== generation.current || !alive.current || !chunks.length) return;
    setReading(id); let index = 0;
    const next = () => {
      if (request !== generation.current || !alive.current) return;
      if (index >= chunks.length) { setReading(null); return; }
      Speech.speak(chunks[index++], { language: voice.language, voice: voice.identifier, rate: .9,
        onDone: next, onError: () => { if (request === generation.current) { setReading(null); setMessage('No se pudo leer el texto en voz alta.'); } } });
    };
    next();
  };
  return <VoiceContext.Provider value={{ enabled, ready, canDictate: dictation.available, canRead: voice !== null,
    listening: dictation.listening, preparing: dictation.preparing, processing: dictation.processing, reading, message: message ?? dictation.message, setEnabled, dictate, read, cancel,
    target: focusState.target, surface: focusState.surface, registerTarget: focus.registerTarget, selectTarget: focus.selectTarget,
    registerSurface: focus.registerSurface, dictateFocused,
    dismissMessage: () => { setMessage(null); dictation.dismissMessage(); } }}>{children}</VoiceContext.Provider>;
}

export function ReceptionVoiceProvider({ children, scope: identityScope, transcribe }: { children: ReactNode; scope?: string; transcribe?: VoiceTranscribe }) {
  const { snapshot } = useReceptionSession();
  const user = snapshot?.user;
  const scope = identityScope ?? JSON.stringify([RECEPTION_API_URL, user?.businessId ?? 0, user?.id ?? 0]);
  return <ScopedVoice key={scope} scope={scope} transcribe={transcribe}>{children}</ScopedVoice>;
}
export const useReceptionVoice = () => useContext(VoiceContext);
