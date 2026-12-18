export type AssistantSupplierIntent = {
  target: 'details' | 'lot';
  supplierId?: string | null;
  supplierQuery?: string | null;
  lotId?: string | null;
  productQuery?: string | null;
  name?: string | null;
  phone?: string | null;
  nit?: string | null;
  address?: string | null;
  contact?: string | null;
  newSupplierId?: string | null;
  newSupplierName?: string | null;
};
