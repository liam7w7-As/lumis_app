import { z } from 'zod';
import { IMPORT_REPLACE_FIELDS } from '../contracts/assistantImport';
import { inventorySource } from './assistantInventorySchema';
import { validatePricingRule } from '../contracts/catalogPricing';
const id = z.string().uuid().transform(value => value.toLowerCase());
const text = (max: number) => z.string().trim().max(max);
const amount = z.number().finite().min(0).max(9999999999.99).refine(value => Number(value.toFixed(2)) === value);
const quantity = z.number().finite().min(0).max(999999999.999).refine(value => Number(value.toFixed(3)) === value);
const date = text(10).regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed=new Date(value+'T00:00:00Z');return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
});
const pricing = z.object({ mode: z.enum(['markup','margin']), percent: z.number().min(0), rounding: z.enum(['cent','unit']).default('cent') }).strict()
  .superRefine((value,context)=>{if(value.mode==='margin'&&value.percent>=100||value.mode==='markup'&&value.percent>9999.99)context.addIssue({code:z.ZodIssueCode.custom,path:['percent'],message:value.mode==='margin'?'El margen debe ser menor al 100 %.':'El recargo admite hasta 9999.99 %.'});})
  .transform(value => validatePricingRule(value));
export const importRowInput = z.object({ id, position: z.number().int().min(1).max(2000), name: text(150), sku: text(80), description: text(1000),
  unit: text(20), brand: text(100), origin: text(100), cost: amount.nullable(), salePrice: amount.nullable(), quantity: quantity.nullable(),
  photoBase64: z.string().max(200000).optional(),
}).strict();
export const importBeginInput = z.object({ id, mode: z.enum(['catalog','purchase']), sourceName: text(255).min(1), currency: text(10).min(1) }).strict();
export const importAppendInput = z.object({ rows: z.array(importRowInput).min(1).max(20),
  supplierName: text(150).optional(), currency: text(10).optional(), receivedOn: date.optional() }).strict();
const optionalRow = z.object({ name: text(150).nullable().optional(), sku: text(80).nullable().optional(), description: text(1000).nullable().optional(),
  unit: text(20).nullable().optional(), brand: text(100).nullable().optional(), origin: text(100).nullable().optional(), cost: amount.nullable().optional(),
  salePrice: amount.nullable().optional(), quantity: quantity.nullable().optional(), excluded: z.boolean().nullable().optional() }).strict();
export const importIntentSchema = z.object({
  settings: z.object({ destination: inventorySource.nullable().optional(), supplierName: text(150).nullable().optional(), catalogName: text(150).nullable().optional(),
    catalogId: id.nullable().optional(), categoryName: text(120).nullable().optional(), receivedOn: date.nullable().optional(), currency: text(10).nullable().optional(),
    pricing: pricing.nullable().optional(), mergeRepeated: z.boolean().nullable().optional() }).strict().nullable().optional(),
  selector: z.object({ ids: z.array(id).max(2000).nullable().optional(), query: text(150).nullable().optional(), all: z.boolean().nullable().optional() }).strict().nullable().optional(),
  row: optionalRow.nullable().optional(), decision: z.enum(['ask','keep','update','new']).nullable().optional(),
  replaceFields: z.array(z.enum(IMPORT_REPLACE_FIELDS)).max(9).nullable().optional(), matchId: text(36).nullable().optional(), finishPartial: z.boolean().nullable().optional(),
}).strict();
export const importUpdateInput = z.object({ revision: z.number().int().positive(), intent: importIntentSchema }).strict();
export const importCompleteInput = z.object({ nextPage: z.number().int().min(1).max(20001), complete: z.boolean(), partial: z.boolean().default(false) }).strict();
export const importSaveInput = z.object({ revision: z.number().int().positive(), operationId: id }).strict();

const str = (max: number) => ({ type:['string','null'],maxLength:max });
const num = {type:['number','null'],minimum:0};
const rowFields={name:str(150),sku:str(80),description:str(1000),unit:str(20),brand:str(100),origin:str(100),cost:num,salePrice:num,quantity:num,excluded:{type:['boolean','null']}};
const settings={destination:{type:['string','null'],enum:['articles','reception','supplier_catalog',null]},supplierName:str(150),catalogName:str(150),catalogId:str(36),categoryName:str(120),receivedOn:str(10),currency:str(10),
  pricing:{anyOf:[{type:'null'},{type:'object',additionalProperties:false,required:['mode','percent','rounding'],properties:{mode:{type:'string',enum:['markup','margin']},percent:{type:'number',minimum:0},rounding:{type:'string',enum:['cent','unit']}}}]},mergeRepeated:{type:['boolean','null']}};
const nullableObject = (properties: Record<string,unknown>)=>({anyOf:[{type:'null'},{type:'object',additionalProperties:false,required:Object.keys(properties),properties}]});
export const importIntentOutput=nullableObject({settings:nullableObject(settings),selector:nullableObject({ids:{type:['array','null'],items:{type:'string'},maxItems:2000},query:str(150),all:{type:['boolean','null']}}),
  row:nullableObject(rowFields),decision:{type:['string','null'],enum:['ask','keep','update','new',null]},replaceFields:{type:['array','null'],items:{type:'string',enum:IMPORT_REPLACE_FIELDS}},matchId:str(36),finishPartial:{type:['boolean','null']}});
