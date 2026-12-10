import type { CatalogPricingRule } from './catalogPricing';

export type AssistantAttachmentKind = 'photo' | 'pdf' | 'excel';
export type AssistantChatTurn = { role: 'user' | 'assistant'; text: string };
export type AssistantChatReply = {
  text: string;
  action: 'none' | 'product' | 'catalog';
  exportPdf: boolean;
  pricing: CatalogPricingRule | null;
};
