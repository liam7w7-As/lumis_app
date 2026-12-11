import { router, useLocalSearchParams } from 'expo-router';
import { useReceptionCatalog } from '../../../recepcion/src/context/ReceptionCatalogProvider';
import { useReceptionSession } from '../../../recepcion/src/context/ReceptionSessionProvider';
import { catalogUnits } from '../../../recepcion/src/lib/catalogUnits';
import { pickCatalogPhoto, pickCatalogPhotos } from '../../../recepcion/src/lib/catalogPhoto';
import { renderCatalogPhoto } from '../../../recepcion/src/ui/CatalogPhoto';
import { CatalogProductState } from '../../../recepcion/src/ui/CatalogProductState';
import { ProductFormScreen } from '../../../recepcion/src/ui/CatalogScreens';
import { useReceptionHost } from '../../../recepcion/src/ui/ReceptionHost';
import { useReceptionModule } from '../../src/receptionModule/ReceptionModuleProvider';

export default function ReceptionProductFormRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { session } = useReceptionModule();
  const host = useReceptionHost();
  const { snapshot, online } = useReceptionSession();
  const { catalog, ready, syncing, error, enqueue, addUnit, loadPhoto } = useReceptionCatalog();
  const product = catalog.products.find(item => item.id === id);
  const back = () => router.canGoBack() ? router.back() : router.replace('/recepcion/catalogo');
  if (!snapshot || !session?.permissions.writeCatalog) return null;
  if (!ready || (id && !product)) return <CatalogProductState loading={(!ready || syncing) && !error} error={error} onBack={back} />;
  return <ProductFormScreen key={id ?? 'new'} user={snapshot.user} product={product}
    units={catalogUnits(catalog)} onAddUnit={addUnit} suppliers={catalog.suppliers} categories={catalog.categories}
    renderPhoto={renderCatalogPhoto} loadPhoto={loadPhoto} onPickPhoto={pickCatalogPhoto} onPickPhotos={pickCatalogPhotos} online={online}
    onReadSheet={async (photo, scanId, signal) => {
      if (!online || !session.permissions.scan || !host.readSheet) throw new Error('El escaneo de fichas necesita conexión y un cupo disponible. Puedes registrar el producto a mano.');
      return host.readSheet(photo, scanId, signal);
    }} onBack={back} onSave={enqueue} onSaved={savedId => {
      if (product && router.canGoBack()) router.back();
      else router.replace({ pathname: '/recepcion/producto/[id]', params: { id: savedId } });
    }} />;
}
