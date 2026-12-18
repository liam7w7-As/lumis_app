import { router, useLocalSearchParams } from 'expo-router';
import { useReceptionCatalog } from '../../context/ReceptionCatalogProvider';
import { useReceptionSession } from '../../context/ReceptionSessionProvider';
import { createCatalogId } from '../../lib/catalogId';
import { renderCatalogPhoto } from '../../ui/CatalogPhoto';
import { CatalogProductState } from '../../ui/CatalogProductState';
import { CatalogDetailScreen } from '../../ui/CatalogScreens';

export default function CatalogProductRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { snapshot, online } = useReceptionSession();
  const { catalog, ready, syncing, error, pendingCount, enqueue, loadPhoto } = useReceptionCatalog();
  const product = catalog.products.find(item => item.id === id);
  const back = () => router.canGoBack() ? router.back() : router.replace('/catalogo');
  if (!snapshot) return null;
  if (!product) return <CatalogProductState loading={(!ready || syncing) && !error} error={error} onBack={back} />;

  const admin = snapshot.user.role === 'admin';
  const statusNotice = pendingCount > 0
    ? online ? 'Hay cambios del catálogo pendientes de sincronizar.'
      : 'Sin conexión. Los cambios guardados se enviarán al volver internet.'
    : undefined;
  return <CatalogDetailScreen key={product.id} user={snapshot.user} product={product}
    category={catalog.categories.find(category => category.id === product.categoryId)}
    lots={catalog.lots} suppliers={catalog.suppliers} renderPhoto={renderCatalogPhoto} statusNotice={statusNotice} onBack={back} onSupplierChange={admin ? enqueue : undefined}
    loadPhoto={loadPhoto} onSetArt={done => enqueue({ id: createCatalogId(), kind: 'set-art', productId: product.id, done })}
    onEdit={admin ? () => router.push({ pathname: '/producto-formulario', params: { id } }) : undefined}
    onAddLot={admin ? () => router.push({ pathname: '/producto-lote', params: { id } }) : undefined} />;
}
