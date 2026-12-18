import { supplierIntentSchema, supplierIntentOutput } from './assistantSupplierSchema';
import { z } from 'zod';
import { assistantTaskKinds } from '../contracts/assistantChat';
import { inventoryIntentSchema, inventoryIntentOutput } from './assistantInventorySchema';

// Structured output uses empty strings for unfiltered searches as well as null.
// Normalize them instead of rejecting a valid request to list all articles.
const text = z.string().trim().max(150).transform(value => value || null).nullable();
const id = z.number().int().positive().safe().nullable();
const number = z.number().min(0).max(9999999999.99).nullable();
const short = (max: number) => z.string().trim().max(max).nullable().optional();
export const assistantDocumentIntentSchema = z.object({
  clientId: id.optional(),
  client: z.object({ name: short(150), phone: short(40), email: short(190), address: short(255), nit: short(40) }).strict().nullable().optional(),
  notes: short(1000), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  showNotes: z.boolean().nullable().optional(), includeSeal: z.boolean().nullable().optional(), includeSignature: z.boolean().nullable().optional(),
  paymentMethod: z.enum(['efectivo', 'qr', 'transferencia', 'por_pagar']).nullable().optional(), initialPayment: number.optional(),
  items: z.array(z.object({
    action: z.enum(['add', 'update', 'remove']), itemId: id.optional(), position: z.number().int().min(1).max(200).nullable().optional(),
    productId: id.optional(), query: short(150), name: short(255), quantity: number.optional(), unitPrice: number.optional(),
    unit: short(20), brand: short(100), origin: short(100),
  }).strict()).max(16).nullable().optional(),
}).strict();
export const assistantProductSheetIntentSchema = z.object({
  source: z.enum(['products', 'reception']).nullable().optional(), receptionId: z.string().uuid().nullable().optional(),
  includePrice: z.boolean().nullable().optional(), price: number.refine(value => value === null || Number(value.toFixed(2)) === value).optional(),
  photo: z.enum(['stored', 'attached', 'none']).nullable().optional(), note: short(500),
}).strict();
export const assistantTaskSchema = z.object({
  kind: z.enum(assistantTaskKinds), query: text.optional(), target: text.optional(), client: text.optional(),
  reference: id.optional(), amount: number.optional(), quantity: number.optional(), unitCost: number.optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), period: z.enum(['hoy', 'semana', 'mes']).nullable().optional(),
  pendingOnly: z.boolean().nullable().optional(),
  lines: z.array(z.object({ query: text, id, value: number }).strict()).max(16).nullable().optional(),
  document: assistantDocumentIntentSchema.nullable().optional(),
  sheet: assistantProductSheetIntentSchema.nullable().optional(),
  inventory: inventoryIntentSchema.nullable().optional(),
  supplier: supplierIntentSchema.nullable().optional(),
}).strict();

const nullable = (type: string) => ({ type: [type, 'null'] });
const searchTextOutput = { ...nullable('string'), maxLength: 150 };
const taskProperties = {
  kind: { type: 'string', enum: assistantTaskKinds.filter(kind => kind !== 'find_inventory' && kind !== 'edit_inventory' && kind !== 'edit_supplier') }, query: searchTextOutput, target: searchTextOutput, client: searchTextOutput,
  reference: nullable('integer'), amount: nullable('number'), quantity: nullable('number'), unitCost: nullable('number'), date: nullable('string'),
  period: { type: ['string', 'null'], enum: ['hoy', 'semana', 'mes', null] }, pendingOnly: nullable('boolean'),
  lines: { type: ['array', 'null'], items: {
    type: 'object', additionalProperties: false, required: ['query', 'id', 'value'],
    properties: { query: searchTextOutput, id: nullable('integer'), value: nullable('number') },
  } },
};
export const assistantTaskOutput = { anyOf: [{ type: 'null' }, {
  type: 'object', additionalProperties: false, required: Object.keys(taskProperties), properties: { ...taskProperties,
    kind: { type: 'string', enum: assistantTaskKinds.filter(kind => !['find_quotes', 'draft_sale', 'edit_quote', 'edit_sale', 'convert_quote', 'product_sheet', 'find_inventory', 'edit_inventory', 'edit_supplier'].includes(kind)) },
  },
}] };

const documentLineProperties = {
  action: { type: 'string', enum: ['add', 'update', 'remove'] }, itemId: nullable('integer'), position: nullable('integer'), productId: nullable('integer'),
  query: nullable('string'), name: nullable('string'), quantity: nullable('number'), unitPrice: nullable('number'), unit: nullable('string'),
  brand: nullable('string'), origin: nullable('string'),
};
const clientProperties = Object.fromEntries(['name', 'phone', 'email', 'address', 'nit'].map(field => [field, nullable('string')]));
const documentProperties = {
  clientId: nullable('integer'),
  client: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: Object.keys(clientProperties), properties: clientProperties }] },
  notes: nullable('string'), date: nullable('string'), showNotes: nullable('boolean'), includeSeal: nullable('boolean'), includeSignature: nullable('boolean'),
  paymentMethod: { type: ['string', 'null'], enum: ['efectivo', 'qr', 'transferencia', 'por_pagar', null] }, initialPayment: nullable('number'),
  items: { type: ['array', 'null'], items: { type: 'object', additionalProperties: false, required: Object.keys(documentLineProperties), properties: documentLineProperties } },
};
export const assistantDocumentTaskOutput = { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false,
  required: [...Object.keys(taskProperties), 'document'], properties: { ...taskProperties,
    kind: { type: 'string', enum: assistantTaskKinds.filter(kind => !['product_sheet', 'find_inventory', 'edit_inventory', 'edit_supplier'].includes(kind)) },
    document: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: Object.keys(documentProperties), properties: documentProperties }] },
  } }] };
const sheetProperties = { source: { type: ['string', 'null'], enum: ['products', 'reception', null] }, receptionId: nullable('string'),
  includePrice: nullable('boolean'), price: nullable('number'), photo: { type: ['string', 'null'], enum: ['stored', 'attached', 'none', null] }, note: nullable('string') };
export const assistantProductSheetTaskOutput = { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false,
  required: [...Object.keys(taskProperties), 'document', 'sheet'], properties: { ...taskProperties,
    document: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: Object.keys(documentProperties), properties: documentProperties }] },
    sheet: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: Object.keys(sheetProperties), properties: sheetProperties }] },
  } }] };
export const assistantInventoryTaskOutput = { anyOf: [{ type: 'null' }, { ...assistantProductSheetTaskOutput.anyOf[1],
  required: [...Object.keys(taskProperties), 'document', 'sheet', 'inventory', 'supplier'], properties: {
    ...assistantProductSheetTaskOutput.anyOf[1].properties, kind: { type: 'string', enum: assistantTaskKinds.filter(kind => kind !== 'find_products' && kind !== 'change_prices') }, inventory: inventoryIntentOutput, supplier: supplierIntentOutput,
  },
}] };
export const assistantLegacyInventoryTaskOutput = { anyOf:[{type:'null'}, { ...assistantProductSheetTaskOutput.anyOf[1],
  required:[...Object.keys(taskProperties),'document','sheet','inventory'], properties:{...assistantProductSheetTaskOutput.anyOf[1].properties,
    kind:{type:'string',enum:assistantTaskKinds.filter(kind=>!['find_products','change_prices','edit_supplier'].includes(kind))}, inventory:inventoryIntentOutput } }] };
export const assistantProductSheetInstructions =
  'Puedes preparar fichas comerciales PDF con task=product_sheet y action=none, usando datos reales de productos guardados de la empresa. Una ficha comercial se genera para compartir; escanear/leer una ficha técnica para registrar un producto sigue usando action=product. ' +
  'Usa query para el nombre o código, reference para el #ID real de Artículos y sheet.receptionId solo para un UUID de Recepción conocido. sheet.source puede ser products (Artículos) o reception (Recepción); no son el mismo inventario ni Mi catálogo. Si no sabes cuál es, deja source=null y la app buscará coincidencias. No inventes IDs, medidas, características, fotos ni ventajas comerciales. ' +
  'sheet.includePrice controla mostrar el precio; sheet.price solo cambia el precio de ESA ficha si el usuario lo indicó, no el catálogo. Puede ser 0. sheet.photo=stored conserva la portada de Recepción; attached usa la foto enviada por el usuario y none no incluye foto. Si availableSheetPhoto coincide en source e id con el producto, puedes usar attached sin pedir que reenvíe la foto. ' +
  'sheet.note es solo una nota comercial que el usuario pidió expresamente. La app presentará la revisión y generará el PDF al confirmar. El usuario podrá ver el mismo PDF y pulsar Compartir para elegir WhatsApp y el destinatario. Nunca afirmes que mandaste un mensaje ni pidas integrar WhatsApp para compartir. ';
export const assistantDocumentTaskInstructions =
  'También puedes crear y editar cotizaciones y ventas. find_quotes busca por client/query o reference. draft_sale crea una venta, edit_quote y edit_sale modifican el documento #reference; convert_quote convierte la cotización #reference en venta. ' +
  'Usa document para estas tareas y para draft_quote. document.items describe las líneas: add añade un producto por productId o query (nombre/código del catálogo); name permite un nombre distinto solo para esa línea o un artículo manual con precio y unidad explícitos. quantity es cantidad y unitPrice precio unitario; no confundas total con precio. ' +
  'En update/remove, itemId es el ID de la línea DEL DOCUMENTO (distinto del productId); query refiere al nombre actual y position solo a un ordinal explícito del usuario. No inventes IDs. Para renombrar usa name, para marca brand y para procedencia origin. En remove no rellenes cambios de otros campos. ' +
  'Cambiar precios dentro de una propuesta o documento usa draft_quote/draft_sale o edit_quote/edit_sale según corresponda; change_prices solo cambia el catálogo general cuando el usuario lo pide expresamente. ' +
  'document.client modifica datos solo en ese documento; no cambia el cliente del catálogo. null significa no cambiar; usa cadena vacía solo si pide borrar un dato opcional o las notas. date debe ser una fecha real YYYY-MM-DD. ' +
  'Al crear, document.clientId puede seleccionar un cliente real por su #ID si hay nombres duplicados; nunca lo inventes. En ediciones, document.client cambia sus datos locales y no se reemplaza el vínculo del catálogo. ' +
  'Para ventas nuevas o convertir pide paymentMethod si no está claro: efectivo, qr, transferencia o por_pagar (crédito). initialPayment solo si expresa un abono inicial de crédito. En documentos guardados los abonos usan add_payment; no cambies ni elimines pagos con edit_sale. ' +
  'Si la última tarea está en review y aún no hay ID de documento guardado, una corrección como «mejor tres» modifica ESA propuesta: devuelve la tarea completa con sus demás datos conservados. Las ediciones de documentos guardados son parches: incluye SOLO campos solicitados, conserva los demás con null. ' +
  'Cuando la tarea esté completed y memory.lastTask.reference tenga un número, ese es el documento ya guardado: usa edit_quote/edit_sale con esa referencia para posteriores cambios, y consulta antes sus datos actuales. ' +
  'Una petición de consultar o revisar una propuesta no equivale a cambiar datos. No afirmes que se guardó algo antes de la confirmación. Si pide cancelar la propuesta usa cancelTask=true, action=none y task=null; en los demás casos cancelTask=false. ';

export const assistantTaskInstructions =
  'Para solicitudes sobre datos de la empresa, emite task; la app consulta y presenta los resultados o la revisión. Nunca inventes identificadores, montos, fechas, cantidades ni resultados. Usa null para datos no indicados. ' +
  'find_products: query contiene el tipo, nombre, código o características, vacío para todos. Para plurales usa un término singular si es natural. change_prices: query opcional, lines con identificador real o nombre y value igual al precio nuevo; amount solo si todos los seleccionados deben recibir el mismo precio, nunca lo apliques a todos los resultados sin que el usuario elija. ' +
  'draft_quote: client es el nombre; lines contiene identificador o nombre y value es la cantidad. find_sales: client o query es el nombre, pendingOnly indica saldo pendiente. add_payment: reference es el número # de venta y amount el monto, nunca deducido. delivery: reference es el número # de venta. ' +
  'receive_lot: query es el producto de Recepción, target el proveedor, quantity y unitCost son los datos del nuevo lote, date es YYYY-MM-DD solamente si fue explícita. Usa dashboard con period hoy, semana o mes. ' +
  'compare_catalog: query es el nombre del catálogo anterior y target el catálogo nuevo si ambos ya existen. Si hay PDF o Excel, conserva action=catalog y emite también compare_catalog para preparar la comparación del adjunto antes de guardarlo. ' +
  'Usa action=none para los demás tasks. Pide el dato faltante cuando la intención sea ambigua, y usa task=null en saludos, dudas y explicaciones generales. Escribe una frase breve y natural antes de la consulta o revisión.';
