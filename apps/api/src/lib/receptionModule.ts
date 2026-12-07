import { randomBytes } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/pool';
import { ApiError, notFound, unauthorized } from '../middlewares/errorHandler';
import type { RecepcionUser } from './recepcionAccounts';
import type {
  ReceptionModuleAccess, ReceptionModuleMember, ReceptionModuleRole, ReceptionModuleSession,
} from '../contracts/receptionModule';
import { assertWritable, licenseSnapshot } from './licenses';
import type { CatalogOperation } from './recepcionCatalogSchema';
import { BUSINESS_COLUMNS } from './businessProfile';

interface LumisAccount extends RowDataPacket {
  id: number; business_id: number; name: string; username: string;
  role: 'admin' | 'seller'; theme_mode: ReceptionModuleSession['themeMode']; enabled: number;
}
interface MemberRow extends RowDataPacket {
  id: number; business_id: number; lumis_access: ReceptionModuleAccess;
  text_size: ReceptionModuleSession['textSize']; enabled: number;
}
export interface ReceptionMembership {
  account: LumisAccount;
  member: MemberRow;
  role: ReceptionModuleRole;
}
const denied = () => new ApiError(403, 'Tu administrador no te ha concedido acceso a Recepción.', 'RECEPTION_ACCESS_DENIED');

async function transaction<T>(work: (connection: PoolConnection) => Promise<T>): Promise<T> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally { connection.release(); }
}

async function accountFor(connection: PoolConnection, id: number, businessId: number, lock = true) {
  const [rows] = await connection.query<LumisAccount[]>(
    'SELECT id,business_id,name,username,role,theme_mode,enabled FROM users WHERE id = ?' + (lock ? ' FOR UPDATE' : ''), [id],
  );
  const account = rows[0];
  if (!account || !account.enabled) throw unauthorized('Tu usuario ya no está disponible.');
  if (Number(account.business_id) !== businessId) throw denied();
  return account;
}

async function memberFor(connection: PoolConnection, account: LumisAccount, access?: ReceptionModuleAccess) {
  const [members] = await connection.query<MemberRow[]>(
    'SELECT id,business_id,lumis_access,text_size,enabled FROM recepcion_users WHERE lumis_user_id = ? FOR UPDATE', [account.id],
  );
  if (members[0]) {
    if (Number(members[0].business_id) !== Number(account.business_id)) throw denied();
    return members[0];
  }
  if (account.role !== 'admin' && access === undefined) throw denied();
  // An internal identity for existing operation FKs, never another login/password.
  // The slash is disallowed by legacy login validation; legacy queries also exclude it.
  await connection.execute(
    `INSERT INTO recepcion_users (business_id,username,name,password_hash,role,lumis_user_id,lumis_access)
     VALUES (?,?,?,?,?,?,?)`,
    [account.business_id, 'lumis/' + account.id, account.name, '!session-only:' + randomBytes(32).toString('hex'),
      account.role === 'admin' ? 'admin' : 'designer', account.id, access ?? 'none'],
  );
  const [created] = await connection.query<MemberRow[]>(
    'SELECT id,business_id,lumis_access,text_size,enabled FROM recepcion_users WHERE lumis_user_id = ?', [account.id],
  );
  return created[0];
}

/** Locks the canonical account so concurrent requests create only one module member. */
export function resolveReceptionMembership(accountId: number, businessId: number): Promise<ReceptionMembership> {
  return transaction(async connection => {
    const account = await accountFor(connection, accountId, businessId);
    const member = await memberFor(connection, account);
    if (!member.enabled || account.role !== 'admin' && member.lumis_access === 'none') throw denied();
    return { account, member, role: account.role === 'admin' ? 'admin' : member.lumis_access === 'design' ? 'designer' : 'viewer' };
  });
}

/** Resolve authorization inside the same transaction/snapshot as catalog data.
 * Mutations lock canonical identity, member access and license before receipts;
 * read-only snapshots select private fields using the role valid at their start. */
export async function authorizeReceptionCatalog(
  connection: PoolConnection, accountId: number, businessId: number, memberId: number, operation?: CatalogOperation,
): Promise<ReceptionMembership> {
  const account = await accountFor(connection, accountId, businessId, operation !== undefined);
  const [members] = await connection.query<MemberRow[]>(
    'SELECT id,business_id,lumis_access,text_size,enabled FROM recepcion_users WHERE lumis_user_id=? AND id=? AND business_id=?'
      + (operation ? ' FOR UPDATE' : ''), [accountId, memberId, businessId]);
  const member = members[0];
  if (!member?.enabled || account.role !== 'admin' && member.lumis_access === 'none') throw denied();
  const role: ReceptionModuleRole = account.role === 'admin' ? 'admin' : member.lumis_access === 'design' ? 'designer' : 'viewer';
  if (operation) {
    if (role === 'viewer' || role === 'designer' && (operation.kind !== 'set-art' || !operation.done)) {
      throw new ApiError(403, 'Tu permiso de Recepción no permite realizar este cambio.', 'RECEPTION_ACTION_DENIED');
    }
    await assertWritable(businessId, accountId, connection, true);
  }
  return { account, member, role };
}

/** The catalog engine keeps its original identity namespace and durable operation receipts. */
export function catalogUser({ account, member, role }: ReceptionMembership): RecepcionUser {
  return {
    id: member.id, businessId: account.business_id, businessName: '', name: account.name,
    username: account.username, role: role === 'admin' ? 'admin' : 'designer', textSize: member.text_size,
  };
}

export async function receptionModuleSession(membership: ReceptionMembership, tokenExpiry: number): Promise<ReceptionModuleSession> {
  const { account, member, role } = membership;
  if (!Number.isFinite(tokenExpiry) || tokenExpiry * 1000 <= Date.now()) throw unauthorized('Vuelve a iniciar sesión.');
  const [businesses] = await pool.query<RowDataPacket[]>(
    'SELECT ' + BUSINESS_COLUMNS + ' FROM business WHERE id = ?', [account.business_id],
  );
  const business = businesses[0];
  if (!business) throw notFound('Empresa no encontrada.');
  const license = await licenseSnapshot(account.business_id, account.id);
  const writable = !license.readOnly;
  return {
    version: 1, source: 'lumis', accountId: account.id, businessId: account.business_id, memberId: member.id,
    role, user: { name: account.name, username: account.username, role: account.role },
    business: {
      id: business.id, nombre: business.nombre, color_primario: business.color_primario, moneda: business.moneda,
      logo_url: business.logo_url, sello_url: business.sello_url,
    },
    themeMode: account.theme_mode, textSize: member.text_size,
    permissions: {
      readCatalog: true, writeCatalog: writable && role === 'admin', viewCosts: role === 'admin',
      markArt: writable && role !== 'viewer', manageAccess: role === 'admin',
      scan: writable && role === 'admin' && license.scannerAvailable &&
        (license.quotas.scans.remaining === null || license.quotas.scans.remaining > 0),
    },
    readOnly: !writable || role === 'viewer',
    license: {
      plan: license.plan,
      state: license.state === 'active' ? 'active' : license.state === 'expired' ? 'expired' : 'suspended',
      expiresAt: license.expiresAt?.toISOString() ?? null,
    },
    expiresAt: new Date(tokenExpiry * 1000).toISOString(),
  };
}

export async function listReceptionAccess(businessId: number): Promise<ReceptionModuleMember[]> {
  const [rows] = await pool.query<RowDataPacket[]>(`
    SELECT u.id,u.name,u.username,u.role,u.enabled,r.lumis_access
    FROM users u LEFT JOIN recepcion_users r ON r.lumis_user_id=u.id AND r.business_id=u.business_id
    WHERE u.business_id=? ORDER BY (u.role='admin') DESC,u.name,u.id
  `, [businessId]);
  return rows.map(row => ({
    accountId: Number(row.id), name: row.name, username: row.username, role: row.role, enabled: !!row.enabled,
    access: row.role === 'admin' ? 'admin' : row.lumis_access ?? 'none',
  }));
}

export async function setReceptionAccess(actorId: number, businessId: number, accountId: number, access: ReceptionModuleAccess) {
  await transaction(async connection => {
    const actor = await accountFor(connection, actorId, businessId);
    if (actor.role !== 'admin') throw denied();
    const [targets] = await connection.query<LumisAccount[]>(
      'SELECT id,business_id,name,username,role,theme_mode,enabled FROM users WHERE id=? AND business_id=? FOR UPDATE',
      [accountId, businessId],
    );
    const account = targets[0];
    if (!account) throw notFound('Usuario no encontrado en esta empresa.');
    if (account.role === 'admin') throw new ApiError(400, 'El administrador ya tiene acceso completo.', 'RECEPTION_ADMIN_ACCESS');
    const member = await memberFor(connection, account, access);
    await connection.execute(
      'UPDATE recepcion_users SET lumis_access=? WHERE id=? AND business_id=? AND lumis_user_id=?',
      [access, member.id, businessId, account.id],
    );
  });
  return listReceptionAccess(businessId);
}
