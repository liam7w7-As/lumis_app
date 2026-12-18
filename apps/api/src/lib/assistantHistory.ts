import { z } from 'zod';
import { ASSISTANT_MEMORY_LIMIT, ASSISTANT_TURN_LIMIT } from '../contracts/assistantHistory';
import { assistantTaskSchema } from './assistantIntent';
import { inventorySource } from './assistantInventorySchema';
import { assistantExecutionSchema, assistantProductDraftSchema } from './assistantState';

const inventoryReference = z.object({ source: inventorySource, id: z.string().min(1).max(36), name: z.string().max(150) }).strict();

export const assistantMemorySchema = z.object({
  selectedPhotoIndex: z.number().int().min(1).max(6).optional(),
  productDraft: assistantProductDraftSchema.optional(), lastExecution: assistantExecutionSchema.optional(),
  importId: z.string().uuid().optional(),
  selectedInventory: z.array(inventoryReference).max(16).optional(),
  lastInventory: z.object({ source: z.enum(['articles', 'reception', 'supplier_catalog', 'all']).nullable(), query: z.string().max(150).nullable(),
    message: z.string().max(350), status: z.enum(['found', 'empty', 'ready', 'needs_input']), products: z.array(inventoryReference).max(8) }).strict().optional(),
  summary: z.string().max(ASSISTANT_MEMORY_LIMIT).optional(),
  lastTask: assistantTaskSchema.optional(),
  taskStatus: z.enum(['review', 'completed', 'cancelled']).optional(),
  selectedProducts: z.array(z.object({ id: z.number().int().positive().safe(), name: z.string().max(150) }).strict()).max(16).optional(),
  lastResult: z.object({
    kind: z.enum(['find_products', 'change_prices']), source: z.literal('articles'), query: z.string().max(150).nullable(),
    status: z.enum(['found', 'empty', 'needs_input', 'ready']), message: z.string().max(350),
    products: z.array(z.object({ id: z.number().int().positive().safe(), name: z.string().max(150),
      price: z.number().finite().min(0).max(9999999999.99) }).strict()).max(8),
  }).strict().optional(),
}).strict();

export const assistantHistoryWriteSchema = z.object({
  baseRevision: z.number().int().min(0).max(2147483646),
  conversation: z.object({
    id: z.string().uuid(), changeId: z.string().uuid(), title: z.string().trim().min(1).max(64),
    turns: z.array(z.object({
      role: z.enum(['user', 'assistant']), text: z.string().min(1).max(1000),
      attachmentLabel: z.string().max(255).optional(), context: z.string().max(350).optional(),
    }).strict()).min(1).max(ASSISTANT_TURN_LIMIT),
    memory: assistantMemorySchema,
  }).strict(),
}).strict();
