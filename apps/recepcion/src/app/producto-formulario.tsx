import { router, useLocalSearchParams } from 'expo-router';
import { catalogUnits } from '../lib/catalogUnits';
import { useReceptionCatalog } from '../context/ReceptionCatalogProvider';
import { useReceptionSession } from '../context/ReceptionSessionProvider';
import { pickCatalogPhoto, pickCatalogPhotos } from '../lib/catalogPhoto';
import { receptionApi } from '../lib/api';
import { renderCatalogPhoto } from '../ui/CatalogPhoto';
import { CatalogProductState } from '../ui/CatalogProductState';
import { ProductFormScreen } from '../ui/CatalogScreens';

export default function CatalogProductFormRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { snapshot, token, online } = useReceptionSession();
  const { catalog, ready, syncing, error, enqueue, addUnit, loadPhoto } = useReceptionCatalog();
  const product = catalog.products.find(item => item.id === id);
  const back = () => router.canGoBack() ? router.back() : router.replace('/catalogo');
  if (snapshot?.user.role !== 'admin') return null;
  if (!ready || (id && !product)) {
    return <CatalogProductState loading={(!ready || syncing) && !error} error={error} onBack={back} />;
  }

  return <ProductFormScreen key={id ?? 'new'} user={snapshot.user} product={product}
    units={catalogUnits(catalog)} onAddUnit={addUnit}
    suppliers={catalog.suppliers} categories={catalog.categories} renderPhoto={renderCatalogPhoto}
    online={online} onReadSheet={(photo, scanId, signal) => {
      if (!token || !online) throw new Error('El escaneo de fichas necesita conexión a internet. Puedes registrar el producto a mano.');
      return receptionApi.readSheet(token, photo, scanId, signal);
    }} loadPhoto={loadPhoto} onPickPhoto={pickCatalogPhoto} onPickPhotos={pickCatalogPhotos} onBack={back} onSave={enqueue} onSaved={savedId => {
      if (product && router.canGoBack()) router.back();
      else router.replace({ pathname: '/producto/[id]', params: { id: savedId } });
    }} />;
}
