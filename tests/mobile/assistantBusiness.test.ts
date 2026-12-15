import test from 'node:test';
import assert from 'node:assert/strict';
import { compareAssistantCatalogs, prepareAssistantBusinessTask, type AssistantRead } from '../../apps/mobile/src/lib/assistantBusiness';
import type { AssistantTask } from '../../apps/api/src/contracts/assistantChat';
import type { SupplierCatalogItemInput } from '../../apps/api/src/contracts/supplierCatalog';

const foco = { id: 11, name: 'Foco cálido', price: 12, unit: 'Unidad', codigoInterno: 'F-01', description: '12 W' };
const sale = { id: 23, number: 23, clientName: 'David', total: 100, totalPagado: 25, estado: 'activa',
  estadoPago: 'por_cobrar', metodoPago: 'por_pagar', entregadaAt: null };
const calls: string[] = [];
const read: AssistantRead = async <T>(path: string) => {
  calls.push(path);
  const uri = new URL(path, 'https://in-memory.test');
  let data: unknown;
  if (uri.pathname === '/api/assistant/tasks/products') data = { products: [foco], total: 1, pageSize: 25 };
  if (uri.pathname === '/api/clients') data = { clients: [{ id: 2, name: 'David López' }] };
  if (uri.pathname === '/api/sales/23') data = { sale };
  if (uri.pathname === '/api/assistant/tasks/sales') data = { sales: [{ ...sale, balance: 75 }], count: 1, sold: 100, receivable: 75, pageSize: 25 };
  if (uri.pathname === '/api/dashboard') data = { dashboard: { quotes: { value: 3 } } };
  if (uri.pathname === '/api/modules/recepcion/catalog') data = { products: [{ id: 'recv1', name: 'Foco cálido', unit: 'Unidad' }],
    suppliers: [{ id: 'sup1', name: 'Proveedor' }], lots: [{ productId: 'recv1', quantity: 10, unitCost: 10, unit: 'Unidad' }] };
  assert.ok(data, path);
  return { data: data as T, ...(uri.pathname === '/api/sales/23' ? { version: 'a'.repeat(64) } : {}) };
};
const run = (task: AssistantTask, admin = true) => prepareAssistantBusinessTask(task, {
  read, selected: [foco], admin, money: value => 'Bs. ' + value, catalog: { suppliers: [], catalogs: [], items: [] }, createId: () => 'test-id',
});

test('el asistente prepara precios para productos elegidos y cotizaciones con datos reales', async () => {
  const found = await run({ kind: 'find_products', query: 'Foco' });
  assert.equal(found.products?.[0].id, 11);
  assert.equal(found.write, undefined);
  const change = await run({ kind: 'change_prices', amount: 16 });
  assert.deepEqual(change.write, { kind: 'change_prices', changes: [{ id: 11, previous: 12, price: 16 }] });
  assert.match(change.lines?.[0] ?? '', /12 → Bs\. 16/);
  assert.equal((await run({ kind: 'change_prices', amount: 16 }, false)).write, undefined);
  const quote = await run({ kind: 'draft_quote', client: 'David', lines: [{ id: 11, query: null, value: 3 }] });
  assert.deepEqual(quote.write, { kind: 'draft_quote', clientId: 2, total: 36,
    items: [{ productId: 11, description: foco.name, quantity: 3, unit: 'Unidad', unitPrice: 12 }] });
  assert.equal((await run({ kind: 'draft_quote', client: 'David', lines: [{ id: 11, query: null, value: 3.001 }] })).write, undefined);
});

test('un nombre exacto y su precio preparan la revisión sin selección extra ni mezclar módulos', async () => {
  const options = { read, selected: [], admin: true, money: (value: number) => 'Bs. ' + value,
    catalog: { suppliers: [], catalogs: [], items: [] }, createId: () => 'test-id' };
  const before = calls.length;
  const change = await prepareAssistantBusinessTask({ kind: 'change_prices', query: 'Foco cálido', amount: 220 }, options);
  assert.deepEqual(change.write, { kind: 'change_prices', changes: [{ id: 11, previous: 12, price: 220 }] });
  assert.ok(calls.slice(before).every(path => path.startsWith('/api/assistant/tasks/products')));
  assert.equal((await prepareAssistantBusinessTask({ kind: 'change_prices', query: 'Café arábica', amount: 220 }, options)).write, undefined,
    'Tener un único artículo no autoriza cambiarlo cuando el nombre no coincide.');
  assert.equal((await prepareAssistantBusinessTask({ kind: 'change_prices', query: 'Foco cálido' }, options)).write, undefined);
  assert.equal((await prepareAssistantBusinessTask({ kind: 'change_prices', query: 'Foco cálido', amount: 0 }, options)).write?.kind, 'change_prices');
});

test('los abonos y entregas conservan la versión confirmada, y el PPP se calcula con los lotes', async () => {
  const payment = await run({ kind: 'add_payment', reference: 23, amount: 25 });
  assert.deepEqual(payment.write, { kind: 'add_payment', id: 23, monto: 25, version: 'a'.repeat(64) });
  assert.equal((await run({ kind: 'add_payment', reference: 23, amount: 80 })).write, undefined);
  assert.deepEqual((await run({ kind: 'delivery', reference: 23 })).write, { kind: 'delivery', id: 23, delivered: false, version: 'a'.repeat(64) });
  const dashboard = await run({ kind: 'dashboard', period: 'semana' });
  assert.match(dashboard.message, /Bs\. 100 vendidos/);
  assert.equal(dashboard.documents?.[0].id, 23);
  assert.ok(calls.includes('/api/assistant/tasks/sales?pending=1'));
  const lot = await run({ kind: 'receive_lot', query: 'Foco', target: 'Proveedor', quantity: 10, unitCost: 16, date: '2026-12-11' });
  assert.equal(lot.write?.kind, 'receive_lot');
  assert.match(lot.lines?.join(' ') ?? '', /PPP estimado: Bs\. 10 → Bs\. 13/);
});

test('la comparación de precios vincula nombres únicos y conserva las coincidencias ambiguas', () => {
  const item = (id: string, name: string, supplierPrice: number): SupplierCatalogItemInput => ({
    id, catalogId: 'old', sku: '', name, supplierPrice, salePrice: null, description: '', unit: 'Unidad', brand: '', origin: '',
  });
  const snapshot = { suppliers: [], catalogs: [], items: [item('1', 'Foco cálido', 10), item('2', 'Tubo', 12), item('3', 'Tubo', 16), item('4', 'Cable', 3)] };
  const result = compareAssistantCatalogs('old', [item('5', 'Foco cálido', 14), item('6', 'Tubo', 15)], snapshot);
  assert.equal(result.counts.changed, 1);
  assert.equal(result.counts.unresolved, 1);
  assert.match(JSON.stringify(result.rows[0].changes), /"before":10,"after":14/);
});
