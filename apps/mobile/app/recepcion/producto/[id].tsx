import { router, useLocalSearchParams } from 'expo-router';
import { useReceptionCatalog } from '../../../../recepcion/src/context/ReceptionCatalogProvider';
import { useReceptionSession } from '../../../../recepcion/src/context/ReceptionSessionProvider';
import { createCatalogId } from '../../../../recepcion/src/lib/catalogId';
import { renderCatalogPhoto } from '../../../../recepcion/src/ui/CatalogPhoto';
import { CatalogProductState } from '../../../../recepcion/src/ui/CatalogProductState';
import { CatalogDetailScreen } from '../../../../recepcion/src/ui/CatalogScreens';
import { useReceptionModule } from '../../../src/receptionModule/ReceptionModuleProvider';

export default function ReceptionProductRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useReceptionModule();
  const { snapshot, online } = useReceptionSession();
  const { catalog, ready, syncing, error, pendingCount, enqueue, loadPhoto } = useReceptionCatalog();
  const product = catalog.products.find(item => item.id === id);
  const back = () => router.canGoBack() ? router.back() : router.replace('/recepcion/catalogo');
  if (!snapshot || !session) return null;
  if (!product) return <CatalogProductState loading={(!ready || syncing) && !error} error={error} onBack={back} />;
  const statusNotice = pendingCount > 0 ? online ? 'Hay cambios del catálogo pendientes de sincronizar.'
    : 'Sin conexión. Los cambios guardados se enviarán al volver internet.' : undefined;
  return <CatalogDetailScreen key={product.id} user={snapshot.user} product={product}
    category={catalog.categories.find(category => category.id === product.categoryId)}
    lots={catalog.lots} suppliers={catalog.suppliers} renderPhoto={renderCatalogPhoto} statusNotice={error || statusNotice}
    onBack={back} loadPhoto={loadPhoto} onSupplierChange={session.permissions.writeCatalog ? enqueue : undefined}
    onSetArt={session.permissions.markArt ? done => enqueue({ id: createCatalogId(), kind: 'set-art', productId: product.id, done }) : undefined}
    onEdit={session.permissions.writeCatalog ? () => router.push({ pathname: '/recepcion/producto-formulario', params: { id } }) : undefined}
    onAddLot={session.permissions.writeCatalog ? () => router.push({ pathname: '/recepcion/producto-lote', params: { id } }) : undefined} />;
}
