import { router } from 'expo-router';
import { useReceptionCatalog } from '../../../recepcion/src/context/ReceptionCatalogProvider';
import { useReceptionSession } from '../../../recepcion/src/context/ReceptionSessionProvider';
import { HomeScreen } from '../../../recepcion/src/ui/ReceptionScreens';
import { useReceptionModule } from '../../src/receptionModule/ReceptionModuleProvider';

export default function ReceptionHomeRoute() {
  const { session } = useReceptionModule();
  const { snapshot, refresh } = useReceptionSession();
  const catalog = useReceptionCatalog();
  if (!snapshot || !session) return null;
  const status = snapshot.status === 'offline' ? 'offline' : catalog.syncing ? 'syncing'
    : catalog.pendingCount || catalog.error ? 'pending' : snapshot.status;
  return <HomeScreen user={snapshot.user} status={status} syncError={catalog.error ?? snapshot.error}
    stats={catalog.ready ? { products: catalog.catalog.products.length,
      pendingArt: catalog.catalog.products.filter(product => !product.artDone).length } : undefined}
    onRefresh={async () => { await Promise.all([refresh(), catalog.refresh()]); }}
    onLogout={() => router.canGoBack() ? router.back() : router.replace('/dashboard')}
    onOpenSettings={() => router.push('/recepcion/ajustes')}
    onOpenCatalog={() => router.push('/recepcion/catalogo')}
    onOpenProductionCost={session.permissions.viewCosts ? () => router.push('/recepcion/produccion') : undefined}
    onCreateProduct={catalog.ready && session.permissions.writeCatalog ? () => router.push('/recepcion/producto-formulario') : undefined}
    onOpenTeam={session.permissions.manageAccess ? () => router.push('/settings') : undefined} />;
}
