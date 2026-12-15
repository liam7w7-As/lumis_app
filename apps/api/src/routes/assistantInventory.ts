import { Router } from 'express';
import { z } from 'zod';
import type { AuthRequest } from '../middlewares/requireAuth';
import { changeAssistantInventory, searchAssistantInventory } from '../lib/assistantInventory';

export const assistantInventoryRouter = Router();
assistantInventoryRouter.get('/inventory', async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ source: z.enum(['articles', 'reception', 'supplier_catalog', 'all']),
      query: z.string().max(150).default(''), catalog: z.string().max(150).default(''),
      page: z.coerce.number().int().min(1).max(10000).default(1), ids: z.string().max(600).optional() }).strict().parse(req.query);
    res.json(await searchAssistantInventory({ businessId: req.businessId!, userId: req.userId! }, { ...input, ids: input.ids ? input.ids.split(',') : [] }, 25));
  } catch (error) { next(error); }
});
assistantInventoryRouter.post('/inventory-changes', async (req: AuthRequest, res, next) => {
  try { res.json(await changeAssistantInventory({ businessId: req.businessId!, userId: req.userId! }, req.body)); }
  catch (error) { next(error); }
});
