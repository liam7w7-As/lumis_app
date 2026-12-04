import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool';
import { unauthorized } from '../middlewares/errorHandler';
import {
  createRecepcionUser, getRecepcionUser, listRecepcionUsers, recepcionAccountSchema,
  recepcionLoginSchema, recepcionTextSize,
} from '../lib/recepcionAccounts';
import { loginRecepcion, requireRecepcionAdmin, requireRecepcionUser, type RecepcionRequest } from '../lib/recepcionAuth';
import { recepcionCatalogRouter } from './recepcionCatalog';
import { createReceptionScanRouter } from './recepcionScan';
import type { ReceptionSheetReader } from '../lib/recepcionVision';

const preferencesSchema = z.object({ textSize: recepcionTextSize }).strict();

export const recepcionRouter = Router();
recepcionRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

recepcionRouter.post('/login', async (req, res, next) => {
  try {
    const { username, password } = recepcionLoginSchema.parse(req.body);
    res.json(await loginRecepcion(username, password));
  } catch (error) { next(error); }
});

recepcionRouter.use(requireRecepcionUser);
recepcionRouter.use('/catalog', recepcionCatalogRouter);
recepcionRouter.get('/me', (req: RecepcionRequest, res) => res.json({ user: req.recepcionUser }));

recepcionRouter.put('/preferences', async (req: RecepcionRequest, res, next) => {
  try {
    const { textSize } = preferencesSchema.parse(req.body);
    const { id, businessId } = req.recepcionUser!;
    await pool.execute(
      'UPDATE recepcion_users SET text_size = ? WHERE id = ? AND business_id = ? AND enabled = 1',
      [textSize, id, businessId],
    );
    const user = await getRecepcionUser(id, businessId);
    if (!user) throw unauthorized('Tu acceso a Recepción ya no está disponible.');
    res.json({ user });
  } catch (error) { next(error); }
});

export function receptionScanRouter(reader?: ReceptionSheetReader) {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  router.use(requireRecepcionUser);
  router.use(createReceptionScanRouter(reader));
  return router;
}

recepcionRouter.get('/users', requireRecepcionAdmin, async (req: RecepcionRequest, res, next) => {
  try {
    res.json({ users: await listRecepcionUsers(req.recepcionUser!.businessId) });
  } catch (error) { next(error); }
});

recepcionRouter.post('/users', requireRecepcionAdmin, async (req: RecepcionRequest, res, next) => {
  try {
    const data = recepcionAccountSchema.parse(req.body);
    const user = await createRecepcionUser(req.recepcionUser!.businessId, data);
    if (!user) throw new Error('No se encontró el usuario de Recepción recién registrado.');
    res.status(201).json({ user });
  } catch (error) { next(error); }
});
