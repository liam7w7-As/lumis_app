export const assistantInventorySources = ['articles', 'reception', 'supplier_catalog'] as const;
export type AssistantInventorySource = typeof assistantInventorySources[number];
export const assistantInventoryLabels: Record<AssistantInventorySource, string> = {
  articles: 'Artículos', reception: 'Recepción', supplier_catalog: 'Mi catálogo',
};
export type AssistantInventoryReference = { source: AssistantInventorySource; id: string; name: string };
export type AssistantInventoryPatch = {
  name?: string; description?: string; unit?: string; code?: string; brand?: string; origin?: string;
  salePrice?: number; supplierPrice?: number; coverIndex?: number; useAttachedCover?: boolean;
};
export type AssistantInventoryIntent = {
  source?: AssistantInventorySource | 'all' | null;
  query?: string | null;
  catalog?: string | null;
  edits?: { source: AssistantInventorySource; id: string; patch: { [K in keyof AssistantInventoryPatch]?: AssistantInventoryPatch[K] | null } }[] | null;
};
export type AssistantInventoryProduct = AssistantInventoryReference & {
  description: string; unit: string; code: string; brand: string; origin: string;
  salePrice: number | null; supplierPrice?: number | null;
  containerId: string | null; containerName: string | null; currency: string;
  photoVersion: string | null; photoCount: number; version: string;
};
export type AssistantInventorySearch = {
  source: AssistantInventorySource | 'all'; query: string; catalog: string; page: number; ids: string[];
};
export type AssistantInventoryPage = {
  products: AssistantInventoryProduct[];
  groups: { source: AssistantInventorySource; total: number; available: boolean }[];
  page: number; pageSize: number; more: boolean;
};
export type AssistantInventoryChange = {
  source: AssistantInventorySource; id: string; version: string; patch: AssistantInventoryPatch; photoBase64?: string;
};
