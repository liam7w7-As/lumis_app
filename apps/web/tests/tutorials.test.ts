import test from 'node:test';
import assert from 'node:assert/strict';
import { createTutorialProgress, type Progress } from '../src/tutorials/progress';
import { guideForPath } from '../src/tutorials/guides';
const record = (guide: Progress['guide'] = 'quotes'): Progress => ({ guide, status: 'in_progress', stepId: 'search', version: 1, updatedAt: new Date().toISOString() });

test('cada cuenta carga su avance, incluyendo Recepción y Mi catálogo', async () => {
  const a = createTutorialProgress({ read: async () => [{ ...record('reception'), status: 'completed' }], write: async value => value });
  const b = createTutorialProgress({ read: async () => [], write: async value => value });
  await Promise.all([a.refresh(), b.refresh()]);
  assert.equal(a.getSnapshot().records.reception?.status, 'completed');
  assert.equal(b.getSnapshot().records.reception, undefined);
  assert.equal(guideForPath('/recepcion/producto/abc'), 'reception');
  assert.equal(guideForPath('/quotes/2/preview'), 'pdf');
});
test('una lectura antigua no hace retroceder los pasos y las escrituras conservan su orden', async () => {
  let resolve!: (records: Progress[]) => void;
  const writes: string[] = [];
  const store = createTutorialProgress({ read: () => new Promise<Progress[]>(done => { resolve = done; }), write: async value => { writes.push(value.stepId!); return value; } });
  const pending = store.refresh(); await Promise.resolve();
  store.save('quotes', 'in_progress', 'row');
  store.save('quotes', 'completed', 'create');
  resolve([record()]); await pending;
  await new Promise(done => setTimeout(done, 0));
  assert.equal(store.getSnapshot().records.quotes?.status, 'completed');
  assert.equal(store.getSnapshot().ready, true);
  assert.deepEqual(writes, ['row', 'create']);
});
test('las guías manuales siguen disponibles si el servidor no responde y una sesión cerrada no se actualiza', async () => {
  const store = createTutorialProgress({ read: async () => { throw Error('network'); }, write: async value => value });
  await store.refresh(); assert.equal(store.getSnapshot().ready, true); assert.ok(store.getSnapshot().error);
  store.save('quotes', 'in_progress', 'search');
  assert.equal(store.getSnapshot().records.quotes?.stepId, 'search');
  const state = store.getSnapshot(); store.dispose(); store.save('sales', 'completed', 'create');
  assert.equal(store.getSnapshot(), state);
});
