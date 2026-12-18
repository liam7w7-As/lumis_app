export type AssistantProductFields = {
  name?: string | null; price?: number | null; description?: string | null; unit?: string | null;
  code?: string | null; brand?: string | null; origin?: string | null; purchasePrice?: number | null; supplierName?: string | null;
};
export type AssistantProductDraft = {
  id: string; scanId?: string; photoIndex?: number; createSeparate?: boolean; fields: AssistantProductFields; receiptRead: boolean;
  status: 'collecting' | 'reading' | 'review' | 'saving' | 'saved' | 'failed' | 'outcome_unknown';
  productId?: number; message?: string;
};
export type AssistantExecutionState = {
  action: string; status: 'needs_input' | 'ready' | 'saved' | 'failed' | 'outcome_unknown'; message: string; code?: string;
};
export const ASSISTANT_PHOTO_LIMIT = 6;
export const mergeAssistantProductFields = (previous: AssistantProductFields, next?: AssistantProductFields | null): AssistantProductFields => ({
  ...previous, ...Object.fromEntries(Object.entries(next ?? {}).filter(([, value]) => value !== null && value !== undefined)),
});
export function isProductContinuation(text: string) {
  const value = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  if (/\b(?:no|cancelar|cancela|olvida|deten|borra)\b/.test(value)) return false;
  if (/^si[.!]*$/.test(value)) return true;
  return /^(?:si[,.!\s]*)?(?:hazlo|crealo|registralo|agregalo|anadelo|crea(?:r)?\s+(?:el|este|ese|un)\s+(?:producto|articulo)|registra(?:r)?\s+(?:el|este|ese|un)\s+(?:producto|articulo))\b/.test(value);
}
