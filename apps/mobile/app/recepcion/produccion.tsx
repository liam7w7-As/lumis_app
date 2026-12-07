import { router } from 'expo-router';
import { useReceptionCatalog } from '../../../recepcion/src/context/ReceptionCatalogProvider';
import { useReceptionSession } from '../../../recepcion/src/context/ReceptionSessionProvider';
import { createCatalogId } from '../../../recepcion/src/lib/catalogId';
import { catalogUnits } from '../../../recepcion/src/lib/catalogUnits';
import { CatalogProductState } from '../../../recepcion/src/ui/CatalogProductState';
import { ProductionCostScreen } from '../../../recepcion/src/ui/ProductionCostScreen';
import { useReceptionModule } from '../../src/receptionModule/ReceptionModuleProvider';

export default function ReceptionProductionRoute() {
  const { session } = useReceptionModule();
  const { snapshot } = useReceptionSession();
  const { catalog, ready, syncing, error, enqueue, addUnit } = useReceptionCatalog();
  const back = () => router.canGoBack() ? router.back() : router.replace('/recepcion');
  if (!snapshot || !session?.permissions.viewCosts) return null;
  if (!ready) return <CatalogProductState loading={syncing || !error} error={error} onBack={back} />;
  return <ProductionCostScreen user={snapshot.user} products={catalog.products} lots={catalog.lots}
    costings={catalog.costings ?? []} units={catalogUnits(catalog)} onAddUnit={addUnit} onBack={back}
    onSave={async costing => { await enqueue({ id: createCatalogId(), kind: 'save-costing', costing }); }} />;
}
