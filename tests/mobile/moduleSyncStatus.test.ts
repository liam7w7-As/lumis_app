import assert from 'node:assert/strict';
import test from 'node:test';
import { combineSyncStatus, retrySyncModules, type ModuleSyncStatus } from '../../apps/mobile/src/offline/moduleStatus';
import type { Status } from '../../apps/mobile/src/offline/types';

const commercial: Status = { online: true, pending: 0, syncing: false, errors: 0, preparing: false };
const reception: ModuleSyncStatus = { key: 'reception', label: 'Recepción', enabled: true, pendingCount: 0, syncing: false, error: null, lastSyncAt: null };
const catalog: ModuleSyncStatus = { ...reception, key: 'catalog', label: 'Mi catálogo' };

test('el indicador global cuenta las tres colas y desaparece después de confirmar todas', () => {
  assert.equal(combineSyncStatus(commercial, [{ ...catalog, pendingCount: 1 }]).pending, 1);
  const combined = combineSyncStatus({ ...commercial, pending: 4 }, [{ ...reception, pendingCount: 2 }, { ...catalog, pendingCount: 3, syncing: true }]);
  assert.equal(combined.pending, 9); assert.equal(combined.syncing, true);
  assert.deepEqual(combineSyncStatus(commercial, [reception, catalog]), { ...commercial, message: undefined });
});

test('revocar un módulo excluye su cola y error del indicador de la sesión actual', () => {
  const combined = combineSyncStatus(commercial, [{ ...reception, enabled: false, pendingCount: 20, error: 'Dato del perfil anterior', syncing: true }, catalog]);
  assert.equal(combined.pending, 0); assert.equal(combined.errors, 0); assert.equal(combined.syncing, false); assert.equal(combined.message, undefined);
});

test('fallos de un módulo se pueden revisar sin confundirlos con la cola comercial ni ocultar el modo offline', () => {
  const conflict = { ...catalog, pendingCount: 1, error: 'El catálogo cambió en otro dispositivo.' };
  const online = combineSyncStatus(commercial, [conflict]);
  assert.equal(online.errors, 1); assert.equal(online.message, conflict.error);
  const offline = combineSyncStatus({ ...commercial, online: false }, [conflict]);
  assert.equal(offline.online, false); assert.equal(offline.pending, 1); assert.equal(offline.errors, 0);
  assert.equal(combineSyncStatus({ ...commercial, errors: 1, message: 'Corrige el correo.' }, [conflict]).message, 'Corrige el correo.');
});

test('reintentar sincronización inicia todos los módulos y espera a todos aunque uno falle', async () => {
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  const seen: string[] = [];
  const retry = retrySyncModules([
    async () => { seen.push('commercial'); throw new Error('Correo inválido'); },
    async () => { seen.push('reception'); await gate; seen.push('confirmed'); },
    async () => { seen.push('catalog'); },
  ]);
  let complete = false; const outcome = assert.rejects(retry, /Correo inválido/).then(() => { complete = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(seen, ['commercial', 'reception', 'catalog']); assert.equal(complete, false);
  resume(); await outcome; assert.equal(complete, true); assert.equal(seen.at(-1), 'confirmed');
});
