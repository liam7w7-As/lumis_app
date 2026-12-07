import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/pool';
import { hashPassword } from './password';
import { recepcionAccountSchema } from './recepcionAccounts';

/** Alta inicial opcional desde hPanel, sin credenciales predeterminadas ni restablecimientos. */
export async function bootstrapRecepcionAdmin(environment: NodeJS.ProcessEnv = process.env) {
  const username = environment.RECEPCION_BOOTSTRAP_USERNAME;
  const password = environment.RECEPCION_BOOTSTRAP_PASSWORD;
  if (!username && !password) return false;

  const connection = await pool.getConnection();
  let locked = false;
  let transaction = false;
  try {
    const [lock] = await connection.query<RowDataPacket[]>(
      "SELECT GET_LOCK(CONCAT(LEFT(DATABASE(),40),':recepcion-bootstrap'),10) AS acquired",
    );
    locked = lock[0]?.acquired === 1;
    if (!locked) throw new Error('No se pudo bloquear la configuración inicial de Recepción.');

    const [existing] = await connection.query<RowDataPacket[]>('SELECT id FROM recepcion_users WHERE lumis_user_id IS NULL LIMIT 1');
    if (existing.length) return false;

    const account = recepcionAccountSchema.safeParse({
      username,
      password,
      name: environment.RECEPCION_BOOTSTRAP_NAME?.trim() || 'Administrador',
      role: 'admin',
    });
    const businessName = environment.RECEPCION_BOOTSTRAP_BUSINESS_NAME?.trim() || 'Recepción';
    if (!account.success || businessName.length > 150) {
      throw new Error(
        'Configura RECEPCION_BOOTSTRAP_USERNAME y RECEPCION_BOOTSTRAP_PASSWORD (8–72 bytes), y un nombre de empresa de hasta 150 caracteres.',
      );
    }

    const passwordHash = await hashPassword(account.data.password);
    await connection.beginTransaction();
    transaction = true;
    // Una empresa propia evita unir por accidente el catálogo de otro cliente de Lumis.
    const [business] = await connection.execute<ResultSetHeader>(
      'INSERT INTO business (nombre) VALUES (?)', [businessName],
    );
    await connection.execute(
      'INSERT INTO recepcion_users (business_id,username,name,password_hash,role) VALUES (?,?,?,?,?)',
      [business.insertId, account.data.username, account.data.name, passwordHash, 'admin'],
    );
    await connection.commit();
    transaction = false;
    console.log('Administrador de Recepción creado. Retira las variables RECEPCION_BOOTSTRAP de hPanel.');
    return true;
  } catch (error) {
    if (transaction) await connection.rollback();
    throw error;
  } finally {
    try {
      if (locked) await connection.query("SELECT RELEASE_LOCK(CONCAT(LEFT(DATABASE(),40),':recepcion-bootstrap'))");
    } finally {
      connection.release();
    }
  }
}
