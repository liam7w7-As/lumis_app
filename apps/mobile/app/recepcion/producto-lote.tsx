import { router, useLocalSearchParams } from 'expo-router';
import { useReceptionCatalog } from '../../../recepcion/src/context/ReceptionCatalogProvider';
import { useReceptionSession } from '../../../recepcion/src/context/ReceptionSessionProvider';
import { CatalogProductState } from '../../../recepcion/src/ui/CatalogProductState';
import { LotFormScreen } from '../../../recepcion/src/ui/CatalogScreens';
import { useReceptionModule } from '../../src/receptionModule/ReceptionModuleProvider';

export default function ReceptionLotRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { session } = useReceptionModule();
  const { snapshot } = useReceptionSession();
  const { catalog, ready, syncing, error, enqueue } = useReceptionCatalog();
  const product = catalog.products.find(item => item.id === id);
  const back = () => router.canGoBack() ? router.back() : product
    ? router.replace({ pathname: '/recepcion/producto/[id]', params: { id: product.id } }) : router.replace('/recepcion/catalogo');
  if (!snapshot || !session?.permissions.writeCatalog) return null;
  if (!product) return <CatalogProductState loading={(!ready || syncing) && !error} error={error} onBack={back} />;
  return <LotFormScreen key={product.id} user={snapshot.user} product={product} suppliers={catalog.suppliers}
    onBack={back} onSave={async operation => { await enqueue(operation); back(); }} />;
}
