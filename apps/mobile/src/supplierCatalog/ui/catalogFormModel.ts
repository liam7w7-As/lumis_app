import type {
  CatalogSupplierInput, SupplierCatalogInput, SupplierCatalogItemInput,
} from '../../../../api/src/contracts/supplierCatalog';

const clean = (value: string, label: string, limit: number, required = false) => {
  const result = value.trim();
  if (required && !result) throw new Error(`Escribe ${label}.`);
  if (result.length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result))
    throw new Error(`Revisa ${label}; admite hasta ${limit} caracteres.`);
  return result;
};

/** A missing supplier price is different from a zero-priced article. */
export function catalogPrice(value: string): number | null {
  let text = value.trim().replace(/\u00a0/g, ' ');
  if (!text) return null;
  if (/^[1-9]\d{0,2}(?:\.\d{3})+,\d{1,2}$/.test(text)) text = text.replace(/\./g, '').replace(',', '.');
  else if (/^[1-9]\d{0,2}(?:,\d{3})+\.\d{1,2}$/.test(text)) text = text.replace(/,/g, '');
  else if (/^\d+(?:[.,]\d{1,2})?$/.test(text)) text = text.replace(',', '.');
  else throw new Error('Escribe un precio válido, con hasta dos decimales. Puedes dejarlo vacío.');
  const result = Number(text);
  if (!Number.isFinite(result) || result < 0 || result > 9999999999.99)
    throw new Error('El precio debe estar entre 0 y 9.999.999.999,99.');
  return result;
}

export function supplierInput(values: CatalogSupplierInput): CatalogSupplierInput {
  const email = clean(values.email, 'el correo', 190);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Revisa el correo del proveedor o déjalo vacío.');
  return { id: values.id, name: clean(values.name, 'el nombre del proveedor', 150, true),
    contact: clean(values.contact, 'la persona de contacto', 120), phone: clean(values.phone, 'el teléfono', 50),
    email, notes: clean(values.notes, 'las notas', 1000) };
}

export function catalogInput(values: SupplierCatalogInput): SupplierCatalogInput {
  return { ...values, name: clean(values.name, 'el nombre del catálogo', 150, true),
    currency: clean(values.currency, 'la moneda', 10, true), sourceName: clean(values.sourceName, 'el nombre del archivo', 255) };
}

export interface ItemFormDraft extends Omit<SupplierCatalogItemInput, 'supplierPrice' | 'salePrice'> {
  supplierPrice: string;
  salePrice: string;
}
export function itemInput(values: ItemFormDraft): SupplierCatalogItemInput {
  return { id: values.id, catalogId: values.catalogId,
    sku: clean(values.sku, 'el código del proveedor', 80), name: clean(values.name, 'el nombre del artículo', 150, true),
    description: clean(values.description, 'la descripción', 1000), unit: clean(values.unit || 'Unidad', 'la unidad de medida', 20, true),
    brand: clean(values.brand, 'la marca', 100), origin: clean(values.origin, 'la procedencia', 100),
    supplierPrice: catalogPrice(values.supplierPrice), salePrice: catalogPrice(values.salePrice),
    ...(values.active !== undefined ? { active: values.active } : {}),
    ...(values.pricingRule !== undefined ? { pricingRule: values.pricingRule } : {}) };
}

export const catalogSearchKey = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('es');
