import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db/pool';
import { assistantBetaEnabled, assertAssistantBeta } from '../lib/assistantBeta';
import { assistantChatInput, readAssistantChat, validateAssistantReply, type AssistantChatReader } from '../lib/assistantChat';
import { assertWritable } from '../lib/licenses';
import { readAssistantProductPhoto, receptionSheetSchema, type ReceptionSheetReader } from '../lib/recepcionVision';
import { ApiError, notFound } from '../middlewares/errorHandler';
import { authenticateUser, type AuthRequest } from '../middlewares/requireAuth';
import { createReceptionModuleScanRouter } from './receptionModuleScan';
import { assistantBusinessRouter } from './assistantBusiness';
import { assistantHistoryRouter } from './assistantHistory';
import { searchAssistantArticles } from '../lib/assistantArticleSearch';
import { searchAssistantInventory } from '../lib/assistantInventory';
import { assistantImportsRouter } from './assistantImports';
import { readAssistantImport } from '../lib/assistantImports';

const productColumns = 'id,name,price,description,stock,unit,codigo_interno AS codigoInterno,marca,procedencia';

const fields = z.object({
  scanId: z.string().uuid(),
  name: z.string().trim().min(1).max(150).optional(),
  price: z.number().min(0).max(9999999999.99).refine(value => Number(value.toFixed(2)) === value).optional(),
  createSeparate: z.boolean().default(false),
  preview: z.boolean().default(false),
}).strict();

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
        ...(input.inventoryTools ? { searchProducts: (search: import('../contracts/assistantInventory').AssistantInventorySearch) =>
          searchAssistantInventory({ businessId: businessId!, userId: userId! }, search) } : {}),
        ...(canImport && input.fileImports && input.importId ? { readImport: (page: number, query: string) =>
          readAssistantImport({ businessId: businessId!, userId: userId! }, input.importId!, page, query) } : {}),
      } : undefined);
      await assertAssistantBeta(userId!, businessId!);
      res.json(validateAssistantReply(reply, canImport, input.businessTools, input.documentTools, input.productSheets, input.workflows, input.inventoryTools, input.fileImports));
    } catch (error) { next(error); }
    finally { if (usage) usage.running = false; }
  });
  router.get('/access', async (req: AuthRequest, res, next) => {
    try {
      const enabled = await assistantBetaEnabled(req.userId!, req.businessId!);
      res.json({ enabled, ...(req.query.capabilities === '1' && enabled ? { businessTools: true, historySync: true, documentTools: true, productSheets: true, workflows: true, inventoryTools: true, fileImports: true, voice: true } : {}) });
    } catch (error) { next(error); }
  });
  router.use('/product-sheet', createReceptionModuleScanRouter(reader ?? readAssistantProductPhoto, true));
  router.post('/products', async (req: AuthRequest, res, next) => {
    let connection;
    try {
      const businessId = req.businessId!, userId = req.userId!;
      await assertAssistantBeta(userId, businessId);
      const data = fields.parse(req.body);
      connection = await pool.getConnection();
      await connection.beginTransaction();
      await assertAssistantBeta(userId, businessId, connection, true);
      await assertWritable(businessId, userId, connection, true);
      const identity = [businessId, userId, data.scanId.toLowerCase()];
      const [receipts] = await connection.query<RowDataPacket[]>(
        "SELECT result_json,product_id FROM assistant_sheet_scans WHERE business_id=? AND user_id=? AND scan_id=? AND state='complete' FOR UPDATE",
        identity,
      );
      const receipt = receipts[0];
      if (!receipt) throw notFound('Primero lee una ficha técnica.');
      if (receipt.product_id != null) {
        const [existing] = await connection.query<RowDataPacket[]>(
          'SELECT ' + productColumns + ' FROM products WHERE business_id=? AND id=?', [businessId, receipt.product_id],
        );
        if (!existing.length) throw new ApiError(409, 'El producto de esta ficha se eliminó. Empieza una nueva tarea.');
        await connection.commit();
        res.json({ state: 'saved', product: { ...existing[0], price: Number(existing[0].price) } });
        return;
      }
      const sheet = receptionSheetSchema.parse(JSON.parse(receipt.result_json));
      const name = data.name ?? sheet.name;
      const price = data.price ?? sheet.salePrice;
      const candidates = name ? (await connection.query<RowDataPacket[]>(
        'SELECT id,name,price FROM products WHERE business_id=? AND TRIM(name)=? ORDER BY id LIMIT 5',
        [businessId, name],
      ))[0] : [];
      if (data.preview || !name || price === null || (candidates.length && !data.createSeparate)) {
        await connection.commit();
        res.json({ state: 'review', name, price, candidates: candidates.map(row => ({ ...row, price: Number(row.price) })) });
        return;
      }
      const description = [sheet.subtitle, sheet.description,
        ...(sheet.measurements ?? []).map(item => item.name + ': ' + item.value + ' ' + item.unit),
        ...sheet.sizes.map(size => [size.powerW == null ? null : size.powerW + ' W',
          size.diameterCm == null ? null : size.diameterCm + ' cm',
          size.measureMm == null ? null : size.measureMm + ' mm'].filter(Boolean).join(' · ')),
        ...sheet.finishes.map(finish => finish.name), ...sheet.tones,
      ].filter(Boolean).join('\n');
      const details = [...description].slice(0, 500).join('') || null;
      const unit = sheet.unit ?? 'Unidad';
      const [product] = await connection.execute<ResultSetHeader>(
        'INSERT INTO products (business_id,user_id,name,description,price,stock,unit) VALUES (?,?,?,?,?,0,?)',
        [businessId, userId, name, details, price, unit],
      );
      await connection.execute(
        'UPDATE assistant_sheet_scans SET product_id=? WHERE business_id=? AND user_id=? AND scan_id=?',
        [product.insertId, ...identity],
      );
      await connection.commit();
      res.status(201).json({ state: 'saved', product: { id: product.insertId, name, price, description: details, unit, stock: 0, codigoInterno: null, marca: null, procedencia: null } });
    } catch (error) {
      await connection?.rollback().catch(() => {});
      next(error);
    } finally { connection?.release(); }
  });
  return router;
}
