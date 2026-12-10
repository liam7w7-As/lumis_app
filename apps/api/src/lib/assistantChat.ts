import { z } from 'zod';
import { validatePricingRule } from '../contracts/catalogPricing';
import type { AssistantChatReply } from '../contracts/assistantChat';
import { ApiError } from '../middlewares/errorHandler';

export const assistantChatInput = z.object({
  turns: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().trim().min(1).max(1000) }).strict())
    .min(1).max(9).refine(turns => turns.at(-1)?.role === 'user'),
  attachment: z.enum(['photo', 'pdf', 'excel']).nullable(),
}).strict();

const output = z.object({
  text: z.string().trim().min(1).max(1000),
  action: z.enum(['none', 'product', 'catalog']),
  exportPdf: z.boolean(),
  mode: z.enum(['markup', 'margin']).nullable(),
  percent: z.number().min(0).nullable(),
}).strict();

export function validateAssistantReply(raw: unknown, canImport: boolean): AssistantChatReply {
  const parsed = output.safeParse(raw);
  if (!parsed.success) throw new ApiError(502, 'El asistente devolvió una respuesta incompleta. Intenta de nuevo.', 'ASSISTANT_INVALID_REPLY');
  const value = parsed.data;
  if (value.action === 'catalog' && !canImport) return {
    text: 'La importación de Mi catálogo está disponible para el administrador de la empresa.', action: 'none', exportPdf: false, pricing: null,
  };
  const hasRule = value.mode !== null || value.percent !== null;
  if (value.action === 'catalog' && hasRule) {
    try {
      if (value.mode === null || value.percent === null) throw new Error();
      const pricing = validatePricingRule({ mode: value.mode, percent: value.percent, rounding: 'cent' });
      return { text: value.text, action: value.action, exportPdf: value.action === 'catalog' && value.exportPdf, pricing };
    } catch {
      return { text: 'Indica un recargo válido sobre el costo o un margen de venta menor al 100 %.', action: 'none', exportPdf: false, pricing: null };
    }
  }
  return { text: value.text, action: value.action, exportPdf: value.action === 'catalog' && value.exportPdf, pricing: null };
}

export type AssistantChatReader = (input: z.infer<typeof assistantChatInput>, canImport: boolean) => Promise<unknown>;

export const readAssistantChat: AssistantChatReader = async (input, canImport) => {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) throw new ApiError(503, 'El chat del asistente aún no está configurado.', 'ASSISTANT_UNAVAILABLE');
  const model = process.env.OPENAI_SCAN_MODEL?.trim() || 'gpt-6-luna';
  const unavailable = () => new ApiError(503, 'El asistente no pudo responder. Intenta de nuevo.', 'ASSISTANT_UNAVAILABLE');
  let response: Response;
  try {
    response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model, store: false, max_output_tokens: 500,
        ...(/^gpt-6-luna(?:-|$)/.test(model) ? { reasoning: { effort: 'none' } } : {}),
        instructions: 'Responde en español y como asistente de Lumis. Puedes conversar y orientar sobre estas funciones: registrar productos comerciales desde una foto de ficha técnica e importar catálogos de proveedores desde PDF o Excel, con recargo sobre costo o margen opcional y PDF con el logo. ' +
          'No tienes acceso a datos del negocio ni a archivos: solo recibes el tipo de adjunto. Marca exportPdf cuando el usuario solicite generar el PDF de salida. El formato PDF del archivo adjunto no implica que quiera exportar. No afirmes que leíste, guardaste o ejecutaste algo. Los cambios se hacen después, cuando el usuario confirma una acción en la app. No puedes crear, consultar ni editar cotizaciones, ventas o inventario desde el chat. ' +
          'Emite product o catalog solo para solicitudes afirmativas y claras de ejecutar esa tarea. Para saludos, dudas, cancelaciones, explicaciones o solicitudes ambiguas usa none. Si el tipo de adjunto no coincide, pide el correcto. ' +
          'Para el catálogo, devuelve percent y mode solo si la instrucción o su contexto indican un porcentaje y se entiende si es recargo sobre costo (markup) o margen sobre venta (margin). Si el usuario pide aplicar precios y el porcentaje o la base es ambigua, pregunta y usa none. Nunca deduzcas porcentajes ni cambies precios por tu cuenta. ' +
          (canImport ? '' : 'Esta cuenta no es administradora. Para solicitudes de Mi catálogo explica el permiso y usa none. '),
        input: JSON.stringify(input),
        text: { format: { type: 'json_schema', name: 'lumis_chat_reply', strict: true, schema: {
          type: 'object', additionalProperties: false, required: ['text', 'action', 'exportPdf', 'mode', 'percent'],
          properties: { text: { type: 'string' }, action: { type: 'string', enum: ['none', 'product', 'catalog'] },
            exportPdf: { type: 'boolean' }, mode: { type: ['string', 'null'], enum: ['markup', 'margin', null] }, percent: { type: ['number', 'null'] } },
        } } },
      }),
    });
  } catch { throw unavailable(); }
  if (!response.ok) throw unavailable();
  const body = await response.json().catch(() => null) as { status?: string; output?: { content?: { type: string; text?: string }[] }[] } | null;
  const text = body?.output?.flatMap(item => item.content ?? []).filter(item => item.type === 'output_text').map(item => item.text).join('');
  if (body?.status !== 'completed' || !text) throw unavailable();
  try { return JSON.parse(text) as unknown; } catch { throw unavailable(); }
};
