import type { AssistantTask, AssistantChatTurn } from './assistantChat';
import type { AssistantInventoryReference } from './assistantInventory';

export const ASSISTANT_HISTORY_LIMIT = 20;
export const ASSISTANT_TURN_LIMIT = 40;
export const ASSISTANT_MEMORY_LIMIT = 1800;
export type AssistantMemory = {
  selectedPhotoIndex?: number;
  productDraft?: import('./assistantState').AssistantProductDraft;
  lastExecution?: import('./assistantState').AssistantExecutionState;
  importId?: string;
  selectedInventory?: AssistantInventoryReference[];
  lastInventory?: { source: 'articles' | 'reception' | 'supplier_catalog' | 'all' | null; query: string | null; message: string;
    status: 'found' | 'empty' | 'ready' | 'needs_input'; products: AssistantInventoryReference[] };
  summary?: string;
  lastTask?: AssistantTask;
  taskStatus?: 'review' | 'completed' | 'cancelled';
  selectedProducts?: { id: number; name: string }[];
  lastResult?: {
    kind: 'find_products' | 'change_prices'; source: 'articles'; query: string | null;
    status: 'found' | 'empty' | 'needs_input' | 'ready'; message: string;
    products: { id: number; name: string; price: number }[];
  };
};
export type AssistantStoredTurn = AssistantChatTurn & { attachmentLabel?: string; context?: string };
export type AssistantConversationContent = {
  id: string;
  changeId: string;
  title: string;
  turns: AssistantStoredTurn[];
  memory: AssistantMemory;
};
export type AssistantRemoteThread = AssistantConversationContent & { revision: number; updatedAt: string };
export type AssistantHistoryWrite = { baseRevision: number; conversation: AssistantConversationContent };
export type AssistantHistoryResponse = { state: 'saved' | 'conflict'; thread: AssistantRemoteThread };
