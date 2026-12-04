import { createHmac } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { ResultSetHeader } from 'mysql2/promise';
import { config } from '../config';
import { pool } from '../db/pool';
import { ApiError, unauthorized } from '../middlewares/errorHandler';
import { getRecepcionLogin, getRecepcionUser, type RecepcionUser } from './recepcionAccounts';
import { verifyPassword } from './password';

const audience = 'lumis-recepcion';
// La API de ventas usa otra clave, incluso cuando ambas comparten JWT_SECRET.
const key = createHmac('sha256', config.jwtSecret).update(audience).digest();
const sessionSeconds = 7 * 24 * 60 * 60;
const dummyHash = '$2b$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2uheWG/igi.';

export interface RecepcionRequest extends Request {
  recepcionUser?: RecepcionUser;
}

export async function loginRecepcion(username: string, password: string) {
  const account = await getRecepcionLogin(username);
  if (!account) {
    await verifyPassword(password, dummyHash);
    throw unauthorized('Usuario o contraseña incorrectos.');
  }

  const { user, passwordHash } = account;
  const [attempt] = await pool.execute<ResultSetHeader>(`
    UPDATE recepcion_users
    SET login_attempts = IF(login_window_started > UTC_TIMESTAMP() - INTERVAL 15 MINUTE, login_attempts + 1, 1),
        login_window_started = IF(login_window_started > UTC_TIMESTAMP() - INTERVAL 15 MINUTE, login_window_started, UTC_TIMESTAMP())
    WHERE id = ? AND business_id = ? AND enabled = 1
      AND (login_attempts < 10 OR login_window_started <= UTC_TIMESTAMP() - INTERVAL 15 MINUTE)
  `, [user.id, user.businessId]);
  if (!attempt.affectedRows) {
    throw new ApiError(429, 'Demasiados intentos. Intenta de nuevo en 15 minutos.');
  }
  if (!await verifyPassword(password, passwordHash)) {
    throw unauthorized('Usuario o contraseña incorrectos.');
  }
  await pool.execute(
    'UPDATE recepcion_users SET login_attempts = 0, login_window_started = NULL WHERE id = ? AND business_id = ? AND enabled = 1',
    [user.id, user.businessId],
  );
  const currentUser = await getRecepcionUser(user.id, user.businessId);
  if (!currentUser) throw unauthorized('Usuario o contraseña incorrectos.');
  const expires = Math.floor(Date.now() / 1000) + sessionSeconds;
  const token = jwt.sign({ businessId: user.businessId, exp: expires }, key, {
    algorithm: 'HS256', audience, subject: String(user.id),
  });
  return { token, expiresAt: new Date(expires * 1000).toISOString(), user: currentUser };
}

export async function requireRecepcionUser(req: RecepcionRequest, _res: Response, next: NextFunction) {
  try {
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) throw unauthorized('Inicia sesión en Recepción.');
    let payload: jwt.JwtPayload | string;
    try {
      payload = jwt.verify(auth.slice(7), key, { algorithms: ['HS256'], audience });
    } catch {
      throw unauthorized('Tu sesión de Recepción venció. Inicia sesión de nuevo.');
    }
    if (typeof payload === 'string' || typeof payload.sub !== 'string'
      || !/^[1-9]\d*$/.test(payload.sub) || !Number.isSafeInteger(payload.businessId)) {
      throw unauthorized('Tu sesión de Recepción no es válida.');
    }
    const user = await getRecepcionUser(Number(payload.sub), payload.businessId);
    if (!user) throw unauthorized('Tu acceso a Recepción ya no está disponible.');
    req.recepcionUser = user;
    next();
  } catch (error) { next(error); }
}

export function requireRecepcionAdmin(req: RecepcionRequest, _res: Response, next: NextFunction) {
  if (req.recepcionUser?.role !== 'admin') {
    return next(new ApiError(403, 'Solo un administrador de Recepción puede realizar esta acción.'));
  }
  next();
}
