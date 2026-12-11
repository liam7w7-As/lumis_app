import type { CatalogPricingRule } from './catalogPricing';

export type AssistantAttachmentKind = 'photo' | 'pdf' | 'excel';
export type AssistantChatTurn = { role: 'user' | 'assistant'; text: string };
export type AssistantChatReply = {
  text: string;
  action: 'none' | 'product' | 'catalog';
  exportPdf: boolean;
  pricing: CatalogPricingRule | null;
};

export const ASSISTANT_PHOTO_BYTES = 500_000;
export const assistantFirstName = (name?: string | null) => name?.trim().split(/\s+/, 1)[0]?.slice(0, 60) || '';
