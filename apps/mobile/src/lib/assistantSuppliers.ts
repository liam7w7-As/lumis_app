import type { AssistantSupplierIntent } from '../../../api/src/contracts/assistantSupplier';
import type { CatalogSupplier, CatalogLot } from '../../../recepcion/src/lib/catalogTypes';
import type { AssistantRead, AssistantBusinessResult } from './assistantBusiness';

export async function prepareAssistantSupplier(intent: AssistantSupplierIntent | null | undefined, read: AssistantRead, createId: () => string): Promise<AssistantBusinessResult> {
  if (!intent) return { message: '¿Quieres corregir los datos de un proveedor o cambiar el proveedor de un lote?' };
  const query = intent.target === 'lot' ? intent.lotId || intent.productQuery || intent.supplierQuery : intent.supplierId || intent.supplierQuery;
  const { data } = await read<{ suppliers: CatalogSupplier[]; lots: (CatalogLot & { productName: string; supplierName: string })[]; more: boolean }>(
    '/api/assistant/tasks/reception-suppliers?query=' + encodeURIComponent(query || ''));
  const key = (s: string) => s.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (intent.target === 'details') {
    const exact = data.suppliers.filter(s => s.id === intent.supplierId || intent.supplierQuery && key(s.name) === key(intent.supplierQuery));
    const found = exact.length ? exact : data.suppliers;
    if (found.length !== 1 || !exact.length && data.more) return { message: found.length ? '¿Qué proveedor quieres editar? Indica el nombre completo o su ID.' : 'No encontré ese proveedor en Recepción.', lines: found.map(s => `${s.name} · ${s.id}`) };
    const expected = found[0], supplier = { ...expected };
    const fields = ['name','phone','nit','address','contact'] as const;
    for (const field of fields) if (intent[field] != null) supplier[field] = intent[field]!.trim();
    if (!supplier.name) return { message: 'El proveedor necesita un nombre.' };
    const changes = fields.filter(f => expected[f] !== supplier[f]);
    if (!changes.length) return { message: 'Dime qué dato quieres cambiar de ' + supplier.name + '.' };
    return { message: 'Revisa los datos del proveedor. El cambio se aplicará a todos sus lotes vinculados.',
      lines: changes.map(f => `${({name:'Nombre',phone:'Teléfono',nit:'NIT',address:'Dirección',contact:'Contacto'})[f]}: ${expected[f] || 'Sin dato'} → ${supplier[f] || 'Sin dato'}`),
      write: { kind: 'edit_supplier', operation: { id:createId(), kind:'edit-supplier', supplier, expected } } };
  }
  const lots = intent.lotId ? data.lots.filter(l => l.id === intent.lotId) : data.lots;
  if (lots.length !== 1 || !intent.lotId && data.more) return { message: 'Indica el lote que quieres reasignar por su fecha y producto o su ID.',
    lines: lots.map(l => `${l.productName} · ${l.receivedOn} · ${l.supplierName} · lote ${l.id}`) };
  const lot = lots[0];
  if (!intent.newSupplierId && !intent.newSupplierName) return { message: '¿A qué proveedor asignamos el lote de ' + lot.productName + '?' };
  const { data: candidates } = await read<{ suppliers: CatalogSupplier[]; more: boolean }>('/api/assistant/tasks/reception-suppliers?query=' + encodeURIComponent(intent.newSupplierId || intent.newSupplierName || ''));
  const found = candidates.suppliers.filter(s => s.id === intent.newSupplierId || intent.newSupplierName && key(s.name) === key(intent.newSupplierName));
  if (found.length > 1 || !found.length && candidates.more || intent.newSupplierId && !found.length) return { message: 'Indica el ID exacto del nuevo proveedor.' };
  const existing = found[0];
  const supplier = existing ?? { id:createId(), name:intent.newSupplierName!.trim(), phone:'',nit:'',address:'',contact:'' };
  if (supplier.id === lot.supplierId) return { message: 'Ese lote ya pertenece a ' + supplier.name + '.' };
  return { message: 'Revisa el proveedor del lote. Cantidad, costo y PPP se conservarán.',
    lines:[`${lot.productName} · ${lot.receivedOn}`, `${lot.supplierName} → ${supplier.name}${existing ? '' : ' (nuevo proveedor)'}`],
    write:{ kind:'edit_supplier', operation:{ id:createId(), kind:'change-lot-supplier', lotId:lot.id, previousSupplierId:lot.supplierId, supplierId:supplier.id, ...(!existing ? { supplier } : {}) } } };
}
