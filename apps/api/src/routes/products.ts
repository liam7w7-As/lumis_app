import { Router } from 'express';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db/pool';
import { notFound } from '../middlewares/errorHandler';
import { AuthRequest, requireAuth, scopeToBusiness } from '../middlewares/requireAuth';

const createProductSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(150),
  description: z.string().trim().max(500).nullish().transform((v) => (v && v.length > 0 ? v : null)),
  price: z.number().min(0, 'El precio no puede ser negativo'),
  stock: z.number().int().min(0).default(0),
  unit: z.string().trim().min(1).max(20).default('Unidad'),
  codigoInterno: z.string().trim().max(50).nullish().transform((v) => (v && v.length > 0 ? v : null)),
  marca: z.string().trim().max(100).nullish().transform((v) => (v && v.length > 0 ? v : null)),
  procedencia: z.string().trim().max(100).nullish().transform((v) => (v && v.length > 0 ? v : null)),
});

const listProductSchema = z.object({
  search: z.string().trim().max(150).default(''),
  page: z.coerce.number().int().min(1).max(1000000).optional(),
});

export const productsRouter = Router();
productsRouter.use(requireAuth, scopeToBusiness('products'));

productsRouter.get('/', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const { search, page } = listProductSchema.parse(req.query);
    const params: unknown[] = [req.businessId];
    let sql =
      'SELECT id, name, description, price, stock, unit, codigo_interno, marca, procedencia FROM products WHERE business_id = ?';
    if (search.length > 0) {
      sql += ' AND name LIKE ?';
      params.push(`%${search}%`);
    }
    let meta: { currentPage: number; lastPage: number; total: number } | undefined;
    if (page !== undefined) {
      const [counts] = await pool.query<RowDataPacket[]>(
        'SELECT COUNT(*) AS total FROM products WHERE business_id = ?' + (search ? ' AND name LIKE ?' : ''), params,
      );
      const total = Number(counts[0]?.total ?? 0);
      meta = { currentPage: page, lastPage: Math.max(1, Math.ceil(total / 50)), total };
    }
    sql += ' ORDER BY name, id LIMIT ? OFFSET ?';
    const [rows] = await pool.query<RowDataPacket[]>(sql, [...params, page === undefined ? 100 : 50, page === undefined ? 0 : (page - 1) * 50]);
    res.json({
      products: rows.map((r) => ({
        id: r.id as number,
        name: r.name as string,
        description: (r.description as string | null) ?? null,
        price: Number(r.price),
        stock: Number(r.stock),
        unit: r.unit as string,
        codigoInterno: (r.codigo_interno as string | null) ?? null,
        marca: (r.marca as string | null) ?? null,
        procedencia: (r.procedencia as string | null) ?? null,
      })),
      ...(meta ? { meta } : {}),
    });
  } catch (err) {
    next(err);
  }
});

productsRouter.post('/', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const { name, description, price, stock, unit, codigoInterno, marca, procedencia } =
      createProductSchema.parse(req.body);
    const [ins] = await pool.query<ResultSetHeader>(
      `INSERT INTO products (business_id, user_id, name, description, price, stock, unit, codigo_interno, marca, procedencia)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.businessId, req.userId, name, description, price, stock, unit, codigoInterno, marca, procedencia],
    );
    res.status(201).json({
      product: { id: ins.insertId, name, description, price, stock, unit, codigoInterno, marca, procedencia },
    });
  } catch (err) {
    next(err);
  }
});

productsRouter.delete('/:id', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw notFound('Producto no encontrado');
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT id FROM products WHERE id = ? AND business_id = ?',
      [id, req.businessId],
    );
    if (rows.length === 0) {
      throw notFound('Producto no encontrado');
    }
    await pool.query('DELETE FROM products WHERE id = ?', [id]);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});
