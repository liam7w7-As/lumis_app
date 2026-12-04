import { readFileSync } from 'node:fs';
import { stdin, stderr } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/pool';
import { ApiError, notFound } from '../middlewares/errorHandler';
import { createRecepcionUser, recepcionAccountSchema } from '../lib/recepcionAccounts';

async function readPassword(): Promise<string> {
  if (!stdin.isTTY) return readFileSync(0, 'utf8').replace(/\r?\n$/, '');
  const muted = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const input = createInterface({ input: stdin, output: muted, terminal: true, historySize: 0 });
  const cancellation = new AbortController();
  input.once('SIGINT', () => cancellation.abort());
  try {
    stderr.write('Contraseña de Recepción: ');
    return await input.question('', { signal: cancellation.signal });
  } finally {
    input.close();
    stderr.write('\n');
  }
}

async function main() {
  const [id, username, name, ...extra] = process.argv.slice(2);
  const businessId = Number(id);
  if (!id || !/^[1-9]\d*$/.test(id) || !Number.isInteger(businessId) || businessId > 0xffffffff
    || !username || !name || extra.length) {
    throw new ApiError(400, 'Indica el ID de empresa, usuario y nombre. El comando pedirá la contraseña en privado.');
  }
  const [business] = await pool.execute<RowDataPacket[]>('SELECT id FROM business WHERE id = ?', [businessId]);
  if (!business.length) throw notFound('No existe una empresa de Lumis con ese ID.');
  const password = await readPassword();
  const account = recepcionAccountSchema.safeParse({ username, name, password, role: 'admin' });
  if (!account.success) throw new ApiError(400, account.error.issues[0].message);
  const user = await createRecepcionUser(businessId, account.data);
  if (!user) throw new Error('No se encontró el administrador recién registrado.');
  console.log(`Administrador de Recepción creado: @${user.username} · ${user.businessName}`);
}

void main().catch((error: unknown) => {
  console.error(error instanceof ApiError ? error.message : 'No se pudo crear el administrador de Recepción.');
  process.exitCode = 1;
}).finally(() => pool.end());
