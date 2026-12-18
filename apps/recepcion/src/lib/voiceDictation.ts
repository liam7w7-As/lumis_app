import { chooseSpanishLocale, spokenNumber } from './spanishVoice';

export type VoiceTarget = { id: string; numeric?: boolean; maxLength?: number; onResult(text: string): void };
export type VoiceState = { listening: string | null; preparing: boolean; processing: boolean; message: string | null };
export type VoiceTranscribe = (base64: string, format: 'm4a' | 'webm', signal: AbortSignal) => Promise<string>;
type Subscription = { remove(): void };
export interface NativeVoice {
  isRecognitionAvailable(): boolean;
  supportsOnDeviceRecognition(): boolean;
  getSupportedLocales(options: object): Promise<{ locales: string[]; installedLocales: string[] }>;
  requestPermissionsAsync(): Promise<{ granted: boolean }>;
  getStateAsync(): Promise<string>;
  abort(): void;
  stop(): void;
  start(options: { lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
    requiresOnDeviceRecognition: boolean; addsPunctuation: boolean }): void;
  addListener(name: string, listener: (event: any) => void): Subscription;
}
export interface VoiceCapture {
  permission(): Promise<{ granted: boolean }>;
  prepare(): Promise<void>;
  start(): void;
  stop(): Promise<void>;
  consume(): Promise<{ base64: string; format: 'm4a' | 'webm' }>;
  discard(): Promise<void>;
}

// Only one of the chat composer and Reception's forms may own the microphone.
let releaseOwner: (() => void) | null = null;
export function createVoiceDictation(options: {
  native?: NativeVoice | null; capture: VoiceCapture; online(): boolean;
  transcribe?: VoiceTranscribe; changed(state: VoiceState): void;
}) {
  let state: VoiceState = { listening: null, preparing: false, processing: false, message: null };
  let revision = 0, disposed = false, permissionRequests = 0;
  let target: VoiceTarget | null = null, captureStarted = false, usingNative = false;
  let nativeSubscriptions: Subscription[] = [];
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let finishTimeout: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | null = null;
  let stopping = Promise.resolve();
  let partial = '';
  let locales: { locales: string[]; installedLocales: string[] } = { locales: [], installedLocales: [] };
  const native = options.native;
  void native?.getSupportedLocales({}).then(value => { locales = value; }).catch(() => {});
  const update = (next: Partial<VoiceState>) => { state = { ...state, ...next }; if (!disposed) options.changed(state); };
  const clearSubscriptions = () => { nativeSubscriptions.forEach(item => item.remove()); nativeSubscriptions = []; };
  const clearTimers = () => { clearTimeout(timeout); clearTimeout(finishTimeout); };
  const nativeAvailable = () => { try { return native?.isRecognitionAvailable() ?? false; } catch { return false; } };
  const localLocale = () => {
    try { return native?.supportsOnDeviceRecognition() ? chooseSpanishLocale(locales.installedLocales.filter(item => /^es(?:[-_]|$)/i.test(item))) : ''; }
    catch { return ''; }
  };
  const cancel = () => {
    revision++; target = null; clearTimers(); clearSubscriptions(); controller?.abort(); controller = null;
    const stopCapture = captureStarted; captureStarted = false;
    const stopNative = usingNative; usingNative = false;
    if (stopNative) { try { native?.abort(); } catch { /* A service can disappear after permission changes. */ } }
    stopping = stopping.catch(() => {}).then(async () => {
      if (stopCapture) { await options.capture.stop().catch(() => {}); await options.capture.discard().catch(() => {}); }
      if (stopNative && native) {
        for (let attempt = 0; attempt < 40; attempt++) {
          if (await native.getStateAsync().catch(() => 'inactive') === 'inactive') break;
          await new Promise(resolve => setTimeout(resolve, 25));
        }
      }
    });
    if (releaseOwner === cancel) releaseOwner = null;
    update({ listening: null, preparing: false, processing: false });
  };
  const current = (request: number) => request === revision && !disposed && target !== null;
  const fail = (request: number, message: string) => {
    if (!current(request)) return;
    cancel(); update({ message });
  };
  const deliver = (request: number, transcript: string) => {
    if (!current(request)) return;
    const active = target!;
    const text = active.numeric ? spokenNumber(transcript.trim()) : transcript.trim();
    cancel();
    if (!text) update({ message: active.numeric ? 'No se identificó un número claro. Dicta solo la cantidad o el precio.'
      : 'No se reconoció una frase. Acerca el micrófono y vuelve a intentarlo.' });
    else active.onResult(active.maxLength ? text.slice(0, active.maxLength) : text);
  };
  const finish = async () => {
    const request = revision;
    if (!current(request) || state.processing || state.preparing) return;
    clearTimers(); update({ processing: true });
    if (usingNative) {
      try { native!.stop(); } catch { fail(request, 'No se pudo terminar el dictado. Inténtalo de nuevo.'); }
      if (!current(request)) return;
      finishTimeout = setTimeout(() => {
        if (partial) deliver(request, partial);
        else fail(request, 'No se reconoció una frase. Puedes volver a intentarlo.');
      }, 2000);
      return;
    }
    const transcription = new AbortController(); controller = transcription;
    try {
      const stopped = options.capture.stop();
      stopping = stopping.catch(() => {}).then(() => stopped);
      await stopped;
      if (!current(request)) return;
      const audio = await options.capture.consume();
      if (!current(request)) return;
      await options.capture.discard();
      if (!current(request)) return;
      captureStarted = false;
      const text = await options.transcribe!(audio.base64, audio.format, transcription.signal);
      deliver(request, text);
    } catch (cause) {
      if (current(request)) fail(request, cause instanceof Error ? cause.message : 'No se pudo transcribir la voz. Inténtalo de nuevo.');
    } finally { if (current(request)) await options.capture.discard().catch(() => {}); }
  };
  const dictate = async (input: VoiceTarget) => {
    if (disposed) return;
    if (target?.id === input.id) { if (!permissionRequests && !state.preparing) await finish(); return; }
    releaseOwner?.(); cancel(); releaseOwner = cancel;
    const request = revision;
    target = input; partial = ''; update({ preparing: true, message: null });
    try {
      await stopping;
      if (!current(request)) return;
      const spanishLocal = locales.installedLocales.some(item => /^es(?:[-_]|$)/i.test(item)) ? localLocale() : '';
      const useNative = nativeAvailable() && (!!spanishLocal || !options.transcribe);
      if (!useNative && (!options.online() || !options.transcribe)) {
        throw Error('Este dispositivo necesita internet para dictar. Puedes seguir escribiendo.');
      }
      if (useNative && !options.online() && !spanishLocal) throw Error('Descarga el reconocimiento de español del dispositivo para dictar sin conexión.');
      permissionRequests++;
      let permission;
      try { permission = await (useNative ? native!.requestPermissionsAsync() : options.capture.permission()); }
      finally { permissionRequests--; }
      if (!current(request)) return;
      if (!permission.granted) throw Error('Permite el micrófono en Ajustes para usar el dictado.');
      if (useNative) {
        usingNative = true;
        nativeSubscriptions = [native!.addListener('result', event => {
          if (!current(request)) return;
          partial = event.results?.[0]?.transcript?.trim() || partial;
          if (event.isFinal && partial) deliver(request, partial);
        }), native!.addListener('end', () => {
          if (!current(request)) return;
          // Some Android services finish with their last partial result.
          finishTimeout = setTimeout(() => { if (partial) deliver(request, partial);
            else fail(request, 'No se reconoció una frase. Puedes volver a intentarlo.'); }, 150);
        }), native!.addListener('error', event => {
          fail(request, event.error === 'not-allowed' ? 'Permite el micrófono y el reconocimiento de voz en Ajustes.'
            : event.error === 'network' ? 'El servicio de voz necesita conexión. Inténtalo con internet.'
              : 'No se pudo reconocer la voz. Inténtalo de nuevo.');
        })];
        update({ listening: input.id, preparing: false, processing: false });
        native!.start({ lang: spanishLocal || chooseSpanishLocale(locales.locales), interimResults: true, continuous: false,
          maxAlternatives: 1, requiresOnDeviceRecognition: !!spanishLocal, addsPunctuation: !input.numeric });
      } else {
        captureStarted = true;
        const prepared = options.capture.prepare();
        // A navigation/cancel while native preparation is pending must finish cleanup
        // before another field starts a recorder on the same audio session.
        stopping = stopping.catch(() => {}).then(() => prepared);
        await prepared;
        if (!current(request)) return;
        options.capture.start(); update({ listening: input.id, preparing: false, processing: false });
      }
      if (current(request)) timeout = setTimeout(() => { void finish(); }, 60000);
    } catch (cause) {
      fail(request, cause instanceof Error ? cause.message : 'No se pudo iniciar el dictado.');
    }
  };
  return { dictate, cancel, finish,
    available: () => nativeAvailable() || options.online() && !!options.transcribe,
    activate: () => { disposed = false; },
    isRequestingPermission: () => permissionRequests > 0,
    dismissMessage: () => update({ message: null }),
    dispose: () => { disposed = true; cancel(); },
  };
}
