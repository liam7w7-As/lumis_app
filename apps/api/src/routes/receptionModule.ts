import { Router } from 'express';
import { z } from 'zod';
import type { PoolConnection } from 'mysql2/promise';
import { pool } from '../db/pool';
import { authenticateUser, requireAdmin, type AuthRequest } from '../middlewares/requireAuth';
import { recepcionTextSize } from '../lib/recepcionAccounts';
import { assistantWriteId, auditAssistantWrite } from '../lib/assistantAudit';
import { badRequest } from '../middlewares/errorHandler';
import { catalogId, catalogOperation, type CatalogOperation } from '../lib/recepcionCatalogSchema';
import { getRecepcionCatalog, getRecepcionProductPhoto, receptionPhotoIndex, syncRecepcionCatalog } from '../lib/recepcionCatalog';
import {
  authorizeReceptionCatalog, catalogUser, listReceptionAccess, receptionModuleSession, resolveReceptionMembership, setReceptionAccess, type ReceptionMembership,
} from '../lib/receptionModule';

export const receptionModuleRouter = Router();
receptionModuleRouter.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
receptionModuleRouter.use(authenticateUser);
const membership = (req: AuthRequest) => resolveReceptionMembership(req.userId!, req.businessId!);
function catalogAuthorization(req: AuthRequest, initial: ReceptionMembership, operation?: CatalogOperation) {
  let role = initial.role;
  return { get role() { return role; }, check: async (connection: PoolConnection) => {
    const current = await authorizeReceptionCatalog(connection, req.userId!, req.businessId!, initial.member.id, operation);
    role = current.role; return catalogUser(current);
  } };
}

receptionModuleRouter.get('/session', async (req: AuthRequest, res, next) => {
  try { res.json({ session: await receptionModuleSession(await membership(req), req.tokenExpiresAt!) }); }
  catch (error) { next(error); }
});

// Identity permissions can be revoked even while the company license is read-only.
receptionModuleRouter.get('/access', requireAdmin, async (req: AuthRequest, res, next) => {
  try { res.json({ users: await listReceptionAccess(req.businessId!) }); }
  catch (error) { next(error); }
});
receptionModuleRouter.put('/access/:accountId', requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const accountId = z.coerce.number().int().positive().safe().parse(req.params.accountId);
    const { access } = z.object({ access: z.enum(['none', 'view', 'design']) }).strict().parse(req.body);
    res.json({ users: await setReceptionAccess(req.userId!, req.businessId!, accountId, access) });
  } catch (error) { next(error); }
});
receptionModuleRouter.put('/preferences', async (req: AuthRequest, res, next) => {
  try {
    const { textSize } = z.object({ textSize: recepcionTextSize }).strict().parse(req.body);
    const member = await membership(req);
    await pool.execute('UPDATE recepcion_users SET text_size=? WHERE id=? AND business_id=? AND lumis_user_id=?',
      [textSize, member.member.id, req.businessId!, req.userId!]);
    member.member.text_size = textSize;
    res.json({ session: await receptionModuleSession(member, req.tokenExpiresAt!) });
  } catch (error) { next(error); }
});

receptionModuleRouter.get('/catalog', async (req: AuthRequest, res, next) => {
  try {
    const member = await membership(req);
    const authorization = catalogAuthorization(req, member);
    res.json({ ...await getRecepcionCatalog(catalogUser(member), authorization.check), role: authorization.role });
  } catch (error) { next(error); }
});
receptionModuleRouter.get('/catalog/products/:id/photo', async (req: AuthRequest, res, next) => {
  try {
    const member = await membership(req), authorization = catalogAuthorization(req, member);
    res.json(await getRecepcionProductPhoto(req.businessId!, catalogId.parse(req.params.id), authorization.check, receptionPhotoIndex(req.query.index)));
  } catch (error) { next(error); }
});
receptionModuleRouter.post('/catalog/sync', async (req: AuthRequest, res, next) => {
  try {
    const member = await membership(req);
    const operation = catalogOperation.parse(req.body);
    const authorization = catalogAuthorization(req, member, operation);
    const assistant = req.get('X-Lumis-Assistant-Task');
    const task = operation.kind === 'add-lot' ? 'receive_lot' :
      operation.kind === 'edit-supplier' || operation.kind === 'change-lot-supplier' ? 'edit_supplier' : undefined;
    if (assistant && (!task || assistant !== task)) throw badRequest('La confirmación corresponde a otra acción.');
    const check = async (connection: PoolConnection) => {
      if (assistant && await assistantWriteId(req, connection, task!) !== operation.id) throw badRequest('La confirmación corresponde a otra operación.');
      return authorization.check(connection);
    };
    const audit = assistant ? (connection: PoolConnection) => auditAssistantWrite(connection,
      { businessId: req.businessId!, userId: req.userId! }, operation.id, task!, operation) : undefined;
    res.json({ ...await syncRecepcionCatalog(catalogUser(member), operation, check, audit), role: authorization.role });
  } catch (error) { next(error); }
});
