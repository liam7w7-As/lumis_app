import { z } from 'zod';
import { ASSISTANT_MEMORY_LIMIT, ASSISTANT_TURN_LIMIT } from '../contracts/assistantHistory';
import { assistantTaskSchema } from './assistantIntent';

export const assistantMemorySchema = z.object({
  summary: z.string().max(ASSISTANT_MEMORY_LIMIT).optional(),
  lastTask: assistantTaskSchema.optional(),
  taskStatus: z.enum(['review', 'completed', 'cancelled']).optional(),
  selectedProducts: z.array(z.object({ id: z.number().int().positive().safe(), name: z.string().max(150) }).strict()).max(16).optional(),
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
