import { z } from 'zod';
import { ASSISTANT_WORKFLOW_LIMIT, assistantWorkflowKinds } from '../contracts/assistantWorkflow';
import { assistantProductSheetTaskOutput, assistantTaskSchema } from './assistantIntent';

export const assistantWorkflowStepSchema = z.object({
  task: assistantTaskSchema.refine(task => (assistantWorkflowKinds as readonly string[]).includes(task.kind), 'Ese paso no se puede encadenar.'),
  from: z.enum(['product', 'quote', 'sale']).nullable(),
}).strict();
export const assistantNextStepsSchema = z.array(assistantWorkflowStepSchema).max(ASSISTANT_WORKFLOW_LIMIT);
export const assistantWorkflowSchema = z.object({
  steps: assistantNextStepsSchema,
  completed: z.number().int().min(0).max(ASSISTANT_WORKFLOW_LIMIT + 1),
  total: z.number().int().min(2).max(ASSISTANT_WORKFLOW_LIMIT + 1),
  artifacts: z.object({ product: z.number().int().positive().safe().optional(), quote: z.number().int().positive().safe().optional(),
    sale: z.number().int().positive().safe().optional() }).strict(),
}).strict().refine(flow => flow.completed <= flow.total && flow.steps.length === flow.total - Math.max(1, flow.completed), 'Progreso de tarea inválido.');

export const assistantNextStepsOutput = { type: ['array', 'null'], maxItems: ASSISTANT_WORKFLOW_LIMIT,
  items: { type: 'object', additionalProperties: false, required: ['task', 'from'], properties: {
    task: { ...assistantProductSheetTaskOutput.anyOf[1], properties: { ...assistantProductSheetTaskOutput.anyOf[1].properties,
      kind: { type: 'string', enum: assistantWorkflowKinds } } },
    from: { type: ['string', 'null'], enum: ['product', 'quote', 'sale', null] },
  } },
};
export const assistantWorkflowInstructions =
  'Puedes encadenar hasta cuatro pasos SOLO cuando el usuario los pide expresamente juntos. action/task es el primer paso y nextSteps contiene únicamente los siguientes, en orden (máximo tres). Para una sola tarea usa nextSteps=null. Nunca añadas ventas, conversiones, abonos ni entregas por iniciativa propia. ' +
  'El primer paso debe ser registrar el producto, generar una ficha o una modificación que admita confirmación; una búsqueda o consulta no inicia una secuencia. Los pasos siguientes son intenciones, no acciones ya realizadas; cada uno se prepara con datos actuales y requiere su propia confirmación. from=product usa el artículo realmente registrado/seleccionado; from=quote usa la cotización realmente guardada; from=sale usa la venta realmente guardada. No inventes sus números: deja reference=null cuando se vincula el resultado anterior. ' +
  'Tras registrar una foto con action=product, para hacer su ficha usa nextSteps=[{from:product,task:product_sheet}]. La foto se conserva solo para ese artículo. Para cotizar ese artículo usa from=product y una única línea add sin productId/query/name, con la cantidad indicada; las demás líneas deben identificar sus propios productos. ' +
  'Para crear cotización y luego convertirla usa task=draft_quote y después convert_quote con from=quote. Para nota de entrega posterior usa delivery con from=sale. Para editar documentos recién creados usa edit_quote/from=quote o edit_sale/from=sale. Los pasos que identifican un producto/documento existente independientemente usan from=null. ' +
  'workflowContext describe los pasos pendientes del mismo chat, nunca confirmaciones nuevas. Si el usuario corrige una propuesta conserva en nextSteps los pasos posteriores que siga pidiendo. Si cambia de objetivo no arrastres pasos del objetivo anterior. Si pide cancelar usa cancelTask=true y nextSteps=null. ' +
  'No encadenes importaciones de Mi catálogo en esta versión; se revisan mediante su importación habitual. Compartir nunca es un paso automático: basta dejar el PDF listo con el botón Compartir; el usuario elige la app y el destinatario. No afirmes que enviaste el archivo.';
