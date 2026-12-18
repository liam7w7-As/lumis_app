import { z } from 'zod';
import { recepcionCostingSchema } from './recepcionProductionCost';

export const catalogId = z.string().uuid('El identificador del registro no es válido.').transform(value => value.toLowerCase());

function requiredText(label: string, limit: number) {
  return z.string().trim().min(1, 'Completa ' + label + '.').max(limit, 'El campo «' + label + '» admite hasta ' + limit + ' caracteres.');
}

function optionalText(label: string, limit: number) {
  return z.string().trim().max(limit, 'El campo «' + label + '» admite hasta ' + limit + ' caracteres.');
}

function decimal(label: string, min: number, max: number, places: number) {
  return z.number().min(min).max(max).refine(
    value => Number(value.toFixed(places)) === value,
    label + ' admite hasta ' + places + ' decimales.',
  );
}

const category = z.object({ id: catalogId, name: requiredText('la categoría', 120) }).strict();
const supplier = z.object({
  id: catalogId,
  name: requiredText('el nombre del proveedor', 120),
  phone: optionalText('teléfono', 50),
  nit: optionalText('NIT', 40),
  address: optionalText('dirección', 250),
  contact: optionalText('contacto', 120),
}).strict();

const technicalDimension = decimal('La medida técnica', 0.001, 999999.999, 3).nullable();
export const catalogUnit = requiredText('la unidad de medida', 20).refine(value => !/[\u0000-\u001f\u007f-\u009f]/.test(value), 'La unidad no admite saltos de línea ni caracteres de control.');
const money = (label: string) => decimal(label, 0, 9999999999.99, 2);
function calendarDate(message: string) {
  return z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}$/, message).refine(value => {
    const date = new Date(value + 'T00:00:00.000Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, message);
}

const product = z.object({
  id: catalogId,
  name: requiredText('el nombre del producto', 120),
  subtitle: optionalText('subtítulo', 160),
  description: optionalText('descripción', 3000),
  categoryId: catalogId,
  unit: catalogUnit.optional(),
  measurements: z.array(z.object({ name: requiredText('la característica', 80), value: decimal('La medida', -999999.999, 999999.999, 3), unit: catalogUnit }).strict()).max(30).optional(),
  finishes: z.array(z.object({
    name: requiredText('el acabado', 80),
    color: z.string().regex(/^#[0-9a-f]{6}$/i, 'El color del acabado no es válido.'),
  }).strict()).max(30),
  sizes: z.array(z.object({
    diameterCm: technicalDimension,
    powerW: technicalDimension,
    measureMm: technicalDimension,
  }).strict()).max(30),
  tones: z.array(requiredText('el tono', 80)).max(30),
  salePrice: money('El precio de venta'),
}).strict();

const lot = z.object({
  id: catalogId,
  productId: catalogId,
  supplierId: catalogId,
  receivedOn: calendarDate('Escribe una fecha de recepción válida.'),
  quantity: decimal('La cantidad', 0.001, 999999999.999, 3),
  unitCost: money('El costo unitario'),
  unit: catalogUnit.optional(),
}).strict();

const photoLimit = 500_000;
const photo = z.string().max(Math.ceil(photoLimit / 3) * 4, 'La foto supera el tamaño permitido.')
  .superRefine((value, context) => {
    if (value.length > Math.ceil(photoLimit / 3) * 4) return;
    const data = Buffer.from(value, 'base64');
    if (data.length > photoLimit) {
      context.addIssue({ code: 'custom', message: 'La foto supera el tamaño permitido.' });
      return;
    }
    if (data.length < 5 || data.toString('base64') !== value ||
      data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff ||
      data.at(-2) !== 0xff || data.at(-1) !== 0xd9) {
      context.addIssue({ code: 'custom', message: 'La foto del producto debe ser una imagen JPEG válida.' });
    }
  });

export const catalogOperation = z.discriminatedUnion('kind', [
  z.object({
    id: catalogId,
    kind: z.literal('save-product'),
    product,
    createdOn: calendarDate('La fecha de registro del producto no es válida.').optional(),
    photo: photo.optional(),
    additionalPhotos: z.array(photo).max(5).optional(),
    firstLot: lot.optional(),
    category: category.optional(),
    supplier: supplier.optional(),
  }).strict(),
  z.object({ id: catalogId, kind: z.literal('add-lot'), lot, supplier: supplier.optional() }).strict(),
  z.object({ id: catalogId, kind: z.literal('set-art'), productId: catalogId, done: z.boolean() }).strict(),
  z.object({ id: catalogId, kind: z.literal('save-unit'), name: catalogUnit }).strict(),
  z.object({ id: catalogId, kind: z.literal('save-costing'), costing: recepcionCostingSchema }).strict(),
  z.object({ id: catalogId, kind: z.literal('edit-supplier'), supplier, expected: supplier }).strict(),
  z.object({ id: catalogId, kind: z.literal('change-lot-supplier'), lotId: catalogId, previousSupplierId: catalogId,
    supplierId: catalogId, supplier: supplier.optional() }).strict(),
]).superRefine((operation, context) => {
  if (operation.kind === 'edit-supplier') {
    if (operation.supplier.id !== operation.expected.id) context.addIssue({ code: 'custom', message: 'El proveedor no corresponde a los datos revisados.' });
    return;
  }
  if (operation.kind === 'change-lot-supplier') {
    if (operation.supplier && operation.supplier.id !== operation.supplierId) context.addIssue({ code: 'custom', message: 'El nuevo proveedor no corresponde al lote.' });
    return;
  }
  if (operation.kind === 'set-art' || operation.kind === 'save-unit' || operation.kind === 'save-costing') return;
  const newLot = operation.kind === 'add-lot' ? operation.lot : operation.firstLot;
  if (operation.supplier && operation.supplier.id !== newLot?.supplierId) {
    context.addIssue({ code: 'custom', path: ['supplier', 'id'], message: 'El proveedor no corresponde al lote.' });
  }
  if (operation.kind === 'save-product') {
    if (operation.additionalPhotos && !operation.photo) {
      context.addIssue({ code: 'custom', path: ['photo'], message: 'Elige una portada para las fotos del producto.' });
    }
    if (operation.createdOn && !operation.firstLot) {
      context.addIssue({ code: 'custom', path: ['createdOn'], message: 'La fecha de registro del producto se fija al crear su primer lote.' });
    }
    if (operation.category && operation.category.id !== operation.product.categoryId) {
      context.addIssue({ code: 'custom', path: ['category', 'id'], message: 'La categoría no corresponde al producto.' });
    }
    if (newLot && newLot.productId !== operation.product.id) {
      context.addIssue({ code: 'custom', path: ['firstLot', 'productId'], message: 'El lote no corresponde al producto.' });
    }
  }
});

export type CatalogCategory = z.infer<typeof category>;
export type CatalogSupplier = z.infer<typeof supplier>;
export type CatalogProduct = z.infer<typeof product>;
export type CatalogLot = z.infer<typeof lot>;
export type CatalogOperation = z.infer<typeof catalogOperation>;
