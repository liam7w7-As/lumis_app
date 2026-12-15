import type { AssistantTask } from '../../../api/src/contracts/assistantChat';
import { ASSISTANT_WORKFLOW_LIMIT, type AssistantWorkflow, type AssistantWorkflowArtifact, type AssistantWorkflowStep } from '../../../api/src/contracts/assistantWorkflow';

export const createAssistantWorkflow = (steps?: AssistantWorkflowStep[]): AssistantWorkflow | undefined =>
  steps?.length && steps.length <= ASSISTANT_WORKFLOW_LIMIT ? { steps, completed: 0, total: steps.length + 1, artifacts: {} } : undefined;

export function advanceAssistantWorkflow(flow: AssistantWorkflow, artifact?: AssistantWorkflowArtifact): AssistantWorkflow {
  if (flow.completed >= flow.total) throw Error('Esta tarea ya está terminada.');
  return { ...flow, completed: flow.completed + 1,
    steps: flow.completed ? flow.steps.slice(1) : flow.steps,
    artifacts: { ...flow.artifacts, ...(artifact ? { [artifact.kind]: artifact.id } : {}) } };
}

export function resolveAssistantWorkflowStep(step: AssistantWorkflowStep, artifacts: AssistantWorkflow['artifacts']): AssistantTask {
  const task = step.task;
  if (!step.from) return task;
  const id = artifacts[step.from];
  if (!id || !Number.isSafeInteger(id) || id <= 0) throw Error('Este paso necesita el resultado confirmado del paso anterior. Ajusta la petición en el chat.');
  if (step.from === 'product') {
    if (task.kind === 'product_sheet') {
      if (task.sheet?.source === 'reception' || task.sheet?.receptionId || task.reference && task.reference !== id)
        throw Error('La ficha debe usar el artículo confirmado, sin mezclarlo con Recepción.');
      return { ...task, reference: id, sheet: { ...task.sheet, source: 'products' } };
    }
    if (task.kind === 'draft_quote' || task.kind === 'draft_sale') {
      const items = task.document?.items;
      const placeholders = items?.filter(item => item.action === 'add' && !item.productId && !item.query && !item.name) ?? [];
      if (placeholders.length !== 1) throw Error('Indica qué línea y cantidad deben usar el artículo registrado.');
      return { ...task, document: { ...task.document, items: items!.map(item => item === placeholders[0] ? { ...item, productId: id } : item) } };
    }
  } else {
    const allowed = step.from === 'quote' ? ['edit_quote', 'convert_quote'] : ['edit_sale', 'delivery', 'add_payment'];
    if (allowed.includes(task.kind)) {
      if (task.reference && task.reference !== id) throw Error('El documento indicado no coincide con el resultado confirmado.');
      return { ...task, reference: id };
    }
  }
  throw Error('Ese paso no admite el resultado anterior. Corrige la petición en el chat.');
}

export const assistantWorkflowLabel = (task: AssistantTask): string => (({
  product_sheet: 'Preparar ficha comercial', draft_quote: 'Crear cotización', draft_sale: 'Crear venta',
  edit_quote: 'Editar cotización', edit_sale: 'Editar venta', convert_quote: 'Convertir cotización en venta',
  delivery: 'Preparar nota de entrega', add_payment: 'Registrar abono',
} as Record<string, string>)[task.kind] ?? 'Preparar siguiente paso');
