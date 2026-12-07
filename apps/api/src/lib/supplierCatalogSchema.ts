import { z } from 'zod';
import { SUPPLIER_CATALOG_LIMITS } from '../contracts/supplierCatalog';
import { validatePricingRule } from '../contracts/catalogPricing';

const id = z.string().uuid().transform(value => value.toLowerCase());
const text = (limit: number, multiline = false) => z.string().transform(value => value.trim().normalize('NFC'))
  .pipe(z.string().max(limit).refine(value => !(multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/).test(value), 'El texto contiene caracteres no válidos.'));
const name = text(SUPPLIER_CATALOG_LIMITS.name).refine(value => value.length > 0, 'Escribe un nombre.');
const amount = z.number().finite().min(0).max(9999999999.99)
  .refine(value => Number(value.toFixed(2)) === value, 'El precio admite hasta 2 decimales.').nullable();
const version = z.number().int().min(0).max(2147483647);
const pricingRule = z.object({ mode: z.enum(['markup', 'margin']), percent: z.number().finite(), rounding: z.enum(['cent', 'unit']) })
  .strict().refine(value => { try { validatePricingRule(value); return true; } catch { return false; } }, 'Revisa el porcentaje de la regla del precio.');
const source = z.object({ type: z.enum(['csv', 'xlsx', 'pdf', 'images']), name: text(255) }).strict();

const supplier = z.object({
  id, name, contact: text(120), phone: text(50),
  email: text(190).refine(value => !value || z.string().email().safeParse(value).success, 'Revisa el correo del proveedor.'),
  notes: text(1000, true),
}).strict();
const catalog = z.object({
  id, supplierId: id, name, currency: text(10).refine(value => value.length > 0, 'Escribe una moneda.'),
  source: z.enum(['manual', 'csv', 'xlsx', 'pdf', 'images']), sourceName: text(255),
}).strict();
const item = z.object({
  id, catalogId: id, sku: text(80), name, description: text(SUPPLIER_CATALOG_LIMITS.description, true),
  unit: text(20).refine(value => value.length > 0, 'Escribe una unidad de medida.'),
  brand: text(100), origin: text(100), supplierPrice: amount, salePrice: amount,
  pricingRule: pricingRule.nullable().optional(), active: z.boolean().optional(),
}).strict();

export const supplierCatalogOperationSchema = z.discriminatedUnion('kind', [
  z.object({ id, kind: z.literal('save-supplier'), expectedVersion: version, supplier }).strict(),
  z.object({ id, kind: z.literal('save-catalog'), expectedVersion: version, catalog }).strict(),
  z.object({ id, kind: z.literal('save-items'), expectedVersion: version, catalogId: id,
    items: z.array(item).min(1).max(SUPPLIER_CATALOG_LIMITS.importRows),
    source: source.optional() }).strict(),
  z.object({ id, kind: z.literal('update-list'), expectedVersion: version, catalogId: id,
    items: z.array(item).max(SUPPLIER_CATALOG_LIMITS.importRows),
    inactiveItemIds: z.array(id).max(SUPPLIER_CATALOG_LIMITS.importRows), source }).strict(),
  z.object({ id, kind: z.literal('delete-item'), expectedVersion: version, catalogId: id, itemId: id }).strict(),
]).superRefine((operation, context) => {
  if (operation.kind !== 'save-items' && operation.kind !== 'update-list') return;
  const seen = new Set<string>();
  operation.items.forEach((entry, index) => {
    if (entry.catalogId !== operation.catalogId) context.addIssue({ code: 'custom', path: ['items', index, 'catalogId'], message: 'El artículo no corresponde a este catálogo.' });
    if (seen.has(entry.id)) context.addIssue({ code: 'custom', path: ['items', index, 'id'], message: 'El mismo artículo aparece dos veces en la importación.' });
    seen.add(entry.id);
  });
  if (operation.kind === 'update-list') {
    const inactive = new Set<string>();
    operation.inactiveItemIds.forEach((value, index) => {
      if (inactive.has(value)) context.addIssue({ code: 'custom', path: ['inactiveItemIds', index], message: 'El mismo artículo aparece dos veces entre los inactivos.' });
      if (seen.has(value)) context.addIssue({ code: 'custom', path: ['inactiveItemIds', index], message: 'No puedes actualizar y desactivar el mismo artículo en una revisión.' });
      inactive.add(value);
    });
  }
});

export const catalogSkuKey = (sku: string): string | null => sku.trim().normalize('NFC').toLowerCase().normalize('NFC') || null;
