import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as contracts from '../../apps/api/src/contracts/assistantHistory';

test('el historial se sincroniza por cuenta sin perder cambios locales ni repetir confirmaciones', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const imports: Record<string, unknown> = {
    '../../../api/src/contracts/assistantHistory': contracts,
    '../supplierCatalog/ids': { createSupplierCatalogId: randomUUID },
    'expo-sqlite': { openDatabaseAsync: async () => ({
      execAsync: async (sql: string) => db.exec(sql),
      getFirstAsync: async (sql: string, ...args: string[]) => db.prepare(sql).get(...args),
      runAsync: async (sql: string, ...args: string[]) => db.prepare(sql).run(...args),
    }) },
  };
  const { outputText } = ts.transpileModule(readFileSync(new URL('../../apps/mobile/src/lib/assistantHistory.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, require: (name: string) => { assert.ok(name in imports, name); return imports[name]; } });
  const { loadAssistantHistory: load, saveAssistantHistory: save, updateAssistantThread: update,
    syncAssistantHistory: sync, assistantConversationMemory: memory, setPendingAssistantWrite: pending,
    saveAssistantAppearance: appearance, setAssistantWorkflow: workflow } = exports;
  const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
  const cloud = new Map<string, contracts.AssistantRemoteThread>();
  const uploads: contracts.AssistantHistoryWrite[] = [];
  const transport = {
    list: async () => ({ threads: [...cloud.values()] }),
    save: async (body: contracts.AssistantHistoryWrite): Promise<contracts.AssistantHistoryResponse> => {
      uploads.push(plain(body));
      const previous = cloud.get(body.conversation.id);
      if (previous && previous.changeId !== body.conversation.changeId && previous.revision !== body.baseRevision) {
        return { state: 'conflict', thread: previous };
      }
      const thread = { ...body.conversation, revision: (previous?.revision ?? 0) + 1, updatedAt: new Date().toISOString() };
      cloud.set(thread.id, plain(thread));
      return { state: 'saved', thread };
    },
  };
  const controller = new AbortController();
  const id = randomUUID();
  let a = update(await load('phone-a'), id, [{ role: 'user', text: 'Cotiza para UMSA.' }, { role: 'assistant', text: '¿Qué producto?' }],
    { lastTask: { kind: 'draft_quote', client: 'UMSA' }, taskStatus: 'review', selectedProducts: [{ id: 12, name: 'Foco' }] });
  await save('phone-a', a);
  await appearance('phone-a', 'icon');
  a = await sync('phone-a', transport, controller.signal);
  assert.equal(a.appearance, 'icon');
  assert.equal(a.threads[0].syncedRevision, 1);
  let b = await sync('phone-b', transport, controller.signal);
  assert.equal(b.activeId, id);
  assert.equal(b.threads[0].turns[0].text, 'Cotiza para UMSA.');
  assert.equal(b.threads[0].memory.lastTask.client, 'UMSA');
  assert.equal(b.appearance, undefined, 'La apariencia se elige por usuario y dispositivo.');

  const originalTurns = a.threads[0].turns;
  a = update(a, id, [...originalTurns, { role: 'user', text: 'Agrega tres.' }]);
  a = pending(a, id, { id: randomUUID(), result: { message: 'Confirmación incierta', write: { kind: 'change_prices', changes: [] } } });
  await save('phone-a', a);
  const offline = { list: async () => { throw new Error('Sin internet'); }, save: transport.save };
  await assert.rejects(sync('phone-a', offline, controller.signal), /Sin internet/);
  assert.equal((await load('phone-a')).threads[0].turns.at(-1).text, 'Agrega tres.');

  b = update(b, id, [...originalTurns, { role: 'user', text: 'Agrega cinco.' }]);
  await save('phone-b', b);
  await sync('phone-b', transport, controller.signal);
  a = await sync('phone-a', transport, controller.signal);
  assert.equal(a.threads.length, 2, 'Las dos ramas se conservan al editar el mismo chat en dos teléfonos.');
  assert.notEqual(a.activeId, id);
  assert.ok(a.threads.find((thread: any) => thread.id === a.activeId).pendingBusiness);
  a = await sync('phone-a', transport, controller.signal);
  assert.equal(cloud.size, 2);
  assert.equal(JSON.stringify(uploads).includes('pendingBusiness'), false);
  assert.equal((await sync('phone-c', transport, controller.signal)).threads.some((thread: any) => thread.pendingBusiness), false);

  const sequenceId = randomUUID();
  const sequence = { steps: [{ from: 'quote', task: { kind: 'convert_quote', document: { paymentMethod: 'efectivo' } } }],
    completed: 1, total: 2, artifacts: { quote: 73 } };
  const withProgress = workflow(update(await load('sequence-user'), sequenceId,
    [{ role: 'user', text: 'Cotiza y después vende.' }]), sequenceId, sequence);
  await save('sequence-user', withProgress);
  await sync('sequence-user', transport, controller.signal);
  assert.deepEqual(plain((await load('sequence-user')).threads[0].workflow), sequence);
  assert.equal(JSON.stringify(uploads).includes('"workflow"'), false, 'Sincronizar historial no transfiere una cola de confirmaciones a otro teléfono.');
  assert.equal((await sync('other-phone', transport, controller.signal)).threads.some((thread: any) => thread.workflow), false);

  const many = Array.from({ length: 90 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', text: 'Mensaje ' + index + ' ' + 'x'.repeat(80) }));
  const bounded = update(await load('separate-account'), randomUUID(), many);
  const recalled = memory(bounded.threads[0], [...bounded.threads[0].turns, { role: 'user', text: 'Continúa' }]);
  assert.equal(bounded.threads[0].turns.length, 40);
  assert.ok(recalled.summary.length <= contracts.ASSISTANT_MEMORY_LIMIT);
  assert.match(recalled.summary, /Mensaje 83/);
  assert.equal((await load('separate-account')).threads.length, 0);

  // If the user types while an upload is in flight, acknowledging the old revision cannot erase the new message.
  const concurrentId = randomUUID();
  let concurrent = update(await load('concurrent'), concurrentId, [{ role: 'user', text: 'Primero' }]);
  await save('concurrent', concurrent);
  await sync('concurrent', { list: async () => ({ threads: [] }), save: async body => {
    concurrent = update(concurrent, concurrentId, [...concurrent.threads[0].turns, { role: 'user', text: 'Segundo' }]);
    await save('concurrent', concurrent);
    return { state: 'saved', thread: { ...body.conversation, revision: 1, updatedAt: new Date().toISOString() } };
  } }, controller.signal);
  const newest = (await load('concurrent')).threads[0];
  assert.equal(newest.turns.at(-1).text, 'Segundo');
  assert.notEqual(newest.changeId, newest.syncedChangeId);
  assert.equal(newest.syncedRevision, 1);
  controller.abort();
  await assert.rejects(sync('concurrent', transport, controller.signal), /cancelada/);
});
