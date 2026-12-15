import type { AssistantTask } from './assistantChat';

export const ASSISTANT_WORKFLOW_LIMIT = 3;
export const assistantWorkflowKinds = ['product_sheet', 'draft_quote', 'draft_sale', 'edit_quote', 'edit_sale',
  'convert_quote', 'delivery', 'add_payment'] as const;
export type AssistantWorkflowStep = { task: AssistantTask; from: 'product' | 'quote' | 'sale' | null };
export type AssistantWorkflowArtifact = { kind: 'product' | 'quote' | 'sale'; id: number };
/** Declarative intentions only. Every step is looked up again and explicitly confirmed. */
export type AssistantWorkflow = {
  steps: AssistantWorkflowStep[];
  completed: number;
  total: number;
  artifacts: Partial<Record<AssistantWorkflowArtifact['kind'], number>>;
};
