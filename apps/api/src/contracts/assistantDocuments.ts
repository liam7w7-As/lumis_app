export type AssistantDocumentLine = {
  action: 'add' | 'update' | 'remove';
  itemId?: number | null;
  position?: number | null;
  productId?: number | null;
  query?: string | null;
  name?: string | null;
  quantity?: number | null;
  unitPrice?: number | null;
  unit?: string | null;
  brand?: string | null;
  origin?: string | null;
};
export type AssistantDocumentIntent = {
  clientId?: number | null;
  client?: { name?: string | null; phone?: string | null; email?: string | null; address?: string | null; nit?: string | null } | null;
  notes?: string | null;
  showNotes?: boolean | null;
  includeSeal?: boolean | null;
  includeSignature?: boolean | null;
  date?: string | null;
  paymentMethod?: 'efectivo' | 'qr' | 'transferencia' | 'por_pagar' | null;
  initialPayment?: number | null;
  items?: AssistantDocumentLine[] | null;
};
export type AssistantDocumentItem = {
  productId?: number | null; description: string; quantity: number; unit: string; unitPrice: number;
  codigoInterno?: string | null; marca?: string | null; procedencia?: string | null;
};
export type AssistantDocumentPatch = {
  clientDetails?: { name: string; phone: string | null; email: string | null; address: string | null; nit: string | null };
  createdAt?: string;
  notes?: string | null;
  showNotes?: boolean;
  includeSeal?: boolean;
  includeSignature?: boolean;
};
export type AssistantDocumentChange =
  | { action: 'add'; item: AssistantDocumentItem }
  | { action: 'update'; id: number; fields: Partial<Pick<AssistantDocumentItem, 'description' | 'quantity' | 'unit' | 'unitPrice' | 'marca' | 'procedencia'>> }
  | { action: 'remove'; id: number };
export type AssistantCreateDocument = AssistantDocumentPatch & {
  clientId: number | null; items: AssistantDocumentItem[]; total: number;
};
