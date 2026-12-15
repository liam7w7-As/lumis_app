import { z } from 'zod';
import { ApiError, badRequest } from '../middlewares/errorHandler';

export const VOICE_MAX_BYTES = 1_000_000;
export const voiceInput = z.object({
  source: z.enum(['assistant', 'reception', 'reception_legacy']),
  format: z.enum(['m4a', 'webm']),
  base64: z.string().min(16).max(Math.ceil(VOICE_MAX_BYTES / 3) * 4),
}).strict();
export type VoiceInput = z.infer<typeof voiceInput>;

/** Bounded, authenticated voice notes. The recording is forwarded, never stored. */
export function decodeVoice(input: VoiceInput) {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.base64)) {
    throw badRequest('No se pudo leer la grabación. Vuelve a dictar el mensaje.');
  }
  const audio = Buffer.from(input.base64, 'base64');
  if (audio.length < 32 || audio.length > VOICE_MAX_BYTES || audio.toString('base64') !== input.base64) {
    throw badRequest('La grabación no es válida o supera 1 MB. Dicta un mensaje más corto.');
  }
  const m4a = input.format === 'm4a' && audio.toString('ascii', 4, 8) === 'ftyp';
  const webm = input.format === 'webm' && audio.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (!m4a && !webm) throw badRequest('La grabación debe ser M4A o WebM.');
  return audio;
}

export type VoiceTranscriber = (input: VoiceInput, signal?: AbortSignal) => Promise<string>;
export const transcribeVoice: VoiceTranscriber = async (input, externalSignal) => {
  const audio = decodeVoice(input);
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) throw new ApiError(503, 'El dictado por internet aún no está configurado.', 'VOICE_UNAVAILABLE');
  const model = process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || 'gpt-transcribe';
  const body = new FormData();
  body.append('model', model);
  body.append('file', new Blob([new Uint8Array(audio)], { type: input.format === 'm4a' ? 'audio/mp4' : 'audio/webm' }), 'voz.' + input.format);
  // Current transcription models use plural language hints; keep optional legacy overrides usable.
  body.append(/^gpt-transcribe(?:-|$)/.test(model) ? 'languages[]' : 'language', 'es');
  const timeout = AbortSignal.timeout(45000);
  const signal = externalSignal ? AbortSignal.any([externalSignal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key }, body, signal,
    });
  } catch { throw new ApiError(503, 'No se pudo transcribir la voz. Revisa la conexión y vuelve a intentarlo.', 'VOICE_UNAVAILABLE'); }
  if (!response.ok) throw new ApiError(503, 'No se pudo transcribir la voz. Inténtalo de nuevo.', 'VOICE_UNAVAILABLE');
  const result = await response.json().catch(() => null) as { text?: unknown } | null;
  const text = typeof result?.text === 'string' ? result.text.trim() : '';
  if (!text) throw badRequest('No se reconoció una frase. Acerca el micrófono y vuelve a intentarlo.');
  if (text.length > 2000) throw badRequest('El dictado es demasiado largo. Divide la instrucción en mensajes más cortos.');
  return text;
};
