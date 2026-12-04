import { router } from 'expo-router';
import { useReceptionCatalog } from '../context/ReceptionCatalogProvider';
import { useReceptionSession } from '../context/ReceptionSessionProvider';
import { HomeScreen } from '../ui/ReceptionScreens';

export default function HomeRoute() {
  const { snapshot, refresh, logout } = useReceptionSession();
  const catalog = useReceptionCatalog();
  if (!snapshot) return null;
  const status = snapshot.status === 'offline' ? 'offline'
    : catalog.syncing ? 'syncing'
    : catalog.pendingCount || catalog.error ? 'pending' : snapshot.status;
  return <HomeScreen user={snapshot.user} status={status} syncError={catalog.error ?? snapshot.error}
    stats={catalog.ready ? { products: catalog.catalog.products.length,
      pendingArt: catalog.catalog.products.filter(product => !product.artDone).length } : undefined}
    onRefresh={async () => { await Promise.all([refresh(), catalog.refresh()]); }}
    onLogout={logout} onOpenSettings={() => router.push('/ajustes')}
    onOpenCatalog={() => router.push('/catalogo')}
    onOpenProductionCost={snapshot.user.role === 'admin' ? () => router.push('/produccion') : undefined}
    onCreateProduct={catalog.ready && snapshot.user.role === 'admin' ? () => router.push('/producto-formulario') : undefined}
    onOpenTeam={snapshot.user.role === 'admin' ? () => router.push('/equipo') : undefined} />;
}
