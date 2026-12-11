import { Router } from 'express';
import type { RecepcionRequest } from '../lib/recepcionAuth';
import { getRecepcionCatalog, getRecepcionProductPhoto, receptionPhotoIndex, syncRecepcionCatalog } from '../lib/recepcionCatalog';
import { catalogId, catalogOperation } from '../lib/recepcionCatalogSchema';

export const recepcionCatalogRouter = Router();

recepcionCatalogRouter.get('/', async (req: RecepcionRequest, res, next) => {
  try {
    res.json(await getRecepcionCatalog(req.recepcionUser!));
  } catch (error) { next(error); }
});

recepcionCatalogRouter.get('/products/:id/photo', async (req: RecepcionRequest, res, next) => {
  try {
    const id = catalogId.parse(req.params.id);
    res.json(await getRecepcionProductPhoto(req.recepcionUser!.businessId, id, undefined, receptionPhotoIndex(req.query.index)));
  } catch (error) { next(error); }
});

recepcionCatalogRouter.post('/sync', async (req: RecepcionRequest, res, next) => {
  try {
    res.json(await syncRecepcionCatalog(req.recepcionUser!, catalogOperation.parse(req.body)));
  } catch (error) { next(error); }
});
