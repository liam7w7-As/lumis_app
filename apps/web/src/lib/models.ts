import type { User, CompanyLicense } from '../../../mobile/src/lib/api';
import { WebApiError } from './api';
export type { User, Business, CompanyLicense, DashboardStats, DashboardPeriod, Agent, Branch } from '../../../mobile/src/lib/api';
export type { ReceptionModuleSession, ReceptionModuleMember, ReceptionModuleAccess } from '../../../api/src/contracts/receptionModule';

export function checkedUser(value: unknown): User {
  const user = value as User & { enabled?: boolean };
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0 || !Number.isSafeInteger(user.businessId) || user.businessId <= 0
    || typeof user.name !== 'string' || typeof user.username !== 'string'
    || !['admin', 'seller'].includes(user.role) || !['light', 'dark', 'system'].includes(user.themeMode) || user.enabled === false) {
    throw new WebApiError(502, 'No se pudo verificar tu cuenta. Intenta nuevamente.', 'INVALID_SESSION_RESPONSE');
  }
  return user;
}
export function workspacePolicy(user: User, license: CompanyLicense | null, error = '') {
  const admin = user.role === 'admin';
  const writable = !error && !!license && license.state === 'active' && license.hasSeat && !license.readOnly;
  return { admin, writable, company: admin && writable, color: admin && writable && !!license?.features.brandColors,
    users: admin && writable && !!license && (license.users.limit === null || license.users.enabled < license.users.limit),
    receptionAccess: admin,
  };
}
