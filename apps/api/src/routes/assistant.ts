import { searchReceptionSuppliers } from '../lib/assistantSupplier';
import { createAssistantProduct } from '../lib/assistantProductCreation';
import { Router } from 'express';
import { assistantBetaEnabled, assertAssistantBeta } from '../lib/assistantBeta';
import { assistantChatInput, continueAssistantProduct, readAssistantChat, validateAssistantReply, type AssistantChatReader } from '../lib/assistantChat';
import { readAssistantProductPhoto, type ReceptionSheetReader } from '../lib/recepcionVision';
import { ApiError } from '../middlewares/errorHandler';
import { authenticateUser, type AuthRequest } from '../middlewares/requireAuth';
import { createReceptionModuleScanRouter } from './receptionModuleScan';
import { assistantBusinessRouter } from './assistantBusiness';
import { assistantHistoryRouter } from './assistantHistory';
import { searchAssistantArticles } from '../lib/assistantArticleSearch';
import { searchAssistantInventory } from '../lib/assistantInventory';
import { assistantImportsRouter } from './assistantImports';
import { readAssistantImport } from '../lib/assistantImports';

export function createAssistantRouter(reader?: ReceptionSheetReader, chat: AssistantChatReader = readAssistantChat) {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  router.use(authenticateUser);
  router.use('/tasks', assistantBusinessRouter);
  router.use('/history', assistantHistoryRouter);
  router.use('/imports', assistantImportsRouter);
  const chatUsage = new Map<string, { start: number; count: number; running: boolean }>();
  router.post('/chat', async (req: AuthRequest, res, next) => {
    let usage: { start: number; count: number; running: boolean } | undefined;
    try {
      const { userId, businessId } = req;
      const account = await assertAssistantBeta(userId!, businessId!);
      const input = assistantChatInput.parse(req.body);
      const scope = businessId + ':' + userId;
      const now = Date.now();
      for (const [key, value] of chatUsage) {
        if (!value.running && now - value.start >= 60000) chatUsage.delete(key);
      }
      let quota = chatUsage.get(scope);
      if (quota?.running || (quota?.count ?? 0) >= 12 || !quota && chatUsage.size >= 1000) {
        throw new ApiError(429, 'Espera un momento antes de enviar otro mensaje.', 'ASSISTANT_CHAT_LIMIT');
      }
      if (!quota) {
        quota = { start: now, count: 0, running: false };
        chatUsage.set(scope, quota);
      }
      usage = quota;
      usage.running = true;
      usage.count++;
      const canImport = req.role === 'admin';
      const reply = await chat(input, canImport, account.name, input.businessTools ? {
        searchArticles: async search => {
          await assertAssistantBeta(userId!, businessId!);
          return searchAssistantArticles(businessId!, search, 10);
        },
        ...(input.inventoryTools ? { searchSuppliers: (query: string) => searchReceptionSuppliers({ businessId: businessId!, userId: userId! }, query), searchProducts: (search: import('../contracts/assistantInventory').AssistantInventorySearch) =>
          searchAssistantInventory({ businessId: businessId!, userId: userId! }, search) } : {}),
        ...(canImport && input.fileImports && input.importId ? { readImport: (page: number, query: string) =>
          readAssistantImport({ businessId: businessId!, userId: userId! }, input.importId!, page, query) } : {}),
      } : undefined);
      await assertAssistantBeta(userId!, businessId!);
      res.json(continueAssistantProduct(validateAssistantReply(reply, canImport, input.businessTools, input.documentTools, input.productSheets, input.workflows, input.inventoryTools, input.fileImports, input.stateful), input));
    } catch (error) { next(error); }
    finally { if (usage) usage.running = false; }
  });
  router.get('/access', async (req: AuthRequest, res, next) => {
    try {
      const enabled = await assistantBetaEnabled(req.userId!, req.businessId!);
      res.json({ enabled, ...(req.query.capabilities === '1' && enabled ? { businessTools: true, historySync: true, documentTools: true, productSheets: true, workflows: true, inventoryTools: true, fileImports: true, voice: true, stateful: true } : {}) });
    } catch (error) { next(error); }
  });
  router.use('/product-sheet', createReceptionModuleScanRouter(reader ?? readAssistantProductPhoto, true));
  router.post('/products', async (req: AuthRequest, res, next) => {
    try {
      const result = await createAssistantProduct({ businessId:req.businessId!,userId:req.userId! },req.body);
      if ('created' in result) { const { created, ...body } = result; res.status(created ? 201 : 200).json(body); }
      else res.json(result);
    }
    catch (problem) { next(problem); }
  });
  return router;
}
