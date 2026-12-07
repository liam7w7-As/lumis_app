import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db/pool';
import { conflict } from '../middlewares/errorHandler';
import { hashPassword } from './password';

const username = z.string().trim().toLowerCase().min(3).max(60)
  .regex(/^[a-z0-9._-]+$/, 'Usa letras, números, punto, guion o guion bajo para el usuario.');

export const recepcionTextSize = z.enum(['small', 'normal', 'large', 'very-large', 'huge']);
export const recepcionAccountSchema = z.object({
  username,
  name: z.string().trim().min(2).max(120),
  password: z.string().min(8, 'Usa al menos 8 caracteres.').max(72)
    .refine(value => Buffer.byteLength(value, 'utf8') <= 72, 'La contraseña admite hasta 72 bytes en UTF-8.'),
  role: z.enum(['admin', 'designer']),
}).strict();
export const recepcionLoginSchema = z.object({
  username,
  password: z.string().min(1).max(72)
    .refine(value => Buffer.byteLength(value, 'utf8') <= 72, 'La contraseña admite hasta 72 bytes en UTF-8.'),
}).strict();

export interface RecepcionUser {
  id: number;
  businessId: number;
  businessName: string;
  username: string;
  name: string;
  role: z.infer<typeof recepcionAccountSchema>['role'];
  textSize: z.infer<typeof recepcionTextSize>;
}

interface UserRow extends RowDataPacket {
  id: number;
  business_id: number;
  business_name: string;
  username: string;
  name: string;
  role: RecepcionUser['role'];
  text_size: RecepcionUser['textSize'];
}

interface LoginRow extends UserRow {
  password_hash: string;
}

const userQuery = `
  SELECT u.id, u.business_id, b.nombre AS business_name, u.username, u.name, u.role, u.text_size
  FROM recepcion_users u JOIN business b ON b.id = u.business_id
`;
const toUser = (row: UserRow): RecepcionUser => ({
  id: row.id, businessId: row.business_id, businessName: row.business_name,
  username: row.username, name: row.name, role: row.role, textSize: row.text_size,
});

export async function getRecepcionUser(userId: number, businessId: number) {
  const [rows] = await pool.query<UserRow[]>(
    userQuery + 'WHERE u.id = ? AND u.business_id = ? AND u.enabled = 1 AND u.lumis_user_id IS NULL', [userId, businessId],
  );
  return rows[0] ? toUser(rows[0]) : null;
}

export async function getRecepcionLogin(username: string) {
  const [rows] = await pool.query<LoginRow[]>(`
    SELECT u.id, u.business_id, b.nombre AS business_name, u.username, u.name, u.role, u.text_size, u.password_hash
    FROM recepcion_users u JOIN business b ON b.id = u.business_id
    WHERE u.username = ? AND u.enabled = 1 AND u.lumis_user_id IS NULL
  `, [username]);
  return rows[0] ? { user: toUser(rows[0]), passwordHash: rows[0].password_hash } : null;
}

export async function listRecepcionUsers(businessId: number) {
  const [rows] = await pool.query<UserRow[]>(
    userQuery + 'WHERE u.business_id = ? AND u.enabled = 1 AND u.lumis_user_id IS NULL ORDER BY u.name, u.id', [businessId],
  );
  return rows.map(toUser);
}

export async function createRecepcionUser(businessId: number, values: z.infer<typeof recepcionAccountSchema>) {
  const passwordHash = await hashPassword(values.password);
  let result: ResultSetHeader;
  try {
    [result] = await pool.execute<ResultSetHeader>(
      'INSERT INTO recepcion_users (business_id, username, name, password_hash, role) VALUES (?, ?, ?, ?, ?)',
      [businessId, values.username, values.name, passwordHash, values.role],
    );
  } catch (error) {
    if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
      throw conflict('Ese usuario de Recepción ya existe.');
    }
    throw error;
  }
  return getRecepcionUser(result.insertId, businessId);
}
