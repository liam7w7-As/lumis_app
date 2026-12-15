export type ProductSheetSource = 'products' | 'reception';
export type AssistantProductSheetIntent = {
  source?: ProductSheetSource | null;
  receptionId?: string | null;
  includePrice?: boolean | null;
  price?: number | null;
  photo?: 'stored' | 'attached' | 'none' | null;
  note?: string | null;
};
export type ProductSheetCandidate = { source: ProductSheetSource; id: string; name: string };
/** Public commercial data only. No stock, supplier costs, PPP, receipts or internal IDs in the PDF. */
export type ProductSheetRecord = ProductSheetCandidate & {
  subtitle: string;
  description: string;
  unit: string;
  price: number | null;
  attributes: { label: string; value: string }[];
  finishes: { name: string; color: string }[];
  tones: string[];
  photoCount: number;
  photoVersion: string | null;
};
export type ProductSheetResponse = { product: ProductSheetRecord; version: string };
export type ProductSheetProposal = ProductSheetResponse & {
  includePrice: boolean;
  price: number | null;
  photo: 'stored' | 'attached' | 'none';
  note: string;
};
