import { router } from 'expo-router';
import { useReceptionCatalog } from '../context/ReceptionCatalogProvider';
import { useReceptionSession } from '../context/ReceptionSessionProvider';
import { createCatalogId } from '../lib/catalogId';
import { catalogUnits } from '../lib/catalogUnits';
import { CatalogProductState } from '../ui/CatalogProductState';
import { ProductionCostScreen } from '../ui/ProductionCostScreen';

export default function ProductionCostRoute() {
  const { snapshot } = useReceptionSession();
  const { catalog, ready, syncing, error, enqueue, addUnit } = useReceptionCatalog();
  const back = () => router.canGoBack() ? router.back() : router.replace('/inicio');
  if (snapshot?.user.role !== 'admin') return null;
  if (!ready) return <CatalogProductState loading={syncing || !error} error={error} onBack={back} />;
  return <ProductionCostScreen user={snapshot.user} products={catalog.products} lots={catalog.lots}
    costings={catalog.costings ?? []} units={catalogUnits(catalog)} onAddUnit={addUnit} onBack={back}
    onSave={async costing => { await enqueue({ id: createCatalogId(), kind: 'save-costing', costing }); }} />;
}
