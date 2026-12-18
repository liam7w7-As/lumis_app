import { prepareAssistantSupplier } from './assistantSuppliers';
import type { AssistantTask } from '../../../api/src/contracts/assistantChat';
import type { SupplierCatalogItemInput, SupplierCatalogSnapshot } from '../../../api/src/contracts/supplierCatalog';
import { calculateProductPpp, type CatalogAddLotOperation, type CatalogSnapshot } from '../../../recepcion/src/lib/catalogTypes';
import { localCatalogDay } from '../../../recepcion/src/lib/catalogDate';
import { compareCatalogUpdate } from '../supplierCatalog/updates/model';
import type { Client, DashboardStats, Product, QuoteItemInput, SaleDetail } from './api';
import type { AssistantCreateDocument, AssistantDocumentChange, AssistantDocumentPatch } from '../../../api/src/contracts/assistantDocuments';
import { prepareAssistantDocumentTask } from './assistantDocuments';
import { prepareAssistantProductSheet, type SheetPhotoContext } from './assistantProductSheet';
import type { ProductSheetProposal } from '../../../api/src/contracts/assistantProductSheet';
import type { AssistantInventoryChange, AssistantInventoryProduct } from '../../../api/src/contracts/assistantInventory';
import { prepareAssistantInventoryTask } from './assistantInventory';

const endpoint = '/api/assistant/tasks';
export const assistantSelectionLimit = 16;
export type AssistantReference = { id: number; name: string };
export type AssistantRead = <T>(path: string) => Promise<{ data: T; version?: string }>;
type ProductPage = { products: Product[]; total: number; pageSize: number };
type SaleMatch = { id: number; clientName: string | null; total: number; balance: number };
type SalePage = { sales: SaleMatch[]; count: number; sold: number; receivable: number; pageSize: number };
export type AssistantDocument = { kind: 'sale' | 'quote' | 'delivery'; id: number; label: string; preview?: boolean };
export type PriceChange = { id: number; previous: number; price: number };
export type AssistantWrite =
  | { kind: 'edit_supplier'; operation: import('../../../recepcion/src/lib/catalogTypes').CatalogEditSupplierOperation | import('../../../recepcion/src/lib/catalogTypes').CatalogChangeLotSupplierOperation }
  | { kind: 'edit_inventory'; changes: AssistantInventoryChange[] }
  | { kind: 'change_prices'; changes: PriceChange[] }
  | ({ kind: 'draft_quote' } & AssistantCreateDocument)
  | ({ kind: 'draft_sale'; paymentMethod: SaleDetail['metodoPago']; initialPayment?: number } & AssistantCreateDocument)
  | { kind: 'edit_quote' | 'edit_sale'; id: number; version: string; patch: AssistantDocumentPatch; changes: AssistantDocumentChange[]; total: number }
  | { kind: 'convert_quote'; id: number; version: string; paymentMethod: SaleDetail['metodoPago']; initialPayment?: number }
  | { kind: 'add_payment'; id: number; monto: number; version?: string }
  | { kind: 'delivery'; id: number; delivered: boolean; version?: string }
  | { kind: 'receive_lot'; operation: CatalogAddLotOperation };
export type AssistantBusinessResult = {
  message: string;
  lines?: string[];
  products?: Product[];
  documents?: AssistantDocument[];
  more?: boolean;
  write?: AssistantWrite;
  sheet?: ProductSheetProposal;
  inventoryProducts?: AssistantInventoryProduct[];
  coverPreview?: { name: string; before: string; after: string };
  coverPreviews?: { name: string; before: string; after: string }[];
};

const queryPath = (path: string, values: Record<string, string | number | undefined | null>) => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  return query.size ? path + '?' + query : path;
};
const key = (text: string) => text.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const round2 = (value: number) => Math.round(value * 100) / 100;
const validMoney = (value: number | null | undefined): value is number =>
  value != null && Number.isFinite(value) && value >= 0 && value <= 9999999999.99 && round2(value) === value;
const validQuantity = (value: number | null | undefined): value is number =>
  value != null && Number.isFinite(value) && value > 0 && value <= 999999999.999 && Number(value.toFixed(3)) === value;
function matches<T extends { name: string }>(entries: T[], name?: string | null) {
  if (!name) return [];
  const exact = entries.filter(entry => key(entry.name) === key(name));
  return exact.length ? exact : entries.filter(entry => key(entry.name).includes(key(name)));
}

export function compareAssistantCatalogs(older: string, items: readonly SupplierCatalogItemInput[], snapshot: SupplierCatalogSnapshot) {
  const incoming = items.map(item => ({ ...item, catalogId: older }));
  const existing = snapshot.items.filter(item => item.catalogId === older && item.active !== false);
  const links: Record<string, string> = {};
  const byName = (rows: readonly { id: string; name: string }[]) => {
    const index = new Map<string, string | null>();
    for (const item of rows) index.set(key(item.name), index.has(key(item.name)) ? null : item.id);
    return index;
  };
  const oldNames = byName(existing), newNames = byName(incoming);
  for (const item of incoming) {
    const name = key(item.name), oldId = oldNames.get(name);
    if (!item.sku.trim() && oldId && newNames.get(name) === item.id) links[item.id] = oldId;
  }
  return compareCatalogUpdate(older, incoming, existing, links);
}

export async function prepareAssistantBusinessTask(task: AssistantTask, options: {
  read: AssistantRead; selected: AssistantReference[]; admin: boolean; money(value: number): string;
  catalog: SupplierCatalogSnapshot; createId(): string; page?: number;
  sheetPhoto?: SheetPhotoContext;
}): Promise<AssistantBusinessResult> {
  const { read, selected, admin, money: format, catalog, createId, page = 1 } = options;
  const products = async (search?: string | null, ids?: number[]) => (await read<ProductPage>(
    queryPath(endpoint + '/products', { search, ids: ids?.join(','), page }),
  )).data;
  const sales = async (period?: string | null) => (await read<SalePage>(
    queryPath(endpoint + '/sales', { search: task.client ?? task.query, id: task.reference, period, pending: task.pendingOnly ? 1 : undefined, page }),
  )).data;
  const saleLinks = (rows: SaleMatch[]): AssistantDocument[] => rows.map(row => ({
    kind: 'sale', id: row.id, label: `Venta #${row.id} · ${row.clientName || 'Sin cliente'} · ${format(row.total)} · saldo ${format(row.balance)}`,
  }));
  const productRef = (product: Product) => `#${product.id} ${product.name}`;
  const findProduct = async (line: { query?: string | null; id?: number | null }) => {
    if (line.id) {
      const result = await products(null, [line.id]);
      return result.products.find(row => row.id === line.id);
    }
    if (!line.query) return undefined;
    const found = await products(line.query);
    const exact = found.products.filter(row => key(row.name) === key(line.query!) ||
      !!row.codigoInterno && key(row.codigoInterno) === key(line.query!));
    if (exact.length === 1 && found.total <= found.pageSize) return exact[0];
    if (found.total === 1) return found.products[0];
    if (found.total > 1) throw Error('Indica el número del producto «' + line.query + '»: ' + found.products.slice(0, 5).map(productRef).join(', ') + '.');
    return undefined;
  };

  switch (task.kind) {
    case 'edit_supplier': return admin ? prepareAssistantSupplier(task.supplier, read, createId) : { message: 'Solo el administrador puede editar proveedores.' };
    case 'find_inventory': case 'edit_inventory': return prepareAssistantInventoryTask(task, { read, admin, money: format, page, photoBase64: options.sheetPhoto?.base64 });
    case 'product_sheet': return prepareAssistantProductSheet(task, read, selected, options.sheetPhoto);
    case 'find_quotes': case 'draft_sale': case 'edit_quote': case 'edit_sale': case 'convert_quote':
      return prepareAssistantDocumentTask(task, { read, findProduct, money: format, page });
    case 'find_products': {
      const result = await products(task.query);
      return { message: result.total ? `${result.total} ${result.total === 1 ? 'artículo encontrado' : 'artículos encontrados'} en Artículos de cotizaciones y ventas · página ${page}.`
        : task.query ? 'No encontré coincidencias en Artículos de cotizaciones y ventas. Prueba con parte del nombre o su código.'
          : 'Todavía no hay artículos registrados para cotizaciones y ventas.',
        products: result.products, more: page * result.pageSize < result.total };
    }
    case 'change_prices': {
      if (!admin) return { message: 'Solo el administrador puede cambiar precios.' };
      const explicit = (task.lines ?? []).filter(line => line.id || line.query);
      let targets = explicit.length ? explicit : selected.map(row => ({ id: row.id, query: null, value: task.amount ?? null }));
      if (!targets.length) {
        if (!task.query) return { message: 'Busca y selecciona los productos o indícame sus nombres o números.' };
        const found = await products(task.query);
        const exact = found.products.filter(row => key(row.name) === key(task.query!) || !!row.codigoInterno && key(row.codigoInterno) === key(task.query!));
        if (found.total <= found.pageSize && exact.length === 1 && validMoney(task.amount)) {
          targets = [{ id: exact[0].id, query: null, value: task.amount }];
        } else return { message: found.total ? 'Estos son los artículos de cotizaciones y ventas que coinciden. Indica cuál quieres cambiar y su nuevo precio.'
          : 'No encontré coincidencias en Artículos de cotizaciones y ventas. Dime parte del nombre o su código.',
          products: found.products, more: page * found.pageSize < found.total };
      }
      const changes: PriceChange[] = [];
      const lines: string[] = [];
      for (const line of targets) {
        const product = await findProduct(line);
        if (!product) return { message: 'No encontré el producto indicado. Dime su nombre o número tal como aparece en Productos.' };
        const price = line.value ?? task.amount;
        if (!validMoney(price)) return { message: `Dime el nuevo precio de ${productRef(product)}, con hasta dos decimales.` };
        if (changes.some(change => change.id === product.id)) return { message: 'Un producto aparece más de una vez. Indícame un solo precio para cada uno.' };
        if (product.price === price) continue;
        changes.push({ id: product.id, previous: product.price, price });
        lines.push(`${productRef(product)} · ${format(product.price)} → ${format(price)}`);
      }
      return changes.length ? { message: 'Revisa los precios antes de aplicarlos.', lines, write: { kind: 'change_prices', changes } }
        : { message: 'Los productos ya tienen esos precios.' };
    }
    case 'draft_quote': {
      if (task.document) return prepareAssistantDocumentTask(task, { read, findProduct, money: format, page });
      if (!task.client || !task.lines?.length) return { message: 'Indícame el cliente y qué productos con sus cantidades debe llevar la cotización.' };
      const { data } = await read<{ clients: Client[]; meta?: { total: number } }>(queryPath('/api/clients', { search: task.client, page: 1 }));
      const candidates = matches(data.clients, task.client);
      if (candidates.length !== 1 || data.meta && data.meta.total > data.clients.length) {
        return { message: candidates.length ? 'Hay más de un cliente que coincide. Dime su nombre completo.' : 'Ese cliente no está registrado en Lumis.',
          lines: candidates.slice(0, 5).map(client => client.name) };
      }
      const items: QuoteItemInput[] = [];
      for (const line of task.lines) {
        const product = await findProduct(line);
        if (!product) return { message: 'Hay un artículo que no encontré. Indícame su nombre o número en Productos.' };
        if (!validQuantity(line.value) || line.value > 99999999.99 || Number(line.value.toFixed(2)) !== line.value)
          return { message: `Indícame una cantidad válida de ${product.name}, con hasta dos decimales.` };
        items.push({ productId: product.id, description: product.name, quantity: line.value, unit: product.unit, unitPrice: product.price });
      }
      const total = round2(items.reduce((sum, item) => sum + round2(item.quantity * item.unitPrice), 0));
      if (!validMoney(total)) return { message: 'El total de la cotización supera el máximo permitido.' };
      return { message: `Cotización para ${candidates[0].name} · Total ${format(total)}`,
        lines: items.map(item => `${item.quantity} ${item.unit} · ${item.description} · ${format(item.unitPrice)} por unidad`),
        write: { kind: 'draft_quote', clientId: candidates[0].id, items, total } };
    }
    case 'find_sales': {
      const result = await sales(task.period);
      return { message: result.count ? `${result.count} ventas · saldo pendiente ${format(result.receivable)}` : 'No encontré ventas con esos filtros.',
        documents: saleLinks(result.sales), more: page * result.pageSize < result.count };
    }
    case 'dashboard': {
      const period = task.period ?? 'semana';
      const [result, { data }, outstanding] = await Promise.all([sales(period),
        read<{ dashboard: DashboardStats }>(queryPath('/api/dashboard', { period })),
        read<SalePage>(endpoint + '/sales?pending=1')]);
      const title = period === 'hoy' ? 'Hoy' : period === 'mes' ? 'Este mes' : 'Esta semana';
      return { message: `${title} · ${format(result.sold)} vendidos`,
        lines: [`${result.count} ventas activas · ${data.dashboard.quotes.value} cotizaciones`,
          `Saldo de las ventas del periodo: ${format(result.receivable)} · total por cobrar: ${format(outstanding.data.receivable)}`],
        documents: saleLinks(result.sales), more: page * result.pageSize < result.count };
    }
    case 'delivery':
    case 'add_payment': {
      let id = task.reference;
      if (!id) {
        if (!task.client && !task.query) return { message: '¿Cuál es el número de la venta o el nombre del cliente?' };
        const found = await sales();
        if (found.count !== 1) return { message: found.count ? 'Indícame el número de la venta.' : 'No encontré una venta para ese cliente.',
          documents: saleLinks(found.sales), more: page * found.pageSize < found.count };
        id = found.sales[0].id;
      }
      const { data: { sale }, version } = await read<{ sale: SaleDetail }>('/api/sales/' + id);
      if (sale.estado !== 'activa') return { message: 'La venta está anulada.' };
      const saleLabel = `Venta #${sale.number ?? sale.id} · ${sale.clientName || 'Sin cliente'}`;
      if (task.kind === 'delivery') return { message: saleLabel,
        lines: [sale.entregadaAt ? 'Generar el PDF de la nota de entrega.' : 'Marcar la venta como entregada y generar el PDF de la nota de entrega.'],
        write: { kind: 'delivery', id, delivered: !!sale.entregadaAt, version } };
      const balance = round2(Math.max(0, sale.total - sale.totalPagado));
      if (sale.metodoPago !== 'por_pagar' || sale.estadoPago !== 'por_cobrar' || !balance)
        return { message: 'Esta venta no tiene saldo pendiente para registrar un abono.' };
      if (!validMoney(task.amount) || !task.amount) return { message: `${saleLabel} · saldo ${format(balance)}. ¿Cuánto quieres abonar?` };
      if (task.amount > balance) return { message: `El abono supera el saldo pendiente de ${format(balance)}.` };
      return { message: saleLabel, lines: [`Abono: ${format(task.amount)}`, `Saldo: ${format(balance)} → ${format(round2(balance - task.amount))}`],
        write: { kind: 'add_payment', id, monto: task.amount, version } };
    }
    case 'receive_lot': {
      if (!admin) return { message: 'Solo el administrador puede registrar lotes en Recepción.' };
      const absent = [!task.query && 'producto', !task.target && 'proveedor', !validQuantity(task.quantity) && 'cantidad', !validMoney(task.unitCost) && 'costo unitario'].filter(Boolean);
      if (absent.length) return { message: 'Para preparar el lote necesito: ' + absent.join(', ') + '.' };
      const { data } = await read<CatalogSnapshot>('/api/modules/recepcion/catalog');
      const candidates = matches(data.products, task.query);
      if (candidates.length !== 1) return { message: candidates.length ? 'Hay varios productos en Recepción que coinciden. Dime el nombre exacto.' : 'Ese producto no está registrado en Recepción.',
        lines: candidates.slice(0, 6).map(product => product.name) };
      const product = candidates[0];
      const suppliers = matches(data.suppliers, task.target);
      if (suppliers.length > 1) return { message: 'Hay varios proveedores. Dime el nombre exacto.', lines: suppliers.slice(0, 6).map(supplier => supplier.name) };
      const supplier = suppliers[0] ?? { id: createId(), name: task.target!, phone: '', nit: '', address: '', contact: '' };
      const receivedOn = task.date ?? localCatalogDay();
      const calendar = new Date(receivedOn + 'T00:00:00.000Z');
      if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== receivedOn) return { message: 'Indícame una fecha de recepción válida.' };
      const operation: CatalogAddLotOperation = { id: createId(), kind: 'add-lot',
        lot: { id: createId(), productId: product.id, supplierId: supplier.id, receivedOn, quantity: task.quantity!, unitCost: task.unitCost!, unit: product.unit ?? 'Unidad' },
        ...(!suppliers.length ? { supplier } : {}) };
      const before = calculateProductPpp(product, data.lots);
      const after = calculateProductPpp(product, [...data.lots, operation.lot]);
      const ppp = (value: number | null) => value === null ? 'sin PPP comparable' : format(value);
      return { message: `Nuevo lote · ${product.name}`, lines: [`${operation.lot.quantity} ${operation.lot.unit} · costo unitario ${format(operation.lot.unitCost)}`,
        `${supplier.name}${operation.supplier ? ' · se registrará como proveedor nuevo' : ''} · ${receivedOn}`, `PPP estimado: ${ppp(before)} → ${ppp(after)}`],
        write: { kind: 'receive_lot', operation } };
    }
    case 'compare_catalog': {
      if (!admin) return { message: 'Solo el administrador puede consultar los catálogos de los proveedores.' };
      const current = matches(catalog.catalogs, task.target ?? task.query);
      if (current.length !== 1) return { message: 'Indícame el nombre del catálogo que quieres comparar.', lines: current.slice(0, 6).map(item => item.name) };
      const newer = current[0];
      const chronological = (entry: typeof newer) => entry.lastImportedAt ?? entry.updatedAt;
      const older = task.target && task.query ? matches(catalog.catalogs.filter(item => item.id !== newer.id), task.query)
        : catalog.catalogs.filter(item => item.supplierId === newer.supplierId && item.id !== newer.id && chronological(item) < chronological(newer))
          .sort((a, b) => chronological(b).localeCompare(chronological(a))).slice(0, 1);
      if (older.length !== 1) return { message: '¿Con qué catálogo anterior lo comparamos?', lines: older.slice(0, 6).map(item => item.name) };
      const incoming = catalog.items.filter(item => item.catalogId === newer.id && item.active !== false)
        .map(item => ({ ...item, supplierPrice: item.supplierPrice ?? null }));
      const result = compareAssistantCatalogs(older[0].id, incoming, catalog);
      const lines = result.rows.flatMap(row => row.changes.filter(change => change.field === 'supplierPrice')
        .map(change => `${row.incoming.name} · ${change.before == null ? 'sin costo' : format(Number(change.before))} → ${change.after == null ? 'sin costo' : format(Number(change.after))}`));
      return { message: `${older[0].name} → ${newer.name}`, lines: [
        `${result.counts.new} nuevos · ${result.counts.changed} cambiaron · ${result.counts.missing} ausentes · ${result.counts.unresolved} por vincular`,
        ...lines.slice(0, 15), ...result.missing.slice(0, 5).map(item => 'Ausente: ' + item.name),
      ] };
    }
  }
}
