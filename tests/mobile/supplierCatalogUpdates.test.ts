import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogUpdateFingerprint, compareCatalogUpdate, defaultUpdatePreferences, type UpdateInput, type UpdateItem } from '../../apps/mobile/src/supplierCatalog/updates/model';
import { createCatalogImportCoordinator, isCatalogUpdateCancelled, type CatalogUpdateRequest } from '../../apps/mobile/src/supplierCatalog/updates/coordinator';
import { validateImportRows } from '../../apps/mobile/src/supplierCatalog/import/model';

const old: UpdateItem = { id: 'old', catalogId: 'catalog', sku: 'Á-001', name: 'Café', description: 'Bolsa sellada', unit: 'kg', brand: 'Andes', origin: 'Bolivia', supplierPrice: 10, salePrice: 18, active: true,
  pricingRule: { mode: 'markup', percent: 50, rounding: 'cent' } };
const incoming = (value: Partial<UpdateInput> = {}): UpdateInput => ({ id: 'incoming', catalogId: 'catalog', sku: 'a\u0301-001', name: 'Café', description: '', unit: '', brand: '', origin: '', supplierPrice: null, salePrice: 999, ...value });
const catalog = { id: 'catalog', supplierId: 'supplier', name: 'Lista', currency: 'Bs.', source: 'manual' as const, sourceName: '', version: 3, updatedAt: '' };

test('un SKU exacto NFC y sin distinguir mayúsculas conserva ID, campos vacíos, precio de venta y regla', () => {
  const plan = compareCatalogUpdate('catalog', [incoming()], [old]);
  assert.equal(plan.rows[0].kind, 'same'); assert.equal(plan.items[0].id, 'old'); assert.equal(plan.items[0].unit, 'kg');
  assert.equal(plan.items[0].brand, 'Andes'); assert.equal(plan.items[0].origin, 'Bolivia'); assert.equal(plan.items[0].supplierPrice, 10);
  assert.equal(plan.items[0].salePrice, 18); assert.deepEqual(plan.items[0].pricingRule, old.pricingRule); assert.equal(plan.missing.length, 0);
});

test('cero actualiza costo y null conserva el previo; recalcular con la regla es una decisión explícita', () => {
  let plan = compareCatalogUpdate('catalog', [incoming({ supplierPrice: 0 })], [old]);
  assert.equal(plan.items[0].supplierPrice, 0); assert.equal(plan.items[0].salePrice, 18); assert.equal(plan.rows[0].kind, 'changed');
  plan = compareCatalogUpdate('catalog', [incoming({ supplierPrice: 20 })], [old], {}, { ...defaultUpdatePreferences, recalculate: true });
  assert.equal(plan.items[0].salePrice, 30); assert.deepEqual(plan.items[0].pricingRule, old.pricingRule);
  plan = compareCatalogUpdate('catalog', [incoming()], [{ ...old, supplierPrice: null }], {}, { ...defaultUpdatePreferences, recalculate: true });
  assert.equal(plan.items[0].salePrice, 18); assert.match(plan.rows[0].warnings[0], /falta el costo/);
});

test('un código distinto crea otro producto aun con nombre igual; sin código exige vínculo o Nuevo explícito', () => {
  let plan = compareCatalogUpdate('catalog', [incoming({ sku: 'different' })], [old]);
  assert.equal(plan.rows[0].kind, 'new'); assert.equal(plan.items[0].id, 'incoming');
  plan = compareCatalogUpdate('catalog', [incoming({ sku: '' })], [old]); assert.equal(plan.counts.unresolved, 1); assert.equal(plan.items.length, 0);
  plan = compareCatalogUpdate('catalog', [incoming({ sku: '' })], [old], { incoming: 'new' });
  assert.equal(plan.rows[0].kind, 'new'); assert.equal(plan.items[0].unit, 'Unidad'); assert.equal(plan.missing[0].id, 'old');
  plan = compareCatalogUpdate('catalog', [incoming({ sku: '', name: 'Etiqueta distinta' })], [old], { incoming: 'old' });
  assert.equal(plan.items[0].id, 'old'); assert.equal(plan.items[0].sku, old.sku); assert.equal(plan.items[0].name, 'Etiqueta distinta');
});

test('no se vincula el mismo existente a dos filas ni se aceptan códigos entrantes duplicados', () => {
  let plan = compareCatalogUpdate('catalog', [incoming({ sku: '', id: 'i1' }), incoming({ sku: '', id: 'i2' })], [old], { i1: 'old', i2: 'old' });
  assert.match(plan.issues[0].message, /Dos filas/);
  plan = compareCatalogUpdate('catalog', [incoming({ id: 'i1' }), incoming({ id: 'i2', sku: 'Á-001' })], [old]);
  assert.ok(plan.issues.some(value => /repetido/.test(value.message)));
  plan = compareCatalogUpdate('catalog', [incoming({ sku: '' })], [old], { incoming: 'foreign-id' });
  assert.equal(plan.counts.unresolved, 1); assert.ok(plan.issues.length);
});

test('ausentes se conservan salvo elección explícita y nunca se borran ni se cruzan con los artículos actualizados', () => {
  const other = { ...old, id: 'absent', sku: 'different', name: 'Otro' };
  let plan = compareCatalogUpdate('catalog', [incoming()], [old, other]); assert.deepEqual(plan.inactiveItemIds, []); assert.equal(plan.missing[0].id, 'absent');
  plan = compareCatalogUpdate('catalog', [incoming()], [old, other], {}, { ...defaultUpdatePreferences, markMissingInactive: true });
  assert.deepEqual(plan.inactiveItemIds, ['absent']); assert.equal(plan.items.some(value => plan.inactiveItemIds.includes(value.id)), false);
  plan = compareCatalogUpdate('catalog', [incoming()], [old, { ...other, active: false }], {}, { ...defaultUpdatePreferences, markMissingInactive: true });
  assert.deepEqual(plan.inactiveItemIds, []);
});

test('un artículo que reaparece se reactiva y borrar valores anteriores requiere desactivar conservar vacíos', () => {
  const plan = compareCatalogUpdate('catalog', [incoming()], [{ ...old, active: false }], {}, { ...defaultUpdatePreferences, preserveEmpty: false });
  assert.equal(plan.items[0].active, true); assert.equal(plan.items[0].unit, 'Unidad'); assert.equal(plan.items[0].brand, '');
  assert.equal(plan.items[0].supplierPrice, null); assert.equal(plan.items[0].salePrice, 18); assert.equal(plan.rows[0].kind, 'changed');
});

test('la huella ignora el orden de filas y propiedades pero detecta cambios de costo, estado o versión', () => {
  assert.equal(catalogUpdateFingerprint(catalog, [old]), catalogUpdateFingerprint(catalog, [{ ...old }]));
  for (const value of [{ ...old, supplierPrice: 0 }, { ...old, active: false }, { ...old, pricingRule: null }])
    assert.notEqual(catalogUpdateFingerprint(catalog, [old]), catalogUpdateFingerprint(catalog, [value]));
  assert.notEqual(catalogUpdateFingerprint(catalog, [old]), catalogUpdateFingerprint({ ...catalog, version: 4 }, [old]));
});

test('la unidad ausente se conserva como vacía únicamente al pedirlo; duplicados entre filas siguen bloqueados', () => {
  const row = { id: 'row', rowNumber: 1, included: true, values: { name: 'Producto', sku: 'sku', description: '', unit: '', brand: '', origin: '', supplierPrice: '', salePrice: '' } };
  assert.equal(validateImportRows([row], 'catalog').items[0].unit, 'Unidad');
  assert.equal(validateImportRows([row], 'catalog', 'auto', [], { preserveEmptyUnit: true }).items[0].unit, '');
  assert.equal(validateImportRows([row, { ...row, id: 'other' }], 'catalog', 'auto', [], { preserveEmptyUnit: true }).issues.length, 1);
});

test('el coordinador mantiene al importador pendiente hasta confirmar y usa una copia estable de la comparación', async () => {
  const views: (CatalogUpdateRequest | null)[] = [], controller = createCatalogImportCoordinator(value => views.push(value)); controller.authorize('owner', true);
  const data = { id: 'request', identity: 'owner', catalog: { ...catalog }, items: [old], incoming: [incoming()], source: { type: 'csv' as const, name: 'proveedor.csv' }, draftKey: 'sql-draft' };
  let done = false; const importing = controller.begin(data).then(() => { done = true; }); data.incoming[0].name = 'Cambio posterior';
  await Promise.resolve(); assert.equal(done, false); assert.equal(views[0]?.incoming[0].name, 'Café');
  assert.equal(controller.complete('other'), false); assert.equal(controller.complete('request'), true); await importing; assert.equal(done, true);
  assert.equal(controller.complete('request'), false); assert.equal(views.at(-1), null);
});

test('cancelar, cambiar permiso o cerrar sesión rechaza sin confirmar y bloquea callbacks de la cuenta anterior', async () => {
  const controller = createCatalogImportCoordinator(() => {}), data = { id: 'request', identity: 'owner', catalog, items: [old], incoming: [incoming()], source: { type: 'pdf' as const, name: 'lista.pdf' } };
  for (const action of [() => controller.cancel(), () => controller.authorize('owner', false), () => controller.authorize('other', true), () => controller.stop()]) {
    controller.authorize('owner', true); const importing = controller.begin(data), rejected = assert.rejects(importing, isCatalogUpdateCancelled); action(); await rejected;
    assert.equal(controller.complete('request'), false);
  }
  await assert.rejects(controller.begin(data), isCatalogUpdateCancelled);
});
