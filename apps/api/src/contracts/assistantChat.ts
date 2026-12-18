import type { CatalogPricingRule } from './catalogPricing';
import type { AssistantDocumentIntent } from './assistantDocuments';
import type { AssistantProductSheetIntent } from './assistantProductSheet';
import type { AssistantWorkflowStep } from './assistantWorkflow';
import type { AssistantInventoryIntent } from './assistantInventory';
import type { AssistantImportIntent } from './assistantImport';

export type AssistantAttachmentKind = 'photo' | 'pdf' | 'excel';
export type AssistantChatTurn = { role: 'user' | 'assistant'; text: string };
export const assistantTaskKinds = ['find_products', 'change_prices', 'draft_quote', 'find_sales', 'add_payment',
  'delivery', 'receive_lot', 'dashboard', 'compare_catalog', 'find_quotes', 'draft_sale', 'edit_quote', 'edit_sale', 'convert_quote', 'product_sheet', 'find_inventory', 'edit_inventory', 'edit_supplier'] as const;
export type AssistantTask = {
  kind: typeof assistantTaskKinds[number];
  query?: string | null;
  target?: string | null;
  client?: string | null;
  reference?: number | null;
  amount?: number | null;
  quantity?: number | null;
  unitCost?: number | null;
  date?: string | null;
  period?: 'hoy' | 'semana' | 'mes' | null;
  pendingOnly?: boolean | null;
  lines?: { query: string | null; id: number | null; value: number | null }[] | null;
  document?: AssistantDocumentIntent | null;
  sheet?: AssistantProductSheetIntent | null;
  inventory?: AssistantInventoryIntent | null;
  supplier?: import('./assistantSupplier').AssistantSupplierIntent | null;
};
export type AssistantChatReply = {
  product?: import('./assistantState').AssistantProductFields;
  photoIndex?: number;
  fileImport?: AssistantImportIntent;
  nextSteps?: AssistantWorkflowStep[];
  cancelTask?: boolean;
  text: string;
  action: 'none' | 'product' | 'catalog';
  exportPdf: boolean;
  pricing: CatalogPricingRule | null;
  task?: AssistantTask;
};

export const ASSISTANT_PHOTO_BYTES = 500_000;
export const assistantFirstName = (name?: string | null) => name?.trim().split(/\s+/, 1)[0]?.slice(0, 60) || '';
