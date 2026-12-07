import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { usePathname } from 'expo-router';
import * as Speech from 'expo-speech';
import type { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { RECEPTION_API_URL } from '../lib/api';
import { chooseSpanishLocale, speechChunks, spokenNumber } from '../lib/spanishVoice';
import { loadVoicePreference, saveVoicePreference } from '../lib/voicePreference';
import { useReceptionSession } from './ReceptionSessionProvider';

type Recognition = typeof ExpoSpeechRecognitionModule;
type Dictation = { id: string; numeric: boolean; maxLength?: number; onResult(text: string): void };
interface VoiceContextValue {
  enabled: boolean;
  ready: boolean;
  canDictate: boolean;
  canRead: boolean;
  listening: string | null;
  reading: string | null;
  message: string | null;
  setEnabled(enabled: boolean): Promise<void>;
  dictate(input: Dictation): Promise<void>;
  read(id: string, text: string): Promise<void>;
  cancel(): void;
  dismissMessage(): void;
}

const recognition = requireOptionalNativeModule<Recognition>('ExpoSpeechRecognition');
const VoiceContext = createContext<VoiceContextValue | null>(null);

function ScopedVoice({ scope, children }: { scope: string; children: ReactNode }) {
  const { online } = useReceptionSession();
  const pathname = usePathname();
  const [enabled, setEnabledState] = useState(false);
  const [ready, setReady] = useState(false);
  const [canDictate, setCanDictate] = useState(() => {
    try { return recognition?.isRecognitionAvailable() ?? false; } catch { return false; }
  });
  const [voice, setVoice] = useState<Speech.Voice | null>(null);
  const [listening, setListening] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const target = useRef<Dictation | null>(null);
  const generation = useRef(0);
  const alive = useRef(true);
  const locale = useRef('es-BO');
  const offlineLocales = useRef<string[]>([]);
  const sawResult = useRef(false);
  const stopping = useRef<Promise<boolean>>(Promise.resolve(true));
  const permissionRequest = useRef<ReturnType<Recognition['requestPermissionsAsync']> | null>(null);
  const preferenceWrites = useRef(Promise.resolve());

  const stopAudio = useCallback(() => {
    generation.current++;
    target.current = null;
    if (recognition) {
      try { recognition.abort(); } catch { /* The service can disappear when changing apps. */ }
      stopping.current = (async () => {
        for (let attempt = 0; attempt < 40; attempt++) {
          if (await recognition.getStateAsync() === 'inactive') return true;
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        return false;
      })().catch(() => false);
    }
    void Speech.stop().catch(() => {});
  }, []);
  const cancel = useCallback(() => {
    stopAudio();
    setListening(null);
    setReading(null);
  }, [stopAudio]);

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
    void recognition?.getSupportedLocales({}).then(result => {
      locale.current = chooseSpanishLocale(result.locales);
      offlineLocales.current = result.installedLocales;
    }).catch(() => {});
    return () => {
      alive.current = false;
      stopAudio();
    };
  }, [scope, stopAudio]);

  useEffect(() => {
    const background = AppState.addEventListener('change', state => {
      if (state === 'background' || (state === 'inactive' && !permissionRequest.current)) cancel();
      else if (state === 'active') {
        try { setCanDictate(recognition?.isRecognitionAvailable() ?? false); } catch { setCanDictate(false); }
      }
    });
    return () => { background.remove(); cancel(); };
  }, [cancel, pathname]);

  useEffect(() => {
    if (!recognition) return;
    const result = recognition.addListener('result', event => {
      const active = target.current;
      if (!active || !event.isFinal) return;
      const transcript = event.results[0]?.transcript?.trim();
      if (!transcript) return;
      const text = active.numeric ? spokenNumber(transcript) : transcript;
      sawResult.current = true;
      target.current = null;
      setListening(null);
      if (text === null) setMessage('No se identificó un número claro. Dicta solo la cantidad o el precio.');
      else active.onResult(active.maxLength ? text.slice(0, active.maxLength) : text);
    });
    const end = recognition.addListener('end', () => {
      if (target.current && !sawResult.current) setMessage('No se reconoció una frase. Puedes volver a intentarlo.');
      target.current = null;
      setListening(null);
    });
    const error = recognition.addListener('error', event => {
      if (!target.current) return;
      target.current = null;
      setListening(null);
      setMessage(event.error === 'not-allowed' ? 'Permite el micrófono y el reconocimiento de voz en Ajustes del dispositivo.'
        : event.error === 'network' ? 'El dictado de este dispositivo necesita conexión. Puedes escribir el campo.'
        : event.error === 'language-not-supported' ? 'El reconocimiento de español no está disponible. Revisa los idiomas del dispositivo.'
        : 'No se pudo reconocer la voz. Inténtalo de nuevo.');
    });
    return () => { result.remove(); end.remove(); error.remove(); };
  }, []);

  const setEnabled = async (value: boolean) => {
    if (!value) cancel();
    const write = preferenceWrites.current.catch(() => {}).then(() => saveVoicePreference(scope, value));
    preferenceWrites.current = write;
    await write;
    if (alive.current) setEnabledState(value);
  };

  const dictate = async (input: Dictation) => {
    if (!enabled || !recognition || !canDictate) return;
    if (target.current?.id === input.id) { recognition.stop(); return; }
    cancel();
    setMessage(null);
    const request = generation.current;
    try {
      const stopped = await stopping.current;
      if (request !== generation.current || !alive.current) return;
      if (!stopped) throw new Error('El micrófono sigue ocupado. Espera un momento y vuelve a intentarlo.');
      const pending = permissionRequest.current ?? recognition.requestPermissionsAsync();
      permissionRequest.current = pending;
      let permission;
      try { permission = await pending; }
      finally { if (permissionRequest.current === pending) permissionRequest.current = null; }
      if (request !== generation.current || !alive.current) return;
      if (!permission.granted) throw new Error('Permite el micrófono para usar el dictado.');
      const spanishLocales = offlineLocales.current.filter(item => /^es(?:[-_]|$)/i.test(item));
      const local = spanishLocales.length > 0 && recognition.supportsOnDeviceRecognition();
      if (!online && !recognition.supportsOnDeviceRecognition()) throw new Error('El dictado de este dispositivo necesita conexión. Puedes escribir el campo.');
      target.current = input;
      sawResult.current = false;
      setListening(input.id);
      recognition.start({ lang: local ? chooseSpanishLocale(spanishLocales) : locale.current,
        interimResults: false, continuous: false, maxAlternatives: 1, requiresOnDeviceRecognition: local || !online,
        addsPunctuation: !input.numeric });
    } catch (cause) {
      if (request !== generation.current || !alive.current) return;
      target.current = null;
      setListening(null);
      setMessage(cause instanceof Error ? cause.message : 'No se pudo iniciar el dictado.');
    }
  };

  const read = async (id: string, text: string) => {
    if (!enabled || !voice) return;
    const wasReading = reading === id;
    cancel();
    if (wasReading) return;
    setMessage(null);
    const request = generation.current;
    try { await Speech.stop(); } catch {
      if (request === generation.current && alive.current) setMessage('No se pudo iniciar la lectura en voz alta.');
      return;
    }
    const chunks = speechChunks(text, Math.min(Speech.maxSpeechInputLength || 3000, 3000));
    if (request !== generation.current || !alive.current || !chunks.length) return;
    setReading(id);
    let index = 0;
    const next = () => {
      if (request !== generation.current || !alive.current) return;
      if (index >= chunks.length) { setReading(null); return; }
      Speech.speak(chunks[index++], { language: voice.language, voice: voice.identifier, rate: .9,
        onDone: next, onError: () => { if (request === generation.current) { setReading(null); setMessage('No se pudo leer el texto en voz alta.'); } },
      });
    };
    next();
  };

  return <VoiceContext.Provider value={{ enabled, ready, canDictate, canRead: voice !== null, listening, reading,
    message, setEnabled, dictate, read, cancel, dismissMessage: () => setMessage(null) }}>{children}</VoiceContext.Provider>;
}

export function ReceptionVoiceProvider({ children, scope: identityScope }: { children: ReactNode; scope?: string }) {
  const { snapshot } = useReceptionSession();
  const user = snapshot?.user;
  const scope = identityScope ?? JSON.stringify([RECEPTION_API_URL, user?.businessId ?? 0, user?.id ?? 0]);
  return <ScopedVoice key={scope} scope={scope}>{children}</ScopedVoice>;
}

export const useReceptionVoice = () => useContext(VoiceContext);
