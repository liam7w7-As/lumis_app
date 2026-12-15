import type { CatalogPricingRule } from './catalogPricing';
import type { AssistantInventoryProduct, AssistantInventorySource } from './assistantInventory';

export const ASSISTANT_IMPORT_ROWS = 2000;
export const IMPORT_REPLACE_FIELDS = ['name','sku','description','unit','brand','origin','cost','salePrice','photo'] as const;
export type ImportReplaceField = typeof IMPORT_REPLACE_FIELDS[number];
export type ImportDecision = 'ask' | 'keep' | 'update' | 'new';
export type AssistantImportRow = {
  id: string; position: number; name: string; sku: string; description: string; unit: string; brand: string; origin: string;
  cost: number | null; salePrice: number | null; quantity: number | null; hasPhoto: boolean; excluded: boolean;
  decision: ImportDecision; replaceFields: ImportReplaceField[]; matchId: string | null; expectedVersion: string | null;
};
export type AssistantImportSettings = {
  destination: AssistantInventorySource | null; supplierName: string; catalogName: string; catalogId: string | null;
  categoryName: string; receivedOn: string; currency: string; pricing: CatalogPricingRule | null; mergeRepeated: boolean;
};
export type AssistantImportDraft = {
  id: string; mode: 'catalog' | 'purchase'; sourceName: string; revision: number;
  rows: AssistantImportRow[]; settings: AssistantImportSettings; complete: boolean; partial: boolean;
  nextPage: number; saved: { operationId: string; created: number; updated: number; kept: number; lots: number; catalogId: string | null } | null;
};
export type AssistantImportIntent = {
  settings?: Partial<{ [K in keyof AssistantImportSettings]: AssistantImportSettings[K] | null }> | null;
  selector?: { ids?: string[] | null; query?: string | null; all?: boolean | null } | null;
  row?: Partial<{ [K in 'name'|'sku'|'description'|'unit'|'brand'|'origin'|'quantity'|'cost'|'salePrice'|'excluded']: AssistantImportRow[K] | null }> | null;
  decision?: ImportDecision | null; replaceFields?: ImportReplaceField[] | null; matchId?: string | null;
  finishPartial?: boolean | null;
};
export type AssistantImportReviewedRow = AssistantImportRow & { candidates: AssistantInventoryProduct[]; repeatedWith: string | null; issues: string[] };
export type AssistantImportReview = Omit<AssistantImportDraft,'rows'> & {
  rows: AssistantImportReviewedRow[]; total: number; included: number; duplicateCount: number; photos: number; pending: number;
  issues: string[]; ready: boolean; page: number; pageSize: number; targetCurrency: string;
};
