import { assertAssistantBeta } from './assistantBeta';
import { getRecepcionCatalog } from './recepcionCatalog';
import { authorizeReceptionCatalog, catalogUser, resolveReceptionMembership } from './receptionModule';
import { ApiError } from '../middlewares/errorHandler';

export async function searchReceptionSuppliers(actor: { userId: number; businessId: number }, query: string) {
  const account = await assertAssistantBeta(actor.userId, actor.businessId);
  if (account.role !== 'admin') throw new ApiError(403, 'Solo el administrador puede editar proveedores.');
  const member = await resolveReceptionMembership(actor.userId, actor.businessId);
  const catalog = await getRecepcionCatalog(catalogUser(member), connection => authorizeReceptionCatalog(connection,
    actor.userId, actor.businessId, member.member.id).then(catalogUser));
  const key = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const q = key(query);
  const terms = q.split(/\s+/).filter(term => term && !['lote','lotes','de','del','el','la','producto','proveedor','recepcion','recibido'].includes(term));
  const matchesQuery = (values: (string | undefined)[]) => terms.every(term => key(values.join(' ')).includes(term));
  const products = new Map(catalog.products.map(p => [p.id, p.name]));
  const suppliers = new Map(catalog.suppliers.map(s => [s.id, s]));
  const lots = catalog.lots.filter(l => matchesQuery([l.id, l.receivedOn, products.get(l.productId), suppliers.get(l.supplierId)?.name]));
  const matches = catalog.suppliers.filter(s => matchesQuery([s.id,s.name,s.nit,s.phone]) || lots.some(l => l.supplierId === s.id));
  return { suppliers: matches.slice(0, 20), lots: lots.slice(0, 20).map(l => ({ ...l, productName: products.get(l.productId) ?? '', supplierName: suppliers.get(l.supplierId)?.name ?? '' })),
    more: matches.length > 20 || lots.length > 20 };
}
