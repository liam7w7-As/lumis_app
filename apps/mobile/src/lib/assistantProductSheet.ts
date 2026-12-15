import type { AssistantTask } from '../../../api/src/contracts/assistantChat';
import type { ProductSheetCandidate, ProductSheetProposal, ProductSheetResponse } from '../../../api/src/contracts/assistantProductSheet';
import type { AssistantBusinessResult, AssistantRead, AssistantReference } from './assistantBusiness';

export type SheetPhotoContext = { source?: ProductSheetCandidate['source']; id?: string; base64?: string };
const endpoint = '/api/assistant/tasks';
export const productSheetPath = (source: ProductSheetCandidate['source'], id: string) =>
  endpoint + '/product-sheet?' + new URLSearchParams({ source, id });
const sourceName = (source: ProductSheetCandidate['source']) => source === 'products' ? 'Artículos' : 'Recepción';
const key = (text: string) => text.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export async function prepareAssistantProductSheet(task: AssistantTask, read: AssistantRead, selected: AssistantReference[], photo?: SheetPhotoContext): Promise<AssistantBusinessResult> {
  const options = task.sheet ?? {};
  if (options.source === 'products' && options.receptionId || options.source === 'reception' && task.reference)
    return { message: 'Confirma si el producto es de Artículos o de Recepción para usar la ficha correcta.' };
  let source = options.source ?? undefined;
  let id = options.receptionId ?? (task.reference ? String(task.reference) : undefined);
  if (options.receptionId) source = 'reception';
  else if (task.reference) source = 'products';
  if (!id && !task.query && selected.length === 1 && source !== 'reception') { source = 'products'; id = String(selected[0].id); }
  if (!id) {
    if (!task.query) return { message: '¿De qué producto hacemos la ficha? Indica el nombre o selecciona un artículo de la búsqueda.' };
    const query = new URLSearchParams({ search: task.query });
    if (source) query.set('source', source);
    const { data } = await read<{ candidates: ProductSheetCandidate[]; truncated: boolean }>(endpoint + '/sheet-products?' + query);
    const exact = data.candidates.filter(product => key(product.name) === key(task.query!));
    const matches = exact.length ? exact : data.candidates;
    if (data.truncated || matches.length !== 1) return {
      message: matches.length ? 'Hay varias coincidencias. Dime el nombre completo y si es de Artículos o Recepción.' : 'No encontré ese producto. Primero regístralo o indica su nombre tal como aparece en la app.',
      lines: matches.slice(0, 8).map(product => `${sourceName(product.source)} · ${product.name}${product.source === 'products' ? ' · #' + product.id : ''}`),
    };
    source = matches[0].source; id = matches[0].id;
  }
  if (!source) return { message: 'Indica si el producto pertenece a Artículos o a Recepción.' };
  const { data } = await read<ProductSheetResponse>(productSheetPath(source, id));
  const { product } = data;
  if (options.price != null && (!Number.isFinite(options.price) || options.price < 0 || options.price > 9999999999.99 || Number(options.price.toFixed(2)) !== options.price))
    return { message: 'Indica un precio válido para la ficha, con hasta dos decimales.' };
  const price = options.price ?? product.price;
  const includePrice = options.includePrice ?? (price !== null);
  if (includePrice && price === null) return { message: 'El precio no está disponible para tu cuenta. Indica un precio para esta ficha o pídela sin precio.' };
  const linkedPhoto = photo && (photo.id === undefined || photo.source === source && photo.id === id);
  const photoSource = options.photo ?? (product.photoCount ? 'stored' : linkedPhoto ? 'attached' : 'none');
  if (photoSource === 'stored' && !product.photoCount) return { message: 'Este artículo no tiene fotos guardadas. Adjunta una imagen al chat o pídeme la ficha sin foto.' };
  if (photoSource === 'attached' && !linkedPhoto) return { message: 'Adjunta y envía la foto que quieres usar para este producto.' };
  const sheet: ProductSheetProposal = { ...data, price, includePrice, photo: photoSource, note: options.note?.trim() ?? '' };
  return { message: `Ficha comercial · ${product.name}`, sheet,
    lines: [sourceName(source), ...product.attributes.slice(0, 5).map(field => `${field.label}: ${field.value}`),
      includePrice ? 'Con precio de venta' + (options.price == null ? ' guardado.' : ' indicado solo para esta ficha.') : 'Sin precio de venta.',
      photoSource === 'stored' ? source === 'reception' ? 'Con la portada y las fotos guardadas de Recepción.' : 'Con la foto guardada del artículo.' : photoSource === 'attached' ? 'Con la foto adjunta al chat.' : 'Sin foto del producto.',
      ...(sheet.note ? ['Nota: ' + sheet.note] : []),
    ] };
}
