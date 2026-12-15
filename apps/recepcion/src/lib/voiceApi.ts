import type { VoiceTranscribe } from './voiceDictation';

export async function requestVoiceTranscription(apiUrl: string, token: string, source: 'assistant' | 'reception' | 'reception_legacy',
  ...[base64, format, signal]: Parameters<VoiceTranscribe>): Promise<string> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel);
  if (signal.aborted) controller.abort();
  const timeout = setTimeout(cancel, 50000);
  try {
    const response = await fetch(apiUrl.replace(/\/+$/, '') + '/api/voice/transcribe', {
      method: 'POST', signal: controller.signal,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ source, base64, format }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw Error(typeof payload?.error === 'string' ? payload.error : 'No se pudo transcribir la voz. Inténtalo de nuevo.');
    if (typeof payload?.text !== 'string' || !payload.text.trim()) throw Error('No se reconoció una frase. Vuelve a dictar.');
    return payload.text;
  } catch (cause) {
    if (cause instanceof Error && cause.name !== 'AbortError') throw cause;
    throw Error('No se pudo completar el dictado. Revisa la conexión y vuelve a intentarlo.');
  } finally { clearTimeout(timeout); signal.removeEventListener('abort', cancel); }
}
