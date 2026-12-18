import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import { createVoiceDictation, type NativeVoice, type VoiceState, type VoiceTarget, type VoiceTranscribe } from './voiceDictation';

const native = requireOptionalNativeModule<NativeVoice>('ExpoSpeechRecognition');
const recordingOptions = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, sampleRate: 24000, bitRate: 48000 };

/** Dictation writes only to the chosen field; it never sends chat messages or saves forms. */
export function useVoiceDictation({ active, scope, online, transcribe }: {
  active: boolean; scope: string; online: boolean; transcribe?: VoiceTranscribe;
}) {
  const recorder = useAudioRecorder(recordingOptions);
  const options = useRef({ online, transcribe });
  const [state, setState] = useState<VoiceState>({ listening: null, preparing: false, processing: false, message: null });
  const [availability, setAvailability] = useState(0);
  const activeRef = useRef(active);
  useLayoutEffect(() => { options.current = { online, transcribe }; activeRef.current = active; }, [online, transcribe, active]);
  const current = useMemo(() => createVoiceDictation({ native, online: () => options.current.online,
    transcribe: async (...args) => {
      if (!options.current.transcribe) throw Error('El dictado por internet no está disponible.');
      return options.current.transcribe(...args);
    }, changed: setState, capture: {
      permission: () => AudioModule.requestRecordingPermissionsAsync(),
      prepare: async () => { await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true }); await recorder.prepareToRecordAsync(); },
      start: () => recorder.record({ forDuration: 60 }), stop: () => recorder.stop(),
      consume: async () => {
        const uri = recorder.uri;
        if (!uri) throw Error('No se pudo recuperar la grabación. Vuelve a dictar.');
        if (Platform.OS === 'web') {
          const data = await (await fetch(uri)).arrayBuffer();
          if (data.byteLength > 1_000_000) throw Error('La grabación supera 1 MB. Dicta un mensaje más corto.');
          let binary = ''; for (const byte of new Uint8Array(data)) binary += String.fromCharCode(byte);
          return { base64: btoa(binary), format: 'webm' };
        }
        const file = new File(uri);
        if (file.size > 1_000_000) throw Error('La grabación supera 1 MB. Dicta un mensaje más corto.');
        return { base64: await file.base64(), format: 'm4a' };
      },
      discard: async () => {
        if (Platform.OS !== 'web' && recorder.uri) { const file = new File(recorder.uri); if (file.exists) await file.delete(); }
        await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
      },
    } }), [recorder]);
  useLayoutEffect(() => {
    // Both account/thread changes and navigation close an unfinished dictation.
    current.cancel();
    return () => current.cancel();
  }, [current, active, scope]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'background' || next === 'inactive' && !current.isRequestingPermission()) current.cancel();
      else if (next === 'active') setAvailability(value => value + 1);
    });
    return () => { subscription.remove(); current.cancel(); };
  }, [current]);
  useEffect(() => { current.activate(); return () => current.dispose(); }, [current]);
  // Include the counter to refresh native availability after returning from system settings.
  const available = availability >= 0 && (nativeAvailable() || online && !!transcribe);
  const dictate = (input: VoiceTarget) => activeRef.current ? current.dictate(input) : Promise.resolve();
  return { ...state, available, dictate,
    cancel: current.cancel, dismissMessage: current.dismissMessage };
}
function nativeAvailable() { try { return native?.isRecognitionAvailable() ?? false; } catch { return false; } }
