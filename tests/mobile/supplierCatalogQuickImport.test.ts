import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { CatalogSupplier, SupplierCatalogItemInput, SupplierCatalogOperation } from '../../apps/api/src/contracts/supplierCatalog';
import * as assistantTask from '../../apps/mobile/src/supplierCatalog/import/assistantTask';
import type { CatalogPricingRule } from '../../apps/api/src/contracts/supplierCatalog';
import * as quick from '../../apps/mobile/src/supplierCatalog/import/quickImport';
import { supplierCatalogScope } from '../../apps/mobile/src/supplierCatalog/model';
import { CatalogUpdateCancelledError } from '../../apps/mobile/src/supplierCatalog/updates/coordinator';
import { catalogSearchKey } from '../../apps/mobile/src/supplierCatalog/ui/catalogFormModel';

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const settle = () => new Promise(resolve => setImmediate(resolve));
const identifiers = () => { let serial = 0; return () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`; };
const supplier: CatalogSupplier = { id: '00000000-0000-4000-8000-000000000999', name: 'Proveedor Andes',
  contact: 'Ana', phone: '70000000', email: '', notes: 'Proveedor previo', version: 7 };
const incoming = (catalogId: string): SupplierCatalogItemInput[] => [{ id: '00000000-0000-4000-8000-000000000888', catalogId,
  sku: '001', name: 'Café', description: '', unit: '', brand: 'Andes', origin: 'Bolivia', supplierPrice: 0, salePrice: null }];
function memory() {
  const values = new Map<string, string>(), deleted: string[] = [], writes: string[] = [];
  return { values, deleted, writes,
    readDraft: async (key: string) => values.get(key) ?? null,
    writeDraft: async (key: string, value: string) => { writes.push(key); values.set(key, value); },
    deleteDraft: async (key: string) => { deleted.push(key); values.delete(key); },
  };
}

test('el cursor privado sobrevive al reinicio, separa modos/cuentas y rota después de guardar', async () => {
  const store = memory(), id = identifiers();
  const first = await quick.openQuickImportCursor(store, 'empresa A / usuario 1', [], id, 'scan');
  const reopenedStore = { readDraft: store.readDraft, writeDraft: store.writeDraft };
  assert.deepEqual(await quick.openQuickImportCursor(reopenedStore, 'empresa A / usuario 1', [], id, 'scan'), first);
  assert.equal(store.writes.length, 1);
  const file = await quick.openQuickImportCursor(store, 'empresa A / usuario 1', [], id, 'file');
  const other = await quick.openQuickImportCursor(store, 'empresa B / usuario 1', [], id, 'scan');
  assert.notEqual(file.id, first.id); assert.notEqual(other.id, first.id);
  const rotated = await quick.openQuickImportCursor(store, 'empresa A / usuario 1', [first.id], id, 'scan');
  assert.notEqual(rotated.id, first.id);
  assert.equal(store.values.has(quick.quickImportKey('empresa B / usuario 1', 'scan')), true);
});

test('dos aperturas simultáneas de la misma revisión comparten un solo cursor', async () => {
  const store = memory(), id = identifiers();
  const [first, second] = await Promise.all([
    quick.openQuickImportCursor(store, 'misma cuenta', [], id, 'scan'),
    quick.openQuickImportCursor(store, 'misma cuenta', [], id, 'scan'),
  ]);
  assert.deepEqual(first, second);
  assert.deepEqual(JSON.parse(store.values.get(quick.quickImportKey('misma cuenta', 'scan'))!), first);
});

test('un cursor dañado o un fallo de escritura no borra una revisión guardada', async () => {
  const store = memory(), key = quick.quickImportKey('cuenta', 'scan');
  store.values.set(key, '{corrupto');
  await assert.rejects(quick.openQuickImportCursor(store, 'cuenta', [], identifiers(), 'scan'), /importación guardada/);
  assert.equal(store.values.get(key), '{corrupto'); assert.deepEqual(store.writes, []);
  await assert.rejects(quick.openQuickImportCursor({ readDraft: async () => null,
    writeDraft: async () => { throw new Error('Disco lleno'); } }, 'otra', [], identifiers(), 'file'), /Disco lleno/);
});

test('al asignar proveedor prepara solo operaciones del catálogo con versiones y artículos propios', () => {
  const id = identifiers(), cursor = { version: 1 as const, id: id(), supplierId: id() }, rows = incoming('destino anterior');
  const source = { type: 'pdf' as const, name: 'Lista.pdf' }, original = plain(rows);
  const operations = quick.quickImportOperations({ cursor, supplierId: null, supplierName: '  Nuevo proveedor  ', name: ' Lista nueva ',
    currency: 'Bs.', suppliers: [], items: rows, source, id });
  assert.deepEqual(operations.map(value => [value.kind, value.expectedVersion]), [['save-supplier', 0], ['save-catalog', 0], ['update-list', 1]]);
  assert.equal(new Set(operations.map(value => value.id)).size, 3);
  assert.equal(operations[0].kind === 'save-supplier' && operations[0].supplier.name, 'Nuevo proveedor');
  assert.equal(operations[1].kind === 'save-catalog' && operations[1].catalog.supplierId, cursor.supplierId);
  const save = operations[2]; assert.equal(save.kind, 'update-list');
  if (save.kind === 'update-list') {
    assert.equal(save.items[0].catalogId, cursor.id); assert.equal(save.items[0].unit, 'Unidad');
    assert.equal(save.items[0].supplierPrice, 0); assert.equal(save.items[0].salePrice, null);
    assert.deepEqual(save.source, source); assert.deepEqual(save.inactiveItemIds, []);
  }
  assert.deepEqual(rows, original);
  const existing = quick.quickImportOperations({ cursor, supplierId: supplier.id, supplierName: supplier.name, name: 'Otro catálogo',
    currency: 'Bs.', suppliers: [supplier], items: rows, source, id });
  assert.deepEqual(existing.map(value => [value.kind, value.expectedVersion]), [['save-catalog', 0], ['update-list', 1]]);
  assert.equal(existing[0].kind === 'save-catalog' && existing[0].catalog.supplierId, supplier.id);
  assert.equal(supplier.version, 7);
  assert.throws(() => quick.quickImportOperations({ cursor, supplierId: 'desaparecido', supplierName: '', name: 'Lista',
    currency: 'Bs.', suppliers: [], items: rows, source, id }), /proveedor/);
});

function screen(mode: 'file' | 'scan' = 'scan', store = memory(), assistantAccess?: () => Promise<void>, pricing?: CatalogPricingRule) {
  const state: any[] = [], effects = new Map<number, () => void>(); let at = 0, tree: any, closed = 0;
  const saved: any[] = [], attempts: { operations: SupplierCatalogOperation[]; draftKey?: string }[] = [], persisted: unknown[] = [];
  const id = identifiers();
  const auth = { token: 'sesión A', user: { id: 5, businessId: 9, role: 'admin' } };
  let provider: any = { canManage: true, snapshot: { suppliers: [supplier], catalogs: [], items: [] },
    enqueueBatch: async (operations: SupplierCatalogOperation[], draftKey?: string) => {
      attempts.push({ operations: plain(operations), draftKey }); await persistence(); persisted.push(plain(operations));
    } };
  let persistence: () => Promise<void> = async () => {};
  const effect = (work: () => void | (() => void), deps: unknown[]) => {
    const index = at++, old = state[index] as unknown[] | undefined;
    if (!old || deps.some((value, i) => !Object.is(value, old[i]))) {
      effects.get(index)?.(); effects.delete(index); state[index] = deps;
      const cleanup = work(); if (cleanup) effects.set(index, cleanup);
    }
  };
  const jsx = (type: any, props: any, key?: string): any => typeof type === 'function' ? type(props) : { type, props, key };
  const modules: Record<string, unknown> = {
    react: {
      useState(initial: any) { const index = at++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useRef(initial: any) { const index = at++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
      useEffect: effect, useLayoutEffect: effect, useMemo: (factory: () => unknown) => factory(),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'react-native': Object.fromEntries(['ActivityIndicator', 'Pressable', 'Text', 'TextInput', 'View'].map(name => [name, name]).concat([['StyleSheet', { create: (value: unknown) => value }] as any])),
    '../../context/AuthContext': { useAuth: () => auth }, '../../context/BusinessContext': { useBusiness: () => ({ business: { moneda: 'Bs.' } }) },
    '../../theme/ThemeContext': { useTheme: () => ({ colors: {} }) }, '../../components/FormModal': { FormModal: 'FormModal' },
    '../../components/PrimaryButton': { PrimaryButton: 'PrimaryButton' }, '../../lib/backend': { API_URL: 'https://api.example.test' },
    '../ids': { createSupplierCatalogId: id }, '../model': { supplierCatalogScope }, '../store': { openSupplierCatalogStore: async () => store },
    '../SupplierCatalogProvider': { useSupplierCatalog: () => provider }, '../import/SupplierCatalogImport': { SupplierCatalogImport: 'Importer' },
    '../scan/SupplierCatalogAiImport': { SupplierCatalogAiImport: 'AiImporter' }, '../updates/coordinator': { CatalogUpdateCancelledError },
    '../import/quickImport': quick, '../import/assistantTask': assistantTask, './catalogFormModel': { catalogSearchKey },
  };
  const source = readFileSync(new URL('../../apps/mobile/src/supplierCatalog/ui/SupplierCatalogQuickImport.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, Error, require: (key: string) => { assert.ok(key in modules, key); return modules[key]; } });
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props
    ? node.type === 'FormModal' && !node.props.visible ? [] : [node, ...nodes(node.props.children)] : [];
  const find = (type: string) => { const value = nodes(tree).find(node => node.type === type); assert.ok(value, type); return value.props; };
  const text = (node: any): string => Array.isArray(node) ? node.map(text).join(' ') : typeof node === 'string' || typeof node === 'number' ? String(node) : node?.props ? text(node.props.children) : '';
  const render = () => { at = 0; tree = exports.SupplierCatalogQuickImport({ mode, assistant: !!assistantAccess, beforeSave: assistantAccess, pricing, onClose: () => { closed++; }, onSaved: (...args: unknown[]) => saved.push(args) }); };
  const importer = () => find(mode === 'file' ? 'Importer' : 'AiImporter');
  const press = (label: string) => {
    const value = nodes(tree).find(node => node.props.accessibilityLabel === label || node.type === 'PrimaryButton' && node.props.title === label || node.type === 'Pressable' && text(node) === label);
    assert.ok(value, label); value.props.onPress(); render();
  };
  render();
  return { store, auth, attempts, persisted, saved, render, find, importer, press, text: () => text(tree), closed: () => closed,
    async ready() { await settle(); await settle(); render(); },
    async flush() { await settle(); render(); },
    begin(items = incoming(importer().catalog.id), source: quick.QuickImportSource = { type: 'pdf', name: 'Lista junio.pdf' }, draftKey: string | undefined = mode === 'scan' ? 'ocr-reviewed-rows' : undefined) {
      const result = importer().onImport(items, source, draftKey); void result.catch(() => {}); render(); return result as Promise<void>;
    },
    edit(label: string, value: string) { const input = nodes(tree).find(node => node.type === 'TextInput' && node.props.accessibilityLabel === label); assert.ok(input, label); input.props.onChangeText(value); render(); },
    access(canManage: boolean) { provider = { ...provider, canManage }; render(); },
    persistence(fn: () => Promise<void>) { persistence = fn; },
    unmount() { effects.forEach(cleanup => cleanup()); effects.clear(); },
  };
}

for (const mode of ['file', 'scan'] as const) test(`${mode}: abre el archivo antes de asignar proveedor y guarda juntos los datos revisados`, async () => {
  const app = screen(mode); await app.ready();
  assert.equal(app.attempts.length, 0); assert.equal(app.persisted.length, 0);
  assert.equal(app.text().includes('Nombre del proveedor'), false);
  if (mode === 'scan') assert.equal(app.importer().unassigned, true);
  const catalogId = app.importer().catalog.id;
  const reviewed = app.begin(undefined, { type: mode === 'scan' ? 'pdf' : 'xlsx', name: 'Lista junio.xlsx' }, mode === 'scan' ? 'ocr-reviewed-rows' : undefined);
  assert.equal(app.importer().suspended, true); assert.equal(app.find('FormModal').title, 'Guardar catálogo');
  assert.equal(app.attempts.length, 0);
  app.edit('Nombre del proveedor', 'Mi distribuidor'); app.press('Guardar catálogo'); await app.flush(); await reviewed;
  assert.equal(app.persisted.length, 1); assert.equal(app.attempts[0].draftKey, mode === 'scan' ? 'ocr-reviewed-rows' : undefined);
  const operations = app.attempts[0].operations;
  assert.deepEqual(operations.map(value => [value.kind, value.expectedVersion]), [['save-supplier', 0], ['save-catalog', 0], ['update-list', 1]]);
  assert.equal(operations[1].kind === 'save-catalog' && operations[1].catalog.name, 'Lista junio');
  app.importer().onClose(); assert.equal(app.closed(), 0);
  assert.equal(app.saved[0][1], catalogId); assert.equal(app.store.deleted.length, 1); app.unmount();
});

test('volver a la revisión conserva el mismo destino y no registra proveedores', async () => {
  const app = screen(); await app.ready(); const original = app.importer().catalog.id;
  const cancelled = app.begin(); const assertion = assert.rejects(cancelled, /revisar/);
  app.press('Volver a la revisión'); await assertion;
  assert.equal(app.importer().catalog.id, original); assert.equal(app.importer().suspended, false);
  assert.equal(app.persisted.length, 0); assert.equal(app.attempts.length, 0); assert.equal(app.store.deleted.length, 0);
  app.unmount();
});

test('usar proveedor existente conserva sus datos y solo crea catálogo y artículos', async () => {
  const app = screen(); await app.ready(); const reviewed = app.begin();
  app.edit('Nombre del proveedor', 'Andes'); app.press('Usar proveedor Proveedor Andes');
  app.edit('Nombre del catálogo importado', 'Distribución diciembre'); app.press('Guardar catálogo'); await app.flush(); await reviewed;
  const operations = app.attempts[0].operations;
  assert.deepEqual(operations.map(value => [value.kind, value.expectedVersion]), [['save-catalog', 0], ['update-list', 1]]);
  assert.equal(operations[0].kind === 'save-catalog' && operations[0].catalog.supplierId, supplier.id);
  app.importer().onClose(); assert.equal(app.saved[0][0], supplier.id); assert.equal(supplier.version, 7); app.unmount();
});

test('un fallo local mantiene revisión y cursor, y permite reintentar sin doble guardado', async () => {
  const app = screen(); await app.ready(); const cursor = app.importer().catalog.id, reviewed = app.begin();
  app.edit('Nombre del proveedor', 'Nuevo'); app.persistence(async () => { throw new Error('Sin espacio en el teléfono'); });
  app.press('Guardar catálogo'); await app.flush();
  assert.match(app.text(), /Sin espacio/); assert.equal(app.importer().suspended, true);
  assert.equal(app.persisted.length, 0); assert.equal(app.store.deleted.length, 0); assert.equal(app.importer().catalog.id, cursor);
  let finish!: () => void; app.persistence(() => new Promise<void>(resolve => { finish = resolve; }));
  app.press('Guardar catálogo'); app.press('Guardando…'); assert.equal(app.attempts.length, 2);
  finish(); await app.flush(); await reviewed; assert.equal(app.persisted.length, 1); app.unmount();
});

test('revocar permiso bloquea callbacks antiguos sin borrar los artículos revisados', async () => {
  const app = screen(); await app.ready(); const reviewed = app.begin();
  app.edit('Nombre del proveedor', 'Nuevo'); const oldSave = app.find('PrimaryButton').onPress;
  app.access(false); oldSave(); await app.flush();
  assert.equal(app.attempts.length, 0); assert.equal(app.importer().suspended, true); assert.equal(app.store.deleted.length, 0);
  app.access(true); app.press('Guardar catálogo'); await app.flush(); await reviewed; assert.equal(app.persisted.length, 1); app.unmount();
});

test('desmontar rechaza la asignación pendiente y ningún callback antiguo puede guardar', async () => {
  const app = screen(); await app.ready(); const stale = app.importer(), reviewed = app.begin();
  const assertion = assert.rejects(reviewed, /cerró/); app.unmount(); await assertion;
  await assert.rejects(stale.onImport(incoming(stale.catalog.id), { type: 'pdf', name: 'Antiguo.pdf' }), /acceso cambió/);
  assert.equal(app.attempts.length, 0); assert.equal(app.store.deleted.length, 0);
});

test('reabrir la misma importación recupera el destino y no crea catálogos ni proveedores', async () => {
  const store = memory(), first = screen('scan', store); await first.ready();
  const catalogId = first.importer().catalog.id; first.unmount();
  const reopened = screen('scan', store); await reopened.ready();
  assert.equal(reopened.importer().catalog.id, catalogId); assert.equal(store.writes.length, 1);
  assert.equal(reopened.attempts.length, 0); assert.equal(reopened.persisted.length, 0);
  const file = screen('file', store); await file.ready();
  assert.equal(store.values.size, 2, 'Archivo y escaneo guardan punteros independientes.');
  reopened.unmount(); file.unmount();
});

test('un guardado aceptado antes de salir no borra el cursor de una nueva importación', async () => {
  const app = screen(); await app.ready(); const pointerKey = app.store.writes[0];
  const reviewed = app.begin(); app.edit('Nombre del proveedor', 'Nuevo');
  let finish!: () => void; app.persistence(() => new Promise<void>(resolve => { finish = resolve; }));
  app.press('Guardar catálogo'); assert.equal(app.attempts.length, 1);
  const cancelled = assert.rejects(reviewed, /cerró/); app.unmount(); await cancelled;
  const newer = JSON.stringify({ version: 1, id: '00000000-0000-4000-8000-000000000555', supplierId: supplier.id });
  app.store.values.set(pointerKey, newer); finish(); await settle(); await settle();
  assert.equal(app.persisted.length, 1, 'El cambio previamente aceptado conserva sus artículos.');
  assert.equal(app.store.values.get(pointerKey), newer); assert.equal(app.store.deleted.length, 0);
  assert.equal(app.saved.length, 0); assert.equal(app.closed(), 0);
});

test('un lector antiguo no solicita asignación después de revocar acceso', async () => {
  const app = screen(); await app.ready(); const importer = app.importer(); app.access(false);
  await assert.rejects(importer.onImport(incoming(importer.catalog.id), { type: 'pdf', name: 'Lista.pdf' }), /acceso cambió/);
  app.render(); assert.equal(app.text().includes('Guardar catálogo'), false);
  assert.equal(app.attempts.length, 0); assert.equal(app.store.deleted.length, 0); app.unmount();
});

for (const mode of ['scan', 'file'] as const) test(`beta ${mode}: vuelve a verificar el acceso al guardar con proveedor`, async () => {
  let allowed = false, checks = 0;
  const store = memory();
  const app = screen(mode, store, async () => {
    checks++;
    if (!allowed) throw new Error('Beta desactivada');
  });
  await app.ready();
  const cursor = app.importer().catalog.id;
  assert.ok(store.writes[0].endsWith(mode === 'scan' ? '|assistant-pdf' : '|assistant-file'));
  if (mode === 'scan') assert.equal(app.importer().assistant, true);
  assert.equal(app.text().includes('Nombre del proveedor'), false);
  const review = app.begin(undefined, { type: mode === 'scan' ? 'pdf' : 'xlsx', name: 'Precios proveedor' });
  app.edit('Nombre del proveedor', 'Andes');
  app.press('Usar proveedor Proveedor Andes');
  app.press('Guardar catálogo');
  await app.flush();
  assert.match(app.text(), /Beta desactivada/);
  assert.equal(app.attempts.length, 0);
  assert.deepEqual(store.deleted, []);
  allowed = true;
  app.press('Guardar catálogo');
  await app.flush();
  await review;
  app.importer().onClose();
  assert.equal(checks, 2);
  assert.deepEqual(app.attempts[0].operations.map(operation => operation.kind), ['save-catalog', 'update-list']);
  assert.equal(app.saved[0][1], cursor);
  app.unmount();
});

test('la instrucción calcula recargo o margen explícitos y rechaza instrucciones ambiguas', () => {
  const markup = assistantTask.readCatalogInstruction(assistantTask.catalogInstructionExample);
  assert.deepEqual(markup, { mode: 'markup', percent: 25, rounding: 'cent' });
  const margin = assistantTask.readCatalogInstruction('Importa este Excel y aplica un margen de 20,5% y exporta un PDF');
  assert.deepEqual(margin, { mode: 'margin', percent: 20.5, rounding: 'cent' });
  assert.throws(() => assistantTask.readCatalogInstruction('Importa esta lista, aplica un margen del 25 % sobre el costo y genera el PDF'));
  assert.throws(() => assistantTask.readCatalogInstruction('Importa esta lista, aplica un recargo del -25 % y genera el PDF'));
  assert.throws(() => assistantTask.readCatalogInstruction('Importa esta lista, aplica un recargo del 25 % y genera el PDF. Borra el catálogo anterior'));
});

test('el flujo guarda precios con el catálogo en un solo lote y conserva los precios sin costo', async () => {
  const store = memory(), pricing = assistantTask.readCatalogInstruction(assistantTask.catalogInstructionExample);
  const app = screen('scan', store, async () => {}, pricing);
  await app.ready();
  assert.equal(app.importer().autoReadPdf, true);
  const id = identifiers(), base = incoming(app.importer().catalog.id)[0];
  const reviewed = app.begin([
    { ...base, id: id(), sku: 'A', supplierPrice: 80, salePrice: 95 },
    { ...base, id: id(), sku: 'B', supplierPrice: null, salePrice: 65 },
    { ...base, id: id(), sku: 'C', supplierPrice: null, salePrice: null },
    { ...base, id: id(), sku: 'D', supplierPrice: 0, salePrice: null },
  ]);
  app.edit('Nombre del proveedor', 'Proveedor de prueba');
  assert.match(app.text(), /2\s+precios calculados/);
  app.press('Guardar y generar PDF'); await app.flush(); await reviewed;
  assert.equal(app.persisted.length, 1);
  const operation = app.attempts[0].operations.at(-1);
  assert.ok(operation?.kind === 'update-list');
  assert.deepEqual(operation.items.map(item => item.salePrice), [100, 65, null, 0]);
  assert.deepEqual(operation.items[0].pricingRule, pricing);
  assert.equal(operation.items[1].pricingRule, undefined);
  app.importer().onClose();
  assert.equal(app.saved.length, 1);
  app.unmount();
});
