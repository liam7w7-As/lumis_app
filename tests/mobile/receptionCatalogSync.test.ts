import assert from 'node:assert/strict';
import test from 'node:test';
import { createCatalogSync, emptyCatalog, type CatalogStore, type StoredCatalog } from '../../apps/recepcion/src/lib/catalogSync';
import { calculatePpp, type CatalogAddLotOperation, type CatalogOperation, type CatalogSaveProductOperation, type CatalogSetArtOperation, type CatalogSnapshot } from '../../apps/recepcion/src/lib/catalogTypes';

const scope = JSON.stringify(['https://lumis.example', 10, 1, 'admin']);
const category = { id: 'category-1', name: 'Iluminación' };
const supplier = { id: 'supplier-1', name: 'Proveedor', phone: '', nit: '', address: '', contact: '' };
const product = {
  id: 'product-1', name: 'Plafón', subtitle: '', description: '', categoryId: category.id,
  finishes: [], sizes: [], tones: [], salePrice: 65,
};
const firstLot = {
  id: 'lot-1', productId: product.id, supplierId: supplier.id, receivedOn: '2026-12-01', quantity: 10, unitCost: 30,
};
const nextLot = { ...firstLot, id: 'lot-2', receivedOn: '2026-12-03', quantity: 5, unitCost: 36 };
const createOperation: CatalogSaveProductOperation = {
  id: 'operation-create', kind: 'save-product', product, photo: 'encoded-jpeg', category, supplier, firstLot,
};
const lotOperation: CatalogAddLotOperation = { id: 'operation-lot', kind: 'add-lot', lot: nextLot };
const createdCatalog: CatalogSnapshot = {
  categories: [category], suppliers: [supplier],
  products: [{ ...product, photoVersion: createOperation.id, artDone: false }], lots: [firstLot],
};

test('PPP pondera cantidades fraccionarias, acepta costo cero y redondea al centavo', () => {
  assert.equal(calculatePpp([]), null);
  assert.equal(calculatePpp([{ ...firstLot, quantity: 0.125, unitCost: 10.01 },
    { ...nextLot, quantity: 0.125, unitCost: 10.02 }]), 10.02);
  assert.equal(calculatePpp([{ ...firstLot, quantity: 1.5, unitCost: 0 },
    { ...nextLot, quantity: 0.5, unitCost: 12 }]), 3);
});

function fixture() {
  const saved = new Map<string, StoredCatalog>();
  const photos = new Map<string, string>();
  const photoKey = (key: string, productId: string, version: string) => JSON.stringify([key, productId, version]);
  const read = (key: string): StoredCatalog => saved.get(key) ?? { remote: emptyCatalog(), operations: [], lastSyncAt: null };
  const store: CatalogStore = {
    async load(key) { return read(key); },
    async enqueue(key, operation) {
      const state = read(key);
      saved.set(key, { ...state, operations: [...state.operations, operation] });
    },
    async commit(key, remote, lastSyncAt, acknowledged) {
      const operations = read(key).operations.filter(operation => !acknowledged.some(item => item.id === operation.id));
      saved.set(key, { remote, operations, lastSyncAt });
      for (const operation of acknowledged) {
        if (operation.kind === 'save-product' && operation.photo) {
          photos.set(photoKey(key, operation.product.id, operation.id), operation.photo);
        }
      }
    },
    async getPhoto(key, productId, version) { return photos.get(photoKey(key, productId, version)) ?? null; },
    async putPhoto(key, productId, version, base64) { photos.set(photoKey(key, productId, version), base64); },
  };
  return { read, store };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test('corregir proveedores y reasignar lotes offline se restaura y sincroniza sin alterar el PPP', async () => {
  const {store,read}=fixture();
  await store.commit(scope,createdCatalog,1,[]);
  let remote=structuredClone(createdCatalog);
  const sent:string[]=[];
  const changed={...supplier,name:'Proveedor corregido',phone:'70000009'}, nextSupplier={...supplier,id:'supplier-2',name:'Otro proveedor'};
  const options={scope,store,fetchCatalog:async()=>remote,fetchPhoto:async()=>({base64:'',version:''}),apply:async(operation:CatalogOperation)=>{
    sent.push(operation.id);
    if(operation.kind==='edit-supplier') remote={...remote,suppliers:remote.suppliers.map(s=>s.id===supplier.id?changed:s)};
    if(operation.kind==='change-lot-supplier') remote={...remote,suppliers:[...remote.suppliers,nextSupplier],lots:remote.lots.map(l=>l.id===firstLot.id?{...l,supplierId:nextSupplier.id}:l)};
  }};
  const offline=createCatalogSync(options);await offline.initialize();
  await offline.enqueue({id:'edit-provider',kind:'edit-supplier',expected:supplier,supplier:changed});
  await offline.enqueue({id:'reassign-lot',kind:'change-lot-supplier',lotId:firstLot.id,previousSupplierId:supplier.id,supplierId:nextSupplier.id,supplier:nextSupplier});
  assert.equal(offline.snapshot().catalog.suppliers[0].phone,'70000009');
  assert.equal(offline.snapshot().catalog.lots[0].supplierId,nextSupplier.id);
  assert.equal(calculatePpp(offline.snapshot().catalog.lots),30);offline.stop();
  const restored=createCatalogSync(options);await restored.initialize();assert.equal(restored.snapshot().pendingCount,2);
  restored.setOnline(true);await restored.refresh();
  assert.deepEqual(sent,['edit-provider','reassign-lot']);assert.equal(read(scope).operations.length,0);
  assert.deepEqual(restored.snapshot().catalog.lots[0],{...firstLot,supplierId:nextSupplier.id});
});

test('restaura productos, fotos y lotes guardados sin conexión y los envía en orden al reconectar', async () => {
  const { read, store } = fixture();
  const sent: string[] = [];
  let remote = emptyCatalog();
  const options = {
    scope, store,
    fetchCatalog: async () => remote,
    fetchPhoto: async () => { throw new Error('No debe descargar la foto tomada en este equipo'); },
    apply: async (operation: CatalogOperation) => {
      sent.push(operation.id);
      remote = operation.kind === 'save-product' ? createdCatalog : { ...createdCatalog, lots: [firstLot, nextLot] };
    },
  };

  const offline = createCatalogSync(options);
  await offline.enqueue(createOperation);
  await offline.enqueue(lotOperation);
  assert.equal(offline.snapshot().pendingCount, 2);
  assert.equal(calculatePpp(offline.snapshot().catalog.lots), 32);
  assert.equal(offline.snapshot().catalog.products[0].createdOn, firstLot.receivedOn);
  assert.equal(await offline.loadPhoto(product.id, createOperation.id), createOperation.photo);
  assert.deepEqual(sent, []);
  offline.stop();

  const designer = createCatalogSync({ ...options, scope: JSON.stringify(['https://lumis.example', 10, 1, 'designer']) });
  await designer.initialize();
  assert.equal(designer.snapshot().pendingCount, 0);
  assert.deepEqual(designer.snapshot().catalog, emptyCatalog());

  const restored = createCatalogSync(options);
  await restored.initialize();
  assert.equal(calculatePpp(restored.snapshot().catalog.lots), 32);
  restored.setOnline(true);
  await restored.refresh();
  assert.deepEqual(sent, [createOperation.id, lotOperation.id]);
  assert.deepEqual(read(scope).operations, []);
  assert.equal(restored.snapshot().catalog.lots.length, 2);
  assert.equal(await restored.loadPhoto(product.id, createOperation.id), createOperation.photo);
});

test('conserva la marca de arte del diseñador sin conexión y la sincroniza al reabrir', async () => {
  const { read, store } = fixture();
  const designerScope = JSON.stringify(['https://lumis.example', 10, 2, 'designer']);
  const { salePrice: _salePrice, ...technicalProduct } = product;
  const publicProduct = { ...technicalProduct, artDone: false, photoVersion: 'photo-version' };
  let remote: CatalogSnapshot = { ...emptyCatalog(), categories: [category], products: [publicProduct] };
  await store.commit(designerScope, remote, 1, []);
  const marked: CatalogSetArtOperation = { id: 'operation-art', kind: 'set-art', productId: product.id, done: true };
  const sent: CatalogOperation[] = [];

  const options = {
    scope: designerScope, store,
    fetchCatalog: async () => remote,
    fetchPhoto: async () => { throw new Error('Cambiar el arte no vuelve a descargar la foto'); },
    apply: async (operation: CatalogOperation) => {
      sent.push(operation);
      remote = { ...remote, products: [{ ...publicProduct, artDone: true }] };
    },
  };
  const offline = createCatalogSync(options);
  await offline.enqueue(marked);
  assert.equal(offline.snapshot().catalog.products[0].artDone, true);
  assert.deepEqual(read(designerScope).operations, [marked]);
  assert.equal(read(scope).operations.length, 0);
  assert.equal(sent.length, 0);
  offline.stop();

  const restored = createCatalogSync(options);
  await restored.initialize();
  assert.equal(restored.snapshot().catalog.products[0].artDone, true);
  restored.setOnline(true);
  await restored.refresh();
  assert.deepEqual(sent, [marked]);
  assert.equal(restored.snapshot().pendingCount, 0);
  assert.deepEqual(restored.snapshot().catalog.products, [{ ...publicProduct, artDone: true }]);
  assert.equal(read(designerScope).remote.products[0].artDone, true);
});

test('reintenta si la escritura se acepta pero falla la descarga, sin duplicar el lote', async () => {
  const { read, store } = fixture();
  const applied = new Set<string>();
  let attempts = 0;
  const engine = createCatalogSync({
    scope, store,
    async apply(operation) {
      applied.add(operation.id);
      attempts++;
    },
    async fetchCatalog() {
      if (attempts === 1) throw new Error('Se interrumpió la conexión');
      return createdCatalog;
    },
    async fetchPhoto() { throw new Error('No se usa en esta prueba'); },
  });

  await engine.enqueue(createOperation);
  engine.setOnline(true);
  await engine.refresh();
  assert.equal(engine.snapshot().pendingCount, 1);
  assert.notEqual(engine.snapshot().error, null);
  assert.equal(read(scope).operations.length, 1);
  engine.setOnline(false);
  engine.setOnline(true);
  await engine.refresh();
  assert.equal(attempts, 2);
  assert.equal(applied.size, 1);
  assert.equal(engine.snapshot().pendingCount, 0);
  assert.deepEqual(engine.snapshot().catalog.lots, [firstLot]);
});

test('conserva un lote añadido mientras está en camino la respuesta de una sincronización', async () => {
  const { store } = fixture();
  const firstRead = deferred<CatalogSnapshot>();
  const reading = deferred<void>();
  const sent: string[] = [];
  const engine = createCatalogSync({
    scope, store,
    async apply(operation) { sent.push(operation.id); },
    async fetchCatalog() {
      if (sent.length === 1) {
        reading.resolve();
        return firstRead.promise;
      }
      return { ...createdCatalog, lots: [firstLot, nextLot] };
    },
    async fetchPhoto() { throw new Error('No se usa en esta prueba'); },
  });

  await engine.enqueue(createOperation);
  engine.setOnline(true);
  const sync = engine.refresh();
  await reading.promise;
  await engine.enqueue(lotOperation);
  assert.deepEqual(engine.snapshot().catalog.lots, [firstLot, nextLot]);
  firstRead.resolve(createdCatalog);
  await sync;
  assert.deepEqual(sent, [createOperation.id, lotOperation.id]);
  assert.equal(engine.snapshot().pendingCount, 0);
  assert.deepEqual(engine.snapshot().catalog.lots, [firstLot, nextLot]);
});

test('un permiso rechazado oculta el catálogo y conserva la cola para esa cuenta', async () => {
  const { read, store } = fixture();
  let rejected = 0;
  const engine = createCatalogSync({
    scope, store,
    async apply() { throw Object.assign(new Error('No tienes acceso'), { status: 403 }); },
    async fetchCatalog() { throw new Error('No debe consultar sin acceso'); },
    async fetchPhoto() { throw new Error('No debe consultar sin acceso'); },
    accessChanged: () => { rejected++; },
  });

  await engine.enqueue(createOperation);
  engine.setOnline(true);
  await engine.refresh();
  assert.equal(rejected, 1);
  assert.deepEqual(engine.snapshot().catalog, emptyCatalog());
  assert.deepEqual(read(scope).operations, [createOperation]);
  assert.equal(await engine.loadPhoto(product.id, createOperation.id), null);
});

test('consulta bloquea nuevos lotes offline y conserva los anteriores hasta renovar', async () => {
  const { read, store } = fixture();
  const engine = createCatalogSync({ scope, store, apply: async () => {}, fetchCatalog: async () => emptyCatalog(),
    fetchPhoto: async () => { throw new Error('No debe descargar fotos.'); } });
  await engine.enqueue(createOperation);
  engine.setWritable(false);
  await assert.rejects(engine.enqueue(lotOperation), /consulta/);
  assert.equal(engine.snapshot().pendingCount, 1);
  assert.deepEqual(read(scope).operations, [createOperation]);
  assert.equal(engine.snapshot().catalog.lots.length, 1);
  engine.setWritable(true); await engine.enqueue(lotOperation);
  assert.equal(engine.snapshot().pendingCount, 2);
  assert.equal(calculatePpp(engine.snapshot().catalog.lots), 32);
  engine.stop();
});

test('una escritura que espera inicialización no se guarda tras revocar writable', async () => {
  const { read, store } = fixture();
  const loading = deferred<Awaited<ReturnType<CatalogStore['load']>>>();
  const engine = createCatalogSync({ scope, store: { ...store, load: () => loading.promise },
    apply: async () => {}, fetchCatalog: async () => emptyCatalog(), fetchPhoto: async () => ({ base64: '', version: '' }) });
  const pending = engine.enqueue(createOperation);
  engine.setWritable(false);
  loading.resolve({ remote: emptyCatalog(), operations: [], lastSyncAt: null });
  await assert.rejects(pending, /consulta/);
  assert.equal(engine.snapshot().pendingCount, 0);
  assert.equal(read(scope).operations.length, 0);
  engine.stop();
});
