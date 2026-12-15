import { Router } from 'express';
import { z } from 'zod';
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/pool';
import { authenticateUser, type AuthRequest } from '../middlewares/requireAuth';
import { notFound } from '../middlewares/errorHandler';

/** Regular company media remains readable after a license expires for document export. */
export const productMediaRouter = Router();
productMediaRouter.use(authenticateUser);
productMediaRouter.use((_req, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); next(); });
productMediaRouter.get('/:source/:id', async (req: AuthRequest, res, next) => {
  try {
    const source = z.enum(['articles', 'supplier_catalog']).parse(req.params.source);
    const id = source === 'articles' ? z.string().regex(/^[1-9]\d{0,14}$/).parse(req.params.id)
      : z.string().uuid().transform(value => value.toLowerCase()).parse(req.params.id);
    const parent = source === 'articles' ? 'products' : 'supplier_catalog_items';
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT m.version,m.photo FROM product_media m JOIN ' + parent + ' p ON p.business_id=m.business_id AND p.id=m.product_id '
      + 'WHERE m.business_id=? AND m.source=? AND m.product_id=?' + (source === 'supplier_catalog' ? ' AND p.active=1' : ''),
      [req.businessId!, source, id]);
    if (!rows.length || !Buffer.isBuffer(rows[0].photo) || !rows[0].photo.length) throw notFound('Este producto no tiene una foto disponible.');
    res.json({ base64: rows[0].photo.toString('base64'), version: rows[0].version });
  } catch (error) { next(error); }
});
