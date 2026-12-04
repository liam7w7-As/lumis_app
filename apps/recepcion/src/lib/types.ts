export const TEXT_SIZES = ['small', 'normal', 'large', 'very-large', 'huge'] as const;
export type TextSize = typeof TEXT_SIZES[number];
export type ReceptionRole = 'admin' | 'designer';

export interface ReceptionUser {
  id: number;
  businessId: number;
  businessName: string;
  name: string;
  username: string;
  role: ReceptionRole;
  textSize: TextSize;
}

export interface ReceptionSession {
  token: string;
  expiresAt: string;
  user: ReceptionUser;
}

export interface CreateReceptionUser {
  name: string;
  username: string;
  password: string;
  role: ReceptionRole;
}

export function isReceptionUser(value: unknown): value is ReceptionUser {
  if (!value || typeof value !== 'object') return false;
  const user = value as Partial<ReceptionUser>;
  return typeof user.id === 'number' && Number.isSafeInteger(user.id) && user.id > 0
    && typeof user.businessId === 'number' && Number.isSafeInteger(user.businessId) && user.businessId > 0
    && typeof user.name === 'string' && typeof user.username === 'string' && typeof user.businessName === 'string'
    && (user.role === 'admin' || user.role === 'designer')
    && TEXT_SIZES.some(size => size === user.textSize);
}

export function isReceptionSession(value: unknown): value is ReceptionSession {
  if (!value || typeof value !== 'object') return false;
  const session = value as Partial<ReceptionSession>;
  return typeof session.token === 'string' && session.token.length > 0
    && typeof session.expiresAt === 'string' && Number.isFinite(Date.parse(session.expiresAt))
    && isReceptionUser(session.user);
}
