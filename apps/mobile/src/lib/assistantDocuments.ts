import type { AssistantTask } from '../../../api/src/contracts/assistantChat';
import type { AssistantCreateDocument, AssistantDocumentChange, AssistantDocumentIntent, AssistantDocumentItem,
  AssistantDocumentLine, AssistantDocumentPatch } from '../../../api/src/contracts/assistantDocuments';
import type { AssistantBusinessResult, AssistantRead, AssistantDocument } from './assistantBusiness';
import type { DocumentClientDetails, Product, QuoteDetail, QuoteItem, SaleDetail } from './api';

const key = (value: string) => value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const round2 = (value: number) => Math.round(value * 100) / 100;
const moneyValid = (value: number) => Number.isFinite(value) && value >= 0 && value <= 9999999999.99 && round2(value) === value;
type Source = QuoteDetail | SaleDetail;
type Options = { read: AssistantRead; findProduct(line: { id?: number | null; query?: string | null }): Promise<Product | undefined>; money(value: number): string; page: number };
type Match = { id: number; clientName: string | null; total: number; status?: string };
type Page = { quotes?: Match[]; sales?: Match[]; count: number; pageSize: number };
const endpoint = '/api/assistant/tasks';
const path = (kind: 'quote' | 'sale', id: number) => '/api/' + (kind === 'quote' ? 'quotes/' : 'sales/') + id;
const hasValue = (value: unknown) => value !== undefined && value !== null;

function clientPatch(source: DocumentClientDetails, fields: NonNullable<AssistantDocumentIntent['client']>): DocumentClientDetails {
  const next = { ...source };
  for (const field of ['name', 'phone', 'email', 'address', 'nit'] as const) {
    const value = fields[field];
    if (value == null) continue;
    if (field === 'name') {
      if (!value.trim()) throw Error('El nombre del cliente no puede quedar vacío.');
      next.name = value.trim();
    } else next[field] = value.trim() || null;
  }
  if (next.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.email)) throw Error('Indica un correo válido para el cliente.');
  return next;
}

function header(intent: AssistantDocumentIntent, source: Source | null): AssistantDocumentPatch {
  const patch: AssistantDocumentPatch = {};
  if (intent.client && Object.values(intent.client).some(hasValue)) {
    const current = source?.clientDetails ?? { name: source?.clientName || source?.client?.name || '',
      phone: source?.client?.phone ?? null, email: source?.client?.email ?? null, address: null, nit: null };
    patch.clientDetails = clientPatch(current, intent.client);
    if (!patch.clientDetails.name) throw Error('Indica el nombre del cliente.');
  }
  if (intent.date != null) {
    const date = new Date(intent.date + 'T12:00:00.000Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== intent.date || intent.date < '1970-01-02' || intent.date >= '2038-01-18')
      throw Error('Indica una fecha válida dentro del rango admitido.');
    patch.createdAt = intent.date + 'T12:00:00.000-04:00';
  }
  if (intent.notes != null) patch.notes = intent.notes.trim() || null;
  for (const field of ['showNotes', 'includeSeal', 'includeSignature'] as const) if (intent[field] != null) patch[field] = intent[field];
  return patch;
}

function validateItem(item: AssistantDocumentItem, scanned = false) {
  if ((!scanned && (!item.description.trim() || !item.unit.trim() || item.quantity <= 0)) || !moneyValid(item.quantity) ||
    item.quantity > 99999999.99 || !moneyValid(item.unitPrice) || round2(item.quantity * item.unitPrice) > 9999999999.99)
    throw Error('Completa el nombre, la unidad, una cantidad y un precio válidos con hasta dos decimales.');
}

async function addItem(line: AssistantDocumentLine, findProduct: Options['findProduct']): Promise<AssistantDocumentItem> {
  const product = line.productId || line.query ? await findProduct({ id: line.productId, query: line.query }) : undefined;
  if ((line.productId || line.query) && !product) throw Error('No encontré el artículo. Indica su nombre o número del catálogo.');
  if (line.quantity == null) throw Error('Indica la cantidad del artículo «' + (line.name ?? product?.name ?? '') + '».');
  if (!product && (line.unitPrice == null || !line.unit)) throw Error('Para un artículo manual, indica también su precio y unidad de medida.');
  const item: AssistantDocumentItem = {
    productId: product?.id ?? null, description: line.name ?? product?.name ?? '', quantity: line.quantity,
    unit: line.unit ?? product?.unit ?? '', unitPrice: line.unitPrice ?? product?.price ?? 0,
    ...(line.brand == null ? {} : { marca: line.brand || null }), ...(line.origin == null ? {} : { procedencia: line.origin || null }),
  };
  validateItem(item);
  return item;
}

function findLine(items: QuoteItem[], line: AssistantDocumentLine): QuoteItem {
  let matches: QuoteItem[];
  if (line.itemId != null) matches = items.filter(item => item.id === line.itemId);
  else if (line.position != null) matches = items[line.position - 1] ? [items[line.position - 1]] : [];
  else if (line.productId != null) matches = items.filter(item => item.productId === line.productId);
  else if (line.query) {
    const exact = items.filter(item => key(item.description) === key(line.query!));
    matches = exact.length ? exact : items.filter(item => key(item.description).includes(key(line.query!)));
  } else matches = [];
  if (matches.length !== 1) throw Error(matches.length ? 'Ese nombre se repite. Indica el número de línea del documento: ' +
    matches.map(item => `#${item.id} ${item.description}`).join(', ') : 'Indica el nombre, posición o número de línea del artículo que quieres modificar.');
  return matches[0];
}

function reviewHeader(patch: AssistantDocumentPatch, source: Source | null): string[] {
  const lines: string[] = [];
  const name = source?.clientDetails?.name || source?.clientName || 'Sin cliente';
  if (patch.clientDetails) {
    const client = patch.clientDetails;
    lines.push(`Cliente del documento: ${source ? name + ' → ' : ''}${client.name}`);
    for (const field of ['phone', 'email', 'address', 'nit'] as const) {
      if (source ? client[field] !== source.clientDetails?.[field] : !!client[field]) lines.push(
        ({ phone: 'Teléfono', email: 'Correo', address: 'Dirección', nit: 'NIT' })[field] + ': ' + (client[field] || 'vacío'));
    }
  }
  if (patch.createdAt) lines.push('Fecha: ' + patch.createdAt.slice(0, 10));
  if (patch.notes !== undefined) lines.push('Notas: ' + (patch.notes || 'sin notas'));
  for (const field of ['showNotes', 'includeSeal', 'includeSignature'] as const) if (patch[field] !== undefined)
    lines.push(({ showNotes: 'Mostrar notas', includeSeal: 'Incluir sello', includeSignature: 'Pie de firma' })[field] + ': ' + (patch[field] ? 'sí' : 'no'));
  return lines;
}

const paymentNames = { efectivo: 'Efectivo · pagado', qr: 'QR · pagado', transferencia: 'Transferencia · pagado', por_pagar: 'Crédito · por cobrar' };
function payment(intent: AssistantDocumentIntent, total: number) {
  if (!intent.paymentMethod) throw Error('¿La venta será en efectivo, QR, transferencia o a crédito?');
  if (intent.initialPayment != null && (!moneyValid(intent.initialPayment) || intent.initialPayment > total || intent.paymentMethod !== 'por_pagar'))
    throw Error('El abono inicial corresponde a una venta a crédito y no debe superar el total.');
  return { paymentMethod: intent.paymentMethod, ...(intent.initialPayment ? { initialPayment: intent.initialPayment } : {}) };
}

export async function prepareAssistantDocumentTask(task: AssistantTask, { read, findProduct, money, page }: Options): Promise<AssistantBusinessResult> {
  const kind = task.kind === 'draft_sale' || task.kind === 'edit_sale' ? 'sale' : 'quote';
  const title = kind === 'sale' ? 'Venta' : 'Cotización';
  const intent = task.document ?? {};
  const search = async () => {
    const query = new URLSearchParams({ page: String(page) });
    if (task.reference) query.set('id', String(task.reference));
    if (task.client || task.query) query.set('search', (task.client || task.query)!);
    const { data } = await read<Page>(endpoint + (kind === 'sale' ? '/sales?' : '/quotes?') + query);
    const rows = data.quotes ?? data.sales ?? [];
    const documents: AssistantDocument[] = rows.map(row => ({ kind, id: row.id,
      label: `${title} #${row.id} · ${row.clientName || 'Sin cliente'} · ${money(row.total)}${row.status ? ' · ' + row.status : ''}` }));
    return { rows, data, documents };
  };
  if (task.kind === 'find_quotes') {
    const result = await search();
    return { message: result.data.count ? `${result.data.count} cotizaciones · página ${page}` : 'No encontré cotizaciones con esos filtros.',
      documents: result.documents, more: page * result.data.pageSize < result.data.count };
  }
  if (task.kind === 'draft_quote' || task.kind === 'draft_sale') {
    const name = intent.client?.name ?? task.client;
    if (!name && !intent.clientId) return { message: '¿Para qué cliente preparamos el documento?' };
    const query = new URLSearchParams({ page: '1' });
    if (intent.clientId) query.set('id', String(intent.clientId));
    else query.set('search', name!);
    const { data } = await read<{ clients: (DocumentClientDetails & { id: number })[]; meta?: { total: number } }>(
      endpoint + '/clients?' + query);
    if (intent.clientId && !data.clients.length) return { message: 'No encontré ese cliente en tu empresa.' };
    const exact = data.clients.filter(client => name && key(client.name) === key(name));
    const candidates = exact.length ? exact : data.clients;
    if (candidates.length > 1 || data.meta && data.meta.total > data.clients.length && exact.length !== 1)
      return { message: 'Hay varios clientes con ese nombre. Indica el nombre completo o su número de cliente.', lines: candidates.slice(0, 5).map(client => `#${client.id} ${client.name}`) };
    const client = candidates[0];
    const lines = intent.items ?? task.lines?.map(line => ({ action: 'add' as const, productId: line.id, query: line.query, quantity: line.value }));
    if (!lines?.length) return { message: 'Indica los artículos y sus cantidades para preparar el documento.' };
    if (lines.some(line => line.action !== 'add')) return { message: 'El documento todavía es nuevo. Indica la lista completa de artículos que llevará.' };
    const items: AssistantDocumentItem[] = [];
    for (const line of lines) items.push(await addItem(line, findProduct));
    const total = round2(items.reduce((sum, item) => sum + round2(item.quantity * item.unitPrice), 0));
    if (!moneyValid(total)) throw Error('El total supera el máximo permitido.');
    const snapshot: DocumentClientDetails = { name: client?.name ?? name!, phone: client?.phone ?? null, email: client?.email ?? null,
      address: client?.address ?? null, nit: client?.nit ?? null };
    const patch = header({ ...intent, client: clientPatch(snapshot, intent.client ?? {}) }, null);
    const document: AssistantCreateDocument = { clientId: client?.id ?? null, ...patch, items, total };
    const finance = task.kind === 'draft_sale' ? payment(intent, total) : undefined;
    return { message: `${title} para ${patch.clientDetails!.name} · Total ${money(total)}`,
      lines: [...reviewHeader(patch, null), ...items.map(item => [`${item.quantity} ${item.unit} · ${item.description} · ${money(item.unitPrice)} por unidad`,
        ...(item.marca ? ['Marca: ' + item.marca] : []), ...(item.procedencia ? ['Procedencia: ' + item.procedencia] : [])].join(' · ')),
        ...(finance ? [paymentNames[finance.paymentMethod], ...(finance.initialPayment ? ['Abono inicial: ' + money(finance.initialPayment)] : [])] : []),
        ...(!client ? ['Los datos del cliente se guardarán solo en este documento.'] : [])],
      write: finance ? { kind: 'draft_sale', ...document, ...finance } : { kind: 'draft_quote', ...document } };
  }
  let id = task.reference;
  if (!id) {
    const matches = await search();
    if (matches.data.count !== 1) return { message: 'Indica el número de ' + (kind === 'sale' ? 'venta' : 'cotización') + ' que quieres usar.', documents: matches.documents };
    id = matches.rows[0]?.id;
  }
  if (!id) return { message: 'No encontré ese documento.' };
  const response = await read<{ quote?: QuoteDetail; sale?: SaleDetail }>(path(kind, id));
  const source = response.data.quote ?? response.data.sale;
  if (!source || !response.version) throw Error('No se pudo verificar la versión del documento. Actualiza la API y vuelve a consultarlo.');
  if (intent.clientId) return { message: 'Para modificar el cliente de este documento, indícame sus datos. El cliente del catálogo se conserva.' };
  if (kind === 'quote' && 'status' in source && source.status === 'convertida') return { message: 'La cotización ya fue convertida. Edita la venta correspondiente.' };
  if ('estado' in source && source.estado !== 'activa') return { message: 'La venta está anulada.' };
  if (task.kind === 'convert_quote') {
    if (source.items.some(item => !item.description.trim() || !item.unit.trim() || item.quantity <= 0))
      return { message: 'Completa el nombre, la unidad y la cantidad de los artículos antes de convertir la cotización en venta.' };
    const finance = payment(intent, source.total);
    return { message: `Convertir cotización #${id} en venta · ${money(source.total)}`,
      lines: [source.clientDetails?.name || source.clientName || 'Sin cliente', paymentNames[finance.paymentMethod],
        ...(finance.initialPayment ? ['Abono inicial: ' + money(finance.initialPayment)] : []), 'Se conservarán los artículos y datos de la cotización.'],
      write: { kind: 'convert_quote', id, version: response.version, ...finance } };
  }
  if (hasValue(intent.paymentMethod) || hasValue(intent.initialPayment)) return { message: 'Para registrar un cobro en una venta guardada, indícame el número de venta y el monto del abono. Los pagos se revisan por separado.' };
  const patch = header(intent, source), changes: AssistantDocumentChange[] = [], review = reviewHeader(patch, source);
  const after = [...source.items];
  for (const line of intent.items ?? []) {
    if (line.action === 'add') {
      const item = await addItem(line, findProduct);
      changes.push({ action: 'add', item });
      after.push({ ...item, id: -changes.length, productId: item.productId ?? null, subtotal: round2(item.quantity * item.unitPrice),
        codigoInterno: item.codigoInterno ?? null, marca: item.marca ?? null, procedencia: item.procedencia ?? null });
      review.push(`Añadir: ${item.quantity} ${item.unit} · ${item.description} · ${money(item.unitPrice)} por unidad`);
      continue;
    }
    const current = findLine(source.items, line);
    if (changes.some(change => change.action !== 'add' && change.id === current.id)) throw Error('Hay dos cambios para el mismo artículo. Indica su cambio final una sola vez.');
    const index = after.findIndex(item => item.id === current.id);
    if (line.action === 'remove') { changes.push({ action: 'remove', id: current.id }); after.splice(index, 1); review.push(`Quitar: #${current.id} ${current.description} · ${money(current.subtotal)}`); continue; }
    const fields: Extract<AssistantDocumentChange, { action: 'update' }>['fields'] = {};
    for (const [input, field] of [['name', 'description'], ['quantity', 'quantity'], ['unitPrice', 'unitPrice'], ['unit', 'unit'], ['brand', 'marca'], ['origin', 'procedencia']] as const) {
      const value = line[input];
      if (value == null) continue;
      Object.assign(fields, { [field]: field === 'marca' || field === 'procedencia' ? value || null : value });
      if (value !== current[field]) review.push(`#${current.id} ${current.description} · ` +
        ({ description: 'nombre', quantity: 'cantidad', unitPrice: 'precio unitario', unit: 'unidad', marca: 'marca', procedencia: 'procedencia' })[field] +
        `: ${field === 'unitPrice' ? money(Number(current[field])) : current[field] || 'vacío'} → ${field === 'unitPrice' ? money(Number(value)) : value || 'vacío'}`);
    }
    if (!Object.keys(fields).length) throw Error('Indica qué dato del artículo quieres cambiar.');
    const updated = { ...current, ...fields };
    validateItem(updated, 'fromScan' in current && current.fromScan === true);
    after[index] = { ...updated, subtotal: round2(updated.quantity * updated.unitPrice) };
    changes.push({ action: 'update', id: current.id, fields });
  }
  if (kind === 'quote' && 'status' in source && source.status !== 'borrador' && changes.length) return { message: 'Los artículos solo se editan cuando la cotización está en borrador.' };
  if (!after.length) throw Error('El documento debe conservar al menos un artículo.');
  const total = round2(after.reduce((sum, item) => sum + item.subtotal, 0));
  if (!moneyValid(total)) throw Error('El total supera el máximo permitido.');
  if ('payments' in source && source.payments.reduce((sum, entry) => sum + entry.monto, 0) > total + 0.005)
    throw Error('El total no puede quedar por debajo de los abonos registrados.');
  if (!changes.length && !Object.keys(patch).length) return { message: `${title} #${id} · ${source.clientDetails?.name || source.clientName || 'Sin cliente'} · ${money(source.total)}`,
    documents: [{ kind, id, label: 'Ver PDF', preview: true }],
    lines: source.items.map((item, index) => `${index + 1}. Línea #${item.id} · ${item.description} · ${item.quantity} ${item.unit} · ${money(item.unitPrice)} por unidad`) };
  return { message: `Revisa los cambios de ${title.toLowerCase()} #${id}.`, lines: [...review, `Total: ${money(source.total)} → ${money(total)}`, 'Los cambios se aplicarán solo a este documento.'],
    write: { kind: kind === 'quote' ? 'edit_quote' : 'edit_sale', id, version: response.version, patch, changes, total } };
}
