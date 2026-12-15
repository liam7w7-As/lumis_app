import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareAssistantBusinessTask, type AssistantRead } from '../../apps/mobile/src/lib/assistantBusiness';
import type { AssistantTask } from '../../apps/api/src/contracts/assistantChat';

const product = { id: 11, name: 'Foco 12 W', price: 12, unit: 'Unidad', marca: 'Original', procedencia: 'China' };
const client = { id: 2, name: 'David López', phone: '70000000', email: 'david@example.test', address: 'La Paz', nit: '1234' };
const items = [
  { id: 101, productId: 11, description: 'Foco 12 W', quantity: 2, unit: 'Unidad', unitPrice: 12, subtotal: 24, marca: 'Original', procedencia: 'China' },
  { id: 102, productId: null, description: 'Instalación', quantity: 1, unit: 'Servicio', unitPrice: 40, subtotal: 40, marca: null, procedencia: null },
];
const source = { id: 21, clientId: 2, clientName: client.name, client: { ...client }, clientDetails: { ...client },
  total: 64, status: 'borrador', items, notes: 'Conservar', showNotes: true, includeSeal: false, includeSignature: false };
const version = 'a'.repeat(64);
const money = (value: number) => 'Bs. ' + value;
function harness(overrides: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const read: AssistantRead = async <T>(path: string) => {
    calls.push(path);
    const url = new URL(path, 'https://mock.test');
    const fixtures: Record<string, unknown> = {
      '/api/assistant/tasks/products': { products: [product], total: 1, pageSize: 25 },
      '/api/assistant/tasks/clients': { clients: [client] },
      '/api/quotes/21': { quote: source },
      '/api/sales/23': { sale: { ...source, id: 23, status: undefined, estado: 'activa', metodoPago: 'por_pagar', payments: [{ monto: 10 }] } },
      '/api/assistant/tasks/quotes': { quotes: [source], count: 1, pageSize: 25 },
      '/api/assistant/tasks/sales': { sales: [{ ...source, id: 23 }], count: 1, pageSize: 25 },
      ...overrides,
    };
    assert.ok(url.pathname in fixtures, path);
    return { data: fixtures[url.pathname] as T, version };
  };
  return { calls, run: (task: AssistantTask) => prepareAssistantBusinessTask(task, { read, selected: [], admin: true,
    money, createId: () => 'local-id', catalog: { suppliers: [], catalogs: [], items: [] } }) };
}

test('crea cotizaciones y ventas con precios de documento y conserva datos del cliente', async () => {
  const { run } = harness();
  const created = await run({ kind: 'draft_quote', client: 'David', document: { notes: 'Validez 10 días', showNotes: true,
    items: [{ action: 'add', query: 'Foco 12 W', quantity: 3, unitPrice: 15, brand: 'Otra marca' }] } });
  assert.equal(created.write?.kind, 'draft_quote');
  if (created.write?.kind !== 'draft_quote') throw Error();
  assert.equal(created.write.total, 45);
  assert.equal(created.write.items[0].unitPrice, 15);
  assert.equal(created.write.items[0].marca, 'Otra marca');
  assert.equal(created.write.clientDetails?.phone, client.phone);
  assert.equal(created.write.clientDetails?.address, 'La Paz');
  assert.equal(product.price, 12, 'El catálogo no cambia al preparar precios para un documento.');
  const sale = await run({ kind: 'draft_sale', client: 'David', document: { paymentMethod: 'por_pagar', initialPayment: 5,
    items: [{ action: 'add', productId: 11, quantity: 2 }] } });
  assert.equal(sale.write?.kind, 'draft_sale');
  if (sale.write?.kind !== 'draft_sale') throw Error();
  assert.equal(sale.write.paymentMethod, 'por_pagar');
  assert.equal(sale.write.initialPayment, 5);
  assert.equal(sale.write.total, 24);
  assert.equal((await run({ kind: 'draft_sale', client: 'David', document: { items: [{ action: 'add', productId: 11, quantity: 2 }] } }).catch(error => error)).message,
    '¿La venta será en efectivo, QR, transferencia o a crédito?');
});

test('admite artículos manuales y clientes nuevos como datos del documento', async () => {
  const { run } = harness({ '/api/assistant/tasks/clients': { clients: [] } });
  const result = await run({ kind: 'draft_quote', client: 'UMSA', document: { client: { name: 'UMSA', nit: '9876' },
    items: [{ action: 'add', name: 'Trabajo especial', quantity: 1, unitPrice: 0, unit: 'Servicio' }] } });
  if (result.write?.kind !== 'draft_quote') throw Error();
  assert.equal(result.write.clientId, null);
  assert.equal(result.write.clientDetails?.name, 'UMSA');
  assert.equal(result.write.items[0].productId, null);
  assert.equal(result.write.total, 0);
  assert.match(result.lines?.join(' ') ?? '', /solo en este documento/);
  await assert.rejects(run({ kind: 'draft_quote', client: 'UMSA', document: {
    items: [{ action: 'add', name: 'Trabajo especial', quantity: 1, unitPrice: 10 }] } }), /unidad de medida/);
});

test('prepara un parche atómico sin reemplazar los datos que no fueron solicitados', async () => {
  const { run } = harness();
  const result = await run({ kind: 'edit_quote', reference: 21, document: { client: { name: 'Universidad UMSA' }, notes: '',
    items: [{ action: 'update', position: 1, name: 'Foco especial', quantity: 3, unitPrice: 0, brand: '', origin: 'Bolivia' },
      { action: 'remove', itemId: 102 }, { action: 'add', name: 'Mano de obra', quantity: 1, unitPrice: 10, unit: 'Servicio' }] } });
  if (result.write?.kind !== 'edit_quote') throw Error();
  const write = result.write;
  assert.equal(write.version, version);
  assert.equal(write.patch.clientDetails?.phone, client.phone);
  assert.equal(write.patch.clientDetails?.name, 'Universidad UMSA');
  assert.equal(write.patch.notes, null);
  assert.equal(write.patch.showNotes, undefined);
  assert.equal(write.total, 10);
  assert.equal(write.changes[0].action, 'update');
  assert.match(result.lines?.join(' ') ?? '', /precio unitario: Bs\. 12 → Bs\. 0/);
  assert.equal(source.items[0].description, 'Foco 12 W');
  assert.equal(client.name, 'David López');
});

test('evita coincidencias ambiguas, ventas anuladas y totales por debajo de los abonos', async () => {
  const { run } = harness({ '/api/quotes/21': { quote: { ...source, items: [...items, { ...items[0], id: 103 }] } } });
  await assert.rejects(run({ kind: 'edit_quote', reference: 21, document: { items: [{ action: 'update', query: 'Foco', unitPrice: 4 }] } }), /se repite/);
  const saleRun = harness().run;
  await assert.rejects(saleRun({ kind: 'edit_sale', reference: 23, document: { items: [
    { action: 'remove', itemId: 102 }, { action: 'update', itemId: 101, unitPrice: 1 }] } }), /abonos registrados/);
  const inactive = harness({ '/api/sales/23': { sale: { ...source, estado: 'anulada' } } }).run;
  assert.equal((await inactive({ kind: 'edit_sale', reference: 23, document: { notes: 'Cambiar' } })).write, undefined);
  const approved = harness({ '/api/quotes/21': { quote: { ...source, status: 'aprobada' } } }).run;
  assert.equal((await approved({ kind: 'edit_quote', reference: 21, document: { items: [{ action: 'remove', itemId: 102 }] } })).write, undefined);
});

test('busca cotizaciones y convierte conservando la versión y el método confirmado', async () => {
  const { run, calls } = harness();
  const found = await run({ kind: 'find_quotes', client: 'David' });
  assert.equal(found.documents?.[0].id, 21);
  assert.equal(found.write, undefined);
  const inspected = await run({ kind: 'edit_quote', reference: 21 });
  assert.equal(inspected.write, undefined);
  assert.equal(inspected.documents?.[0].preview, true);
  const convert = await run({ kind: 'convert_quote', reference: 21, document: { paymentMethod: 'qr' } });
  assert.deepEqual(convert.write, { kind: 'convert_quote', id: 21, version, paymentMethod: 'qr' });
  assert.ok(calls.every(call => call.startsWith('/api/')), 'La preparación usa solo lecturas.');
});
