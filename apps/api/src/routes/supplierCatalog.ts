import { Router } from 'express';
import { authenticateUser, type AuthRequest } from '../middlewares/requireAuth';
import { readSupplierCatalogSnapshot, syncSupplierCatalog } from '../lib/supplierCatalog';
import { supplierCatalogOperationSchema } from '../lib/supplierCatalogSchema';

export const supplierCatalogRouter = Router();
supplierCatalogRouter.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
supplierCatalogRouter.use(authenticateUser);

supplierCatalogRouter.get('/snapshot', async (req: AuthRequest, res, next) => {
  try { res.json(await readSupplierCatalogSnapshot(req.businessId!, req.userId!)); }
  catch (error) { next(error); }
});
supplierCatalogRouter.post('/sync', async (req: AuthRequest, res, next) => {
  try { res.json(await syncSupplierCatalog(req.businessId!, req.userId!, supplierCatalogOperationSchema.parse(req.body))); }
  catch (error) { next(error); }
});
