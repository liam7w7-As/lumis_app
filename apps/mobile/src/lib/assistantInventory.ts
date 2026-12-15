import type { AssistantTask } from '../../../api/src/contracts/assistantChat';
import { assistantInventoryLabels, type AssistantInventoryChange, type AssistantInventoryPage, type AssistantInventoryPatch } from '../../../api/src/contracts/assistantInventory';
import type { AssistantBusinessResult, AssistantRead } from './assistantBusiness';

const labels: Record<keyof AssistantInventoryPatch, string> = {
  name: 'Nombre', description: 'Descripción', unit: 'Unidad', code: 'Código', brand: 'Marca', origin: 'Procedencia',
  salePrice: 'Precio de venta', supplierPrice: 'Precio del proveedor', coverIndex: 'Portada', useAttachedCover: 'Portada',
};
const price = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 9999999999.99 && Number(value.toFixed(2)) === value;

export async function prepareAssistantInventoryTask(task: AssistantTask, options: {
  read: AssistantRead; admin: boolean; money(value: number): string; page: number; photoBase64?: string;
}): Promise<AssistantBusinessResult> {
  const { read, admin, page } = options;
  const lookup = async (source: string, query = '', catalog = '', ids: string[] = []) => {
    const params = new URLSearchParams({ source, query, catalog, page: String(ids.length ? 1 : page) });
    if (ids.length) params.set('ids', ids.join(','));
    return (await read<AssistantInventoryPage>('/api/assistant/tasks/inventory?' + params)).data;
  };
  const intent = task.inventory ?? {};
  if (task.kind === 'find_inventory' || !intent.edits?.length) {
    const found = await lookup(intent.source ?? 'all', intent.query ?? task.query ?? '', intent.catalog ?? '');
    const groups = found.groups.filter(group => group.available && group.total);
    const ambiguous = !intent.source && groups.length > 1;
    return { message: ambiguous ? '¿De qué listado quieres los productos: ' + groups.map(group => assistantInventoryLabels[group.source]).join(', ') + '?'
      : found.products.length ? 'Productos de ' + groups.map(group => assistantInventoryLabels[group.source]).join(', ') + ' · página ' + page + '.'
        : 'No encontré coincidencias en esos listados. Prueba con parte del nombre, código o proveedor.',
      inventoryProducts: ambiguous ? [] : found.products, more: !ambiguous && found.more,
      lines: ambiguous ? groups.map(group => `${assistantInventoryLabels[group.source]} · ${group.total} productos`) : undefined };
  }
  if (!admin) return { message: 'Solo el administrador puede editar productos y precios.' };
  if (intent.edits.length > 16) return { message: 'Podemos revisar hasta 16 productos por cambio. Indica el primer grupo.' };
  if (new Set(intent.edits.map(edit => edit.source + ':' + edit.id)).size !== intent.edits.length) return { message: 'Un producto aparece más de una vez. Indica un solo cambio por producto.' };
  const bySource = new Map<string, string[]>();
  for (const edit of intent.edits) bySource.set(edit.source, [...(bySource.get(edit.source) ?? []), edit.id]);
  const pages = await Promise.all([...bySource].map(([source, ids]) => lookup(source, '', '', ids)));
  const currentProducts = new Map(pages.flatMap(page => page.products).map(row => [row.source + ':' + row.id, row]));
  const changes: AssistantInventoryChange[] = [], lines: string[] = [];
  let coverPreview: AssistantBusinessResult['coverPreview'];
  const coverPreviews: NonNullable<AssistantBusinessResult['coverPreviews']> = [];
  for (const edit of intent.edits) {
    const current = currentProducts.get(edit.source + ':' + edit.id);
    if (!current) return { message: 'Ese producto no está disponible en el listado indicado. Vuelve a buscarlo antes de editar.' };
    const patch = Object.fromEntries(Object.entries(edit.patch).filter(([key, value]) => value !== null && value !== undefined && !(key === 'useAttachedCover' && !value))) as AssistantInventoryPatch;
    if (!Object.keys(patch).length) return { message: 'Indica qué dato de «' + current.name + '» quieres cambiar y su nuevo valor.' };
    const money = (value: number) => current.currency + ' ' + value.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (edit.source !== 'supplier_catalog' && patch.supplierPrice !== undefined) return { message: 'El precio del proveedor se modifica en Mi catálogo. En Recepción los costos se registran por lote.' };
    if (edit.source === 'reception' && [patch.code, patch.brand, patch.origin].some(value => value !== undefined)) return { message: 'Código, marca y procedencia se editan en Artículos o Mi catálogo; este producto es de Recepción.' };
    if (edit.source !== 'reception' && (patch.coverIndex !== undefined || patch.useAttachedCover)) return { message: 'La portada se elige en la galería de un producto de Recepción.' };
    if (patch.salePrice !== undefined && !price(patch.salePrice) || patch.supplierPrice !== undefined && !price(patch.supplierPrice))
      return { message: 'Indica un precio válido con hasta dos decimales.' };
    if (patch.name !== undefined && !patch.name.trim() || patch.unit !== undefined && !patch.unit.trim()) return { message: 'El nombre y la unidad no pueden quedar vacíos.' };
    if (patch.useAttachedCover && patch.coverIndex !== undefined) return { message: 'Elige entre la imagen adjunta o una de las fotos guardadas para la portada.' };
    if (patch.useAttachedCover && !options.photoBase64) return { message: 'Adjunta y envía la foto que quieres usar de portada de «' + current.name + '».' };
    if (patch.coverIndex !== undefined && (!Number.isInteger(patch.coverIndex) || patch.coverIndex < 0 || patch.coverIndex >= current.photoCount))
      return { message: `«${current.name}» tiene ${current.photoCount} fotos. Indica una de esas fotos o adjunta la nueva portada.` };
    const before: Record<string, unknown> = current;
    const changed = Object.fromEntries(Object.entries(patch).filter(([key, value]) => key === 'useAttachedCover' || key === 'coverIndex' ? key === 'useAttachedCover' || value !== 0 : before[key] !== value)) as AssistantInventoryPatch;
    if (!Object.keys(changed).length) continue;
    lines.push(`${assistantInventoryLabels[edit.source]}${current.containerName ? ' · ' + current.containerName : ''} · ${current.name}`);
    for (const [key, value] of Object.entries(changed)) {
      if (key === 'useAttachedCover') lines.push('Portada: imagen adjunta · ' + (current.photoCount < 6
        ? 'la portada actual pasa a la galería y se conservan las demás fotos.' : 'se reemplaza la portada actual y se conservan las otras cinco fotos.'));
      else if (key === 'coverIndex') lines.push('Portada: foto ' + (Number(value) + 1) + ' · se conservan todas las fotos.');
      else if (key === 'salePrice' || key === 'supplierPrice') lines.push(`${labels[key]}: ${typeof before[key] === 'number' ? money(before[key] as number) : 'sin precio'} → ${money(value as number)}`);
      else lines.push(`${labels[key as keyof AssistantInventoryPatch]}: ${String(before[key] || 'vacío')} → ${String(value || 'vacío')}`);
    }
    if (changed.useAttachedCover || changed.coverIndex !== undefined) {
      const path = '/api/modules/recepcion/catalog/products/' + encodeURIComponent(edit.id) + '/photo';
      const beforePhoto = await read<{ base64: string }>(path);
      const after = changed.useAttachedCover ? options.photoBase64! : (await read<{ base64: string }>(path + '?index=' + changed.coverIndex)).data.base64;
      coverPreview = { name: current.name, before: 'data:image/jpeg;base64,' + beforePhoto.data.base64, after: 'data:image/jpeg;base64,' + after };
      coverPreviews.push(coverPreview);
    }
    changes.push({ source: edit.source, id: edit.id, version: current.version, patch: changed,
      ...(changed.useAttachedCover ? { photoBase64: options.photoBase64 } : {}) });
  }
  return changes.length ? { message: 'Revisa los cambios antes de guardarlos.', lines, coverPreview, ...(coverPreviews.length > 1 ? { coverPreviews } : {}), write: { kind: 'edit_inventory', changes } }
    : { message: 'Los productos ya tienen esos datos. No hay cambios para guardar.' };
}
