import test from 'node:test';
import assert from 'node:assert/strict';
import { createFormDraft, checkedDraft, draftKey, type DraftStorage } from '../src/lib/formDrafts';

const initial = () => ({ name: '', phone: '', email: '' });
const memory = (): DraftStorage => {
  const values = new Map<string, string>();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); }, removeItem: key => { values.delete(key); } };
};
test('un borrador sobrevive a reabrir el formulario y se separa por usuario, empresa y tipo', () => {
  const storage = memory();
  const open = (business = 1, user = 1, form = 'client') => createFormDraft(draftKey(business, user, form), initial, storage, value => checkedDraft(value, initial()));
  open().update({ name: 'David', phone: '77712345', email: '' });
  assert.deepEqual(open().getSnapshot().value, { name: 'David', phone: '77712345', email: '' });
  assert.equal(open().getSnapshot().restored, true);
  assert.equal(open(1, 2).getSnapshot().dirty, false);
  assert.equal(open(2, 1).getSnapshot().dirty, false);
  assert.equal(open(1, 1, 'article').getSnapshot().dirty, false);
});
test('el reintento de un alta conserva su clave tras recargar y al descartar no reaparece el formulario', () => {
  const storage = memory(), key = draftKey(1, 1, 'client');
  const open = () => createFormDraft(key, initial, storage, value => checkedDraft(value, initial()));
  const draft = open(); draft.update(previous => ({ ...previous, name: 'Cliente' }));
  const body = { name: 'Cliente' };
  const id = draft.operation('/api/clients', body);
  assert.equal(open().operation('/api/clients', body), id);
  assert.notEqual(open().operation('/api/clients', { name: 'Otro cliente' }), id);
  draft.clear();
  assert.equal(open().getSnapshot().dirty, false);
  assert.notEqual(open().operation('/api/clients', body), id);
});
test('un fallo de almacenamiento mantiene los datos actuales y muestra que no están guardados', () => {
  let fail = true;
  const storage = memory(), set = storage.setItem;
  storage.setItem = (key, value) => { if (fail) throw Error('quota'); set(key, value); };
  const draft = createFormDraft('test', initial, storage, value => checkedDraft(value, initial()));
  draft.update({ ...initial(), name: 'No perder' });
  assert.equal(draft.getSnapshot().value.name, 'No perder');
  assert.equal(draft.getSnapshot().saved, false);
  assert.match(draft.getSnapshot().error, /Mantén/);
  fail = false; draft.retry();
  assert.equal(draft.getSnapshot().saved, true);
});
test('un borrador incompleto o con formato anterior no rompe el formulario', () => {
  const storage = memory(); storage.setItem('test', JSON.stringify({ version: 0, value: { name: null } }));
  const draft = createFormDraft('test', initial, storage, value => checkedDraft(value, initial()));
  assert.deepEqual(draft.getSnapshot().value, initial());
  assert.ok(draft.getSnapshot().error);
});
