import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function preferenceModule(open: () => Promise<unknown>) {
  const { outputText } = ts.transpileModule(readFileSync(new URL('../../apps/recepcion/src/lib/voicePreference.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: { loadVoicePreference(scope: string): Promise<boolean>; saveVoicePreference(scope: string, enabled: boolean): Promise<void> } = {} as any;
  runInNewContext(outputText, { exports, require: (name: string) => {
    assert.equal(name, 'expo-sqlite'); return { openDatabaseAsync: open };
  } });
  return exports;
}

test('el interruptor se conserva por cuenta y reutiliza la conexión al navegar', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let opened = 0;
  const open = async () => {
    opened++;
    return {
      execAsync: async (sql: string) => db.exec(sql),
      getFirstAsync: async (sql: string, ...args: string[]) => db.prepare(sql).get(...args),
      runAsync: async (sql: string, ...args: (string | number)[]) => db.prepare(sql).run(...args),
    };
  };
  const preferences = preferenceModule(open);
  // A write also initializes the schema; it does not rely on an earlier screen's read.
  await preferences.saveVoicePreference('business-a:user-1', false);
  assert.equal(await preferences.loadVoicePreference('business-a:user-1'), false);
  assert.equal(await preferences.loadVoicePreference('business-b:user-1'), true);
  await preferences.saveVoicePreference('business-a:user-1', true);
  assert.equal(await preferences.loadVoicePreference('business-a:user-1'), true);
  await Promise.all([preferences.loadVoicePreference('a'), preferences.loadVoicePreference('b')]);
  assert.equal(opened, 1);
  const restarted = preferenceModule(open);
  assert.equal(await restarted.loadVoicePreference('business-a:user-1'), true);
});

test('un fallo al abrir no bloquea el siguiente intento de guardar la preferencia', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let attempts = 0;
  const preferences = preferenceModule(async () => {
    if (++attempts === 1) throw Error('Temporary open failure');
    return { execAsync: async (sql: string) => db.exec(sql),
      runAsync: async (sql: string, ...args: (string | number)[]) => db.prepare(sql).run(...args) };
  });
  await assert.rejects(preferences.saveVoicePreference('user', true), /Temporary open failure/);
  await preferences.saveVoicePreference('user', true);
  assert.equal(attempts, 2);
});
