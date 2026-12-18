import { z } from 'zod';
const text = (max: number) => z.string().trim().max(max).nullable().optional();
const money = z.number().finite().min(0).max(9999999999.99).refine(value => Number(value.toFixed(2)) === value).nullable().optional();
export const assistantProductFieldsSchema = z.object({ name: text(150), price: money, description: text(500), unit: text(20),
  code: text(50), brand: text(100), origin: text(100), purchasePrice: money, supplierName: text(150) }).strict();
export const assistantProductDraftSchema = z.object({ id: z.string().uuid(), scanId:z.string().uuid().optional(), photoIndex:z.number().int().min(1).max(6).optional(), createSeparate:z.boolean().optional(), fields: assistantProductFieldsSchema, receiptRead: z.boolean(),
  status: z.enum(['collecting','reading','review','saving','saved','failed','outcome_unknown']), productId: z.number().int().positive().optional(), message: z.string().max(350).optional() }).strict();
export const assistantExecutionSchema = z.object({ action: z.string().max(100), status: z.enum(['needs_input','ready','saved','failed','outcome_unknown']),
  message: z.string().max(350), code: z.string().max(80).optional() }).strict();
const nullable = (type: string) => ({ type: [type,'null'] });
const properties = { name: nullable('string'), price: nullable('number'), description: nullable('string'), unit: nullable('string'),
  code: nullable('string'), brand: nullable('string'), origin: nullable('string'), purchasePrice: nullable('number'), supplierName: nullable('string') };
export const assistantProductFieldsOutput = { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: Object.keys(properties), properties }] };
