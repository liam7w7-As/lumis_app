import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareAssistantInventoryTask } from '../../apps/mobile/src/lib/assistantInventory';
import type { AssistantRead } from '../../apps/mobile/src/lib/assistantBusiness';
import type { AssistantInventoryProduct, AssistantInventorySource } from '../../apps/api/src/contracts/assistantInventory';

const uuid = '8ec91df1-d547-4f87-a36c-ac79f49f6579';
const sources: AssistantInventorySource[] = ['articles', 'reception', 'supplier_catalog'];
const product = (source: AssistantInventorySource): AssistantInventoryProduct => ({
  source, id: source === 'articles' ? '12' : uuid, name: 'Café arábica', description: 'Datos originales', unit: 'Bolsa', code: 'CA-1',
  brand: 'Marca original', origin: 'Bolivia', salePrice: 180, ...(source === 'supplier_catalog' ? { supplierPrice: 100 } : {}),
  containerId: source === 'supplier_catalog' ? 'lista-1' : null, containerName: source === 'supplier_catalog' ? 'Lista café · Proveedor' : null,
  currency: source === 'supplier_catalog' ? 'USD' : 'Bs.', photoVersion: source === 'reception' ? uuid : null,
  photoCount: source === 'reception' ? 3 : 0, version: 'a'.repeat(64),
});
const calls: string[] = [];
const read: AssistantRead = async <T>(path: string) => {
  calls.push(path);
  const url = new URL(path, 'https://in-memory.test');
  if (path.includes('/photo')) return { data: { base64: url.searchParams.has('index') ? 'foto-elegida' : 'portada-anterior' } as T };
  const source = url.searchParams.get('source');
  const products = source === 'all' ? sources.map(product) : [product(source as AssistantInventorySource)];
  return { data: { products, groups: products.map(row => ({ source: row.source, total: 1, available: true })), page: 1, pageSize: 25, more: false } as T };
};
const options = { read, admin: true, money: (value: number) => 'Bs. ' + value, page: 1 };

test('una lista ambigua pregunta el origen y una lista explícita conserva módulo y proveedor', async () => {
  const ambiguous = await prepareAssistantInventoryTask({ kind: 'find_inventory' }, options);
  assert.match(ambiguous.message, /Artículos, Recepción, Mi catálogo/);
  assert.deepEqual(ambiguous.inventoryProducts, []);
  assert.equal(ambiguous.write, undefined);
  const reception = await prepareAssistantInventoryTask({ kind: 'find_inventory', inventory: { source: 'reception', query: 'café' } }, options);
  assert.equal(reception.inventoryProducts?.[0].source, 'reception');
  assert.equal(reception.inventoryProducts?.[0].id, uuid);
  const all = await prepareAssistantInventoryTask({ kind: 'find_inventory', inventory: { source: 'all' } }, options);
  assert.equal(all.inventoryProducts?.length, 3);
  const unique = await prepareAssistantInventoryTask({ kind: 'find_inventory' }, { ...options, read: async <T>() => ({ data: {
    products: [product('reception')], groups: [{ source: 'reception', total: 1, available: true }], page: 1, pageSize: 25, more: false,
  } as T }) });
  assert.equal(unique.inventoryProducts?.[0].source, 'reception');
  assert.doesNotMatch(unique.message, /¿/);
});

test('los cambios en tres módulos conservan namespace, versiones, moneda y campos no pedidos', async () => {
  const result = await prepareAssistantInventoryTask({ kind: 'edit_inventory', inventory: { edits: sources.map(source => ({
    source, id: product(source).id, patch: { salePrice: 220, name: null, description: null },
  })) } }, options);
  assert.equal(result.write?.kind, 'edit_inventory');
  if (result.write?.kind !== 'edit_inventory') throw Error('Falta revisión.');
  assert.deepEqual(result.write.changes.map(change => change.source), sources);
  assert.ok(result.write.changes.every(change => change.version === 'a'.repeat(64)));
  assert.ok(result.write.changes.every(change => JSON.stringify(change.patch) === '{"salePrice":220}'));
  assert.match(result.lines?.join(' ') ?? '', /USD 180.*USD 220/);
  assert.equal((await prepareAssistantInventoryTask({ kind: 'edit_inventory', inventory: { edits: [
    { source: 'articles', id: '12', patch: { salePrice: 220 } },
  ] } }, { ...options, admin: false })).write, undefined);
});

test('el precio de proveedor solo cambia Mi catálogo y cero es un precio válido', async () => {
  const change = await prepareAssistantInventoryTask({ kind: 'edit_inventory', inventory: { edits: [{ source: 'supplier_catalog', id: uuid, patch: { supplierPrice: 0 } }] } }, options);
  assert.equal(change.write?.kind, 'edit_inventory');
  if (change.write?.kind === 'edit_inventory') assert.deepEqual(change.write.changes[0].patch, { supplierPrice: 0 });
  assert.equal((await prepareAssistantInventoryTask({ kind: 'edit_inventory', inventory: { edits: [{ source: 'reception', id: uuid, patch: { supplierPrice: 0 } }] } }, options)).write, undefined);
});

test('elegir una foto guardada prepara la portada sin adjuntar otra imagen ni escribir', async () => {
  calls.length = 0;
  const result = await prepareAssistantInventoryTask({ kind: 'edit_inventory', inventory: { edits: [{ source: 'reception', id: uuid, patch: { coverIndex: 2 } }] } }, options);
  assert.equal(result.write?.kind, 'edit_inventory');
  assert.equal(result.coverPreview?.before, 'data:image/jpeg;base64,portada-anterior');
  assert.equal(result.coverPreview?.after, 'data:image/jpeg;base64,foto-elegida');
  assert.match(result.lines?.join(' ') ?? '', /foto 3/);
  assert.ok(calls.some(path => path.endsWith('/photo?index=2')));
  if (result.write?.kind === 'edit_inventory') assert.equal(result.write.changes[0].photoBase64, undefined);
});

test('una portada nueva requiere foto y solo usa el adjunto al revisar Recepción', async () => {
  const task = { kind: 'edit_inventory' as const, inventory: { edits: [{ source: 'reception' as const, id: uuid, patch: { useAttachedCover: true } }] } };
  assert.match((await prepareAssistantInventoryTask(task, options)).message, /Adjunta/);
  assert.equal((await prepareAssistantInventoryTask(task, options)).write, undefined);
  const reviewed = await prepareAssistantInventoryTask(task, { ...options, photoBase64: 'foto-nueva' });
  assert.equal(reviewed.coverPreview?.after, 'data:image/jpeg;base64,foto-nueva');
  if (reviewed.write?.kind !== 'edit_inventory') throw Error('Falta revisión.');
  assert.equal(reviewed.write.changes[0].photoBase64, 'foto-nueva');
  const invalid = await prepareAssistantInventoryTask({ kind: 'edit_inventory', inventory: { edits: [{ source: 'articles', id: '12', patch: { useAttachedCover: true } }] } }, { ...options, photoBase64: 'foto-nueva' });
  assert.equal(invalid.write, undefined);
});

test('Recepción permite código, marca y procedencia, y su primera portada no intenta leer una foto inexistente', async () => {
  const current={...product('reception'),photoCount:0};
  const paths:string[]=[];
  const noPhotoRead:AssistantRead=async<T>(path:string)=>{
    paths.push(path);
    if(path.includes('/photo'))throw Error('No debe cargar una foto inexistente.');
    return {data:{products:[current],groups:[{source:'reception',total:1,available:true}],page:1,pageSize:10,more:false}as T};
  };
  const reviewed=await prepareAssistantInventoryTask({kind:'edit_inventory',inventory:{edits:[{
    source:'reception',id:uuid,patch:{code:'NUEVO',brand:'Marca nueva',origin:'Perú',useAttachedCover:true},
  }]}},{...options,read:noPhotoRead,photoBase64:'foto-nueva'});
  assert.equal(reviewed.write?.kind,'edit_inventory');
  if(reviewed.write?.kind!=='edit_inventory')throw Error('Falta revisión.');
  assert.equal(reviewed.write.changes[0].patch.code,'NUEVO');
  assert.equal(reviewed.write.changes[0].patch.brand,'Marca nueva');
  assert.equal(reviewed.write.changes[0].patch.origin,'Perú');
  assert.equal(reviewed.coverPreview?.before,'');
  assert.equal(reviewed.coverPreview?.after,'data:image/jpeg;base64,foto-nueva');
  assert.match(reviewed.lines?.join(' ')??'',/primera foto/);
  assert.equal(paths.length,1);
});
