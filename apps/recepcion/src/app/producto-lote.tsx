import { router, useLocalSearchParams } from 'expo-router';
import { useReceptionCatalog } from '../context/ReceptionCatalogProvider';
import { useReceptionSession } from '../context/ReceptionSessionProvider';
import { CatalogProductState } from '../ui/CatalogProductState';
import { LotFormScreen } from '../ui/CatalogScreens';

export default function CatalogLotRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { snapshot } = useReceptionSession();
  const { catalog, ready, syncing, error, enqueue } = useReceptionCatalog();
  const product = catalog.products.find(item => item.id === id);
  const back = () => {
    if (router.canGoBack()) router.back();
    else if (product) router.replace({ pathname: '/producto/[id]', params: { id: product.id } });
    else router.replace('/catalogo');
  };

  if (snapshot?.user.role !== 'admin') return null;
  if (!product) return <CatalogProductState loading={(!ready || syncing) && !error} error={error} onBack={back} />;

  return <LotFormScreen key={product.id} user={snapshot.user} product={product} suppliers={catalog.suppliers}
    onBack={back} onSave={async operation => { await enqueue(operation); back(); }} />;
}
