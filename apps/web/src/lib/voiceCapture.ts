export type VoiceStage = 'idle' | 'opening' | 'listening' | 'processing';
type Recording = { controller: AbortController; stream?: MediaStream; recorder?: MediaRecorder; timer?: ReturnType<typeof setTimeout> };
export type VoicePlatform = {
  supported(): boolean;
  format(): string | undefined;
  getStream(): Promise<MediaStream>;
  recorder(stream: MediaStream, format: string): MediaRecorder;
};
const browser: VoicePlatform = {
  supported: () => typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder === 'function',
  format: () => ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type)),
  getStream: () => navigator.mediaDevices.getUserMedia({ audio: true }),
  recorder: (stream, mimeType) => new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 }),
};
let releaseOwner: (() => void) | null = null;

export function createVoiceCapture(options: {
  transcribe(base64: string, format: 'm4a' | 'webm', signal: AbortSignal): Promise<string>;
  onText(text: string): void;
  onError(error: unknown): void;
}, platform = browser) {
  let stage: VoiceStage = 'idle', active: Recording | null = null;
  let handlers = { onText: options.onText, onError: options.onError };
  const listeners = new Set<() => void>();
  const change = (next: VoiceStage) => { stage = next; listeners.forEach(listener => listener()); };
  const release = (record: Recording) => { clearTimeout(record.timer); record.stream?.getTracks().forEach(track => track.stop()); };
  const cancel = () => {
    const record = active; active = null;
    if (record) {
      record.controller.abort();
      if (record.recorder?.state === 'recording') record.recorder.stop();
      release(record);
    }
    if (releaseOwner === cancel) releaseOwner = null;
    change('idle');
  };
  const start = async () => {
    if (active || !platform.supported()) return;
    releaseOwner?.(); releaseOwner = cancel;
    const record: Recording = { controller: new AbortController() };
    active = record; change('opening');
    const { signal } = record.controller;
    try {
      const format = platform.format();
      if (!format) throw Error('Este navegador no admite dictado en WebM o M4A.');
      record.stream = await platform.getStream();
      if (signal.aborted) { release(record); return; }
      const recorder = platform.recorder(record.stream, format);
      record.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => { if (!signal.aborted) { cancel(); handlers.onError(Error('El micrófono dejó de grabar. Vuelve a intentarlo.')); } };
      recorder.onstop = () => {
        release(record);
        if (signal.aborted) return;
        change('processing');
        void (async () => {
          const blob = new Blob(chunks);
          if (!blob.size || blob.size > 1_000_000) throw Error('No se recibió una grabación válida. Dicta una frase más corta y vuelve a intentarlo.');
          const bytes = new Uint8Array(await blob.arrayBuffer());
          if (signal.aborted) return;
          let binary = '';
          for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
          const text = await options.transcribe(btoa(binary), format.startsWith('audio/mp4') ? 'm4a' : 'webm', signal);
          if (!signal.aborted) handlers.onText(text);
        })().catch(error => { if (!signal.aborted) handlers.onError(error); }).finally(() => { if (active === record) cancel(); });
      };
      recorder.start(); change('listening');
      record.timer = setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, 45000);
    } catch (error) {
      if (!signal.aborted) {
        cancel();
        handlers.onError(error instanceof DOMException ? Error(error.name === 'NotFoundError' ? 'No se encontró un micrófono conectado.' : 'No se pudo abrir el micrófono. Revisa el permiso del navegador.') : error);
      }
    }
  };
  return { start, cancel, supported: platform.supported,
    setCallbacks(onText: (text: string) => void, onError: (error: unknown) => void) { handlers = { onText, onError }; },
    stop() { if (active?.recorder?.state === 'recording') active.recorder.stop(); },
    getSnapshot: () => stage,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
