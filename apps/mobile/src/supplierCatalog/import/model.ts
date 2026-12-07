import type { SupplierCatalogItem, SupplierCatalogItemInput } from '../../../../api/src/contracts/supplierCatalog';
import { SUPPLIER_CATALOG_LIMITS } from '../../../../api/src/contracts/supplierCatalog';
import type { ImportSheet } from './parser';

export const IMPORT_FIELDS = [
  ['name', 'Nombre del artículo'], ['sku', 'Código / SKU'], ['description', 'Descripción'], ['unit', 'Unidad'],
  ['brand', 'Marca'], ['origin', 'Procedencia'], ['supplierPrice', 'Precio del proveedor'], ['salePrice', 'Precio de venta'],
] as const;
export type ImportField = typeof IMPORT_FIELDS[number][0];
export type ImportMapping = Partial<Record<ImportField, number>>;
export type DecimalMode = 'auto' | ',' | '.';
export interface ImportDraft { id: string; rowNumber: number; included: boolean; values: Record<ImportField, string> }
export interface ImportIssue { rowId: string; rowNumber: number; field: ImportField; message: string }
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const aliases: Record<ImportField, string[]> = {
  name: ['nombre', 'producto', 'articulo', 'item', 'descripciondelproducto', 'nombreproducto', 'nombredelarticulo', 'nombrearticulo', 'product', 'name'],
  sku: ['sku', 'codigo', 'cod', 'codigoproducto', 'codigointerno', 'referencia', 'modelo', 'code'],
  description: ['descripcion', 'detalle', 'caracteristicas', 'description'], unit: ['unidad', 'unid', 'und', 'unidadmedida', 'unidaddemedida', 'umedida', 'unit'],
  brand: ['marca', 'brand'], origin: ['procedencia', 'origen', 'pais', 'origin'],
  supplierPrice: ['precioproveedor', 'preciodelproveedor', 'preciocompra', 'costocompra', 'costo', 'costounitario', 'preciounitario', 'precio', 'price', 'cost'],
  salePrice: ['precioventa', 'pvp', 'preciopublico', 'venta', 'saleprice'],
};

export function suggestMapping(headers: readonly string[]): ImportMapping {
  const result: ImportMapping = {};
  headers.forEach((header, column) => {
    const normalized = normalize(header);
    for (const [field] of IMPORT_FIELDS) if (result[field] === undefined && aliases[field].includes(normalized)) { result[field] = column; break; }
  });
  // Many supplier spreadsheets use Descripción as the product name, without a separate Nombre.
  if (result.name === undefined && result.description !== undefined) { result.name = result.description; delete result.description; }
  return result;
}
export function suggestHeader(sheet: ImportSheet) {
  let chosen = 0, best = -1;
  sheet.rows.slice(0, 10).forEach((row, index) => {
    const mapping = suggestMapping(row), score = Object.keys(mapping).length + (mapping.name !== undefined ? 2 : 0);
    if (score > best) { best = score; chosen = index; }
  });
  return chosen;
}
export function cleanImportCell(value: unknown): string {
  const text = value == null ? '' : String(value).trim();
  return /^(?:null|undefined)$/i.test(text) ? '' : text;
}
export function buildDraftRows(sheet: ImportSheet, headerIndex: number, mapping: ImportMapping, idForRow: (key: string) => string): ImportDraft[] {
  if (mapping.name === undefined) throw new Error('Selecciona la columna que contiene el nombre del artículo.');
  const rows = sheet.rows.slice(headerIndex + 1).map((row, index) => ({ row, rowNumber: sheet.rowNumbers[headerIndex + 1 + index] }));
  if (rows.length > SUPPLIER_CATALOG_LIMITS.importRows) throw new Error('Importa hasta 2000 artículos por archivo.');
  return rows.map(({ row, rowNumber }) => ({
    id: idForRow(sheet.id + ':' + rowNumber), rowNumber, included: true,
    values: Object.fromEntries(IMPORT_FIELDS.map(([field]) => [field, cleanImportCell(mapping[field] === undefined ? '' : row[mapping[field]!])])) as Record<ImportField, string>,
  })).filter(row => Object.values(row.values).some(Boolean));
}

/** No silent free prices: blank is null and malformed/ambiguous money must be corrected. */
export function parseImportPrice(input: string, decimal: DecimalMode = 'auto'): number | null {
  let value = cleanImportCell(input);
  if (!value) return null;
  value = value.replace(/^(?:Bs\.?|BOB|USD|EUR|\$|€)\s*/i, '').replace(/[\s\u00a0\u202f]/g, '');
  if (value.startsWith('-') || !/^[+]?\d[\d.,]*$/.test(value)) throw new Error('Escribe un precio positivo o deja el campo vacío.');
  value = value.replace(/^\+/, '');
  let separator = decimal;
  if (separator === 'auto') {
    if (value.includes(',') && value.includes('.')) separator = value.lastIndexOf(',') > value.lastIndexOf('.') ? ',' : '.';
    else {
      const only = value.includes(',') ? ',' : value.includes('.') ? '.' : '';
      if (!only) separator = '.';
      else {
        const pieces = value.split(only);
        if (pieces.length > 2 && /^\d{1,3}$/.test(pieces[0]) && pieces.slice(1).every(part => /^\d{3}$/.test(part))) {
          value = pieces.join(''); separator = '.';
        } else {
          if (pieces.length === 2 && pieces[1].length === 3) throw new Error('Precio ambiguo: elige si la coma o el punto separa decimales.');
          separator = only;
        }
      }
    }
  }
  const thousands = separator === ',' ? '.' : ',';
  const parts = value.split(separator);
  if (parts.length > 2 || parts[1] !== undefined && !/^\d{1,2}$/.test(parts[1])) throw new Error('El precio admite hasta 2 decimales. Revisa el separador decimal.');
  const integer = parts[0];
  if (integer.includes(thousands) && !new RegExp('^\\d{1,3}(?:\\' + thousands + '\\d{3})+$').test(integer)) throw new Error('Revisa los separadores de miles del precio.');
  const whole = integer.split(thousands).join('');
  if (!/^\d+$/.test(whole)) throw new Error('El precio no es válido.');
  const number = Number(whole + (parts[1] === undefined ? '' : '.' + parts[1]));
  if (!Number.isFinite(number) || number > 9999999999.99) throw new Error('El precio supera el límite permitido.');
  return number;
}

export function validateImportRows(rows: readonly ImportDraft[], catalogId: string, decimal: DecimalMode = 'auto', existingItems: readonly SupplierCatalogItem[] = [], options: { preserveEmptyUnit?: boolean } = {}) {
  const issues: ImportIssue[] = [], items: SupplierCatalogItemInput[] = [];
  const skus = new Map<string, string>();
  const skuKey = (value: string) => value.trim().normalize('NFC').toLowerCase().normalize('NFC');
  existingItems.filter(item => item.catalogId === catalogId && item.sku.trim()).forEach(item => skus.set(skuKey(item.sku), item.id));
  for (const row of rows) {
    if (!row.included) continue;
    const values = Object.fromEntries(IMPORT_FIELDS.map(([field]) => [field, cleanImportCell(row.values[field])])) as Record<ImportField, string>;
    const problem = (field: ImportField, message: string) => issues.push({ rowId: row.id, rowNumber: row.rowNumber, field, message });
    if (!values.name) problem('name', 'Falta el nombre del artículo.');
    const limits: Partial<Record<ImportField, number>> = { name: 150, sku: 80, description: 1000, unit: 20, brand: 100, origin: 100 };
    for (const [field, limit] of Object.entries(limits) as [ImportField, number][]) {
      if (values[field].length > limit) problem(field, `Este campo admite hasta ${limit} caracteres.`);
      if ((field === 'description' ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/).test(values[field])) problem(field, 'Quita los caracteres de control de este campo.');
    }
    let supplierPrice: number | null = null, salePrice: number | null = null;
    try { supplierPrice = parseImportPrice(values.supplierPrice, decimal); } catch (error) { problem('supplierPrice', (error as Error).message); }
    try { salePrice = parseImportPrice(values.salePrice, decimal); } catch (error) { problem('salePrice', (error as Error).message); }
    if (values.sku) {
      const key = skuKey(values.sku);
      if (skus.has(key) && skus.get(key) !== row.id) problem('sku', 'Este código ya aparece en el catálogo o en otra fila. Corrígelo o excluye la fila.');
      else skus.set(key, row.id);
    }
    items.push({ id: row.id, catalogId, ...values, unit: values.unit || (options.preserveEmptyUnit ? '' : 'Unidad'), supplierPrice, salePrice });
  }
  return { items, issues };
}
