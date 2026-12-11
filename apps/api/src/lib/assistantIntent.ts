import { z } from 'zod';
import { assistantTaskKinds } from '../contracts/assistantChat';

const text = z.string().trim().min(1).max(150).nullable();
const id = z.number().int().positive().safe().nullable();
const number = z.number().min(0).max(9999999999.99).nullable();
export const assistantTaskSchema = z.object({
  kind: z.enum(assistantTaskKinds), query: text.optional(), target: text.optional(), client: text.optional(),
  reference: id.optional(), amount: number.optional(), quantity: number.optional(), unitCost: number.optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), period: z.enum(['hoy', 'semana', 'mes']).nullable().optional(),
  pendingOnly: z.boolean().nullable().optional(),
  lines: z.array(z.object({ query: text, id, value: number }).strict()).max(16).nullable().optional(),
}).strict();

const nullable = (type: string) => ({ type: [type, 'null'] });
const taskProperties = {
  kind: { type: 'string', enum: assistantTaskKinds }, query: nullable('string'), target: nullable('string'), client: nullable('string'),
  reference: nullable('integer'), amount: nullable('number'), quantity: nullable('number'), unitCost: nullable('number'), date: nullable('string'),
  period: { type: ['string', 'null'], enum: ['hoy', 'semana', 'mes', null] }, pendingOnly: nullable('boolean'),
  lines: { type: ['array', 'null'], items: {
    type: 'object', additionalProperties: false, required: ['query', 'id', 'value'],
    properties: { query: nullable('string'), id: nullable('integer'), value: nullable('number') },
  } },
};
export const assistantTaskOutput = { anyOf: [{ type: 'null' }, {
  type: 'object', additionalProperties: false, required: Object.keys(taskProperties), properties: taskProperties,
}] };

export const assistantTaskInstructions =
  'Para solicitudes sobre datos de la empresa, emite task; la app consulta y presenta los resultados o la revisión. Nunca inventes identificadores, montos, fechas, cantidades ni resultados. Usa null para datos no indicados. ' +
  'find_products: query contiene el tipo, nombre, código o características, vacío para todos. Para plurales usa un término singular si es natural. change_prices: query opcional, lines con identificador real o nombre y value igual al precio nuevo; amount solo si todos los seleccionados deben recibir el mismo precio, nunca lo apliques a todos los resultados sin que el usuario elija. ' +
  'draft_quote: client es el nombre; lines contiene identificador o nombre y value es la cantidad. find_sales: client o query es el nombre, pendingOnly indica saldo pendiente. add_payment: reference es el número # de venta y amount el monto, nunca deducido. delivery: reference es el número # de venta. ' +
  'receive_lot: query es el producto de Recepción, target el proveedor, quantity y unitCost son los datos del nuevo lote, date es YYYY-MM-DD solamente si fue explícita. Usa dashboard con period hoy, semana o mes. ' +
  'compare_catalog: query es el nombre del catálogo anterior y target el catálogo nuevo si ambos ya existen. Si hay PDF o Excel, conserva action=catalog y emite también compare_catalog para preparar la comparación del adjunto antes de guardarlo. ' +
  'Usa action=none para los demás tasks. Pide el dato faltante cuando la intención sea ambigua, y usa task=null en saludos, dudas y explicaciones generales. Escribe una frase breve y natural antes de la consulta o revisión.';
