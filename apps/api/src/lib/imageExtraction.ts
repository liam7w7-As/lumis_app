import { ApiError } from '../middlewares/errorHandler';

export const scannerAvailable = () => !!process.env.OPENAI_API_KEY?.trim();
export interface VisionImage { buffer: Buffer; ext: 'png' | 'jpeg' | 'webp'; additionalImages?: VisionImage[] }

export async function extractImageJson(image: VisionImage, options: {
  name: string;
  schema: object;
  instructions: string;
  prompt: string;
  unreadable(): Error;
  maxOutputTokens?: number;
}): Promise<unknown> {
  if (!scannerAvailable()) throw new ApiError(503, 'El escaneo aún no está configurado. Contacta con soporte.', 'SCANNER_UNAVAILABLE');
  const model = process.env.OPENAI_SCAN_MODEL?.trim() || 'gpt-6-luna';
  let response: Response;
  try {
    response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', signal: AbortSignal.timeout(65000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.OPENAI_API_KEY!.trim() },
      body: JSON.stringify({
        model, store: false, max_output_tokens: options.maxOutputTokens ?? 8000,
        ...(/^gpt-6-luna(?:-|$)/.test(model) ? { reasoning: { effort: 'none' } } : {}),
        instructions: options.instructions,
        input: [{ role: 'user', content: [
          { type: 'input_text', text: options.prompt },
          ...[image, ...(image.additionalImages ?? [])].map(photo => ({ type: 'input_image', image_url: `data:image/${photo.ext};base64,${photo.buffer.toString('base64')}`, detail: 'high' })),
        ] }],
        text: { format: { type: 'json_schema', name: options.name, strict: true, schema: options.schema } },
      }),
    });
  } catch {
    throw new ApiError(503, 'No se pudo conectar con el lector. Intenta de nuevo en unos momentos.', 'SCAN_PROVIDER_UNAVAILABLE');
  }
  if (!response.ok) throw new ApiError(503,
    response.status === 401 || response.status === 403
      ? 'El lector necesita revisión de su configuración. Contacta con soporte.'
      : 'El lector no está disponible en este momento. Intenta de nuevo.', 'SCAN_PROVIDER_UNAVAILABLE');
  const data = await response.json().catch(() => null) as {
    status?: string; output?: { content?: { type: string; text?: string }[] }[];
  } | null;
  if (!data || data.status !== 'completed' || !Array.isArray(data.output)) throw options.unreadable();
  const content = data.output.flatMap(item => Array.isArray(item?.content) ? item.content : []);
  if (content.some(item => item.type === 'refusal')) throw options.unreadable();
  const text = content.filter(item => item.type === 'output_text').map(item => item.text ?? '').join('');
  try { return JSON.parse(text) as unknown; } catch { throw options.unreadable(); }
}
