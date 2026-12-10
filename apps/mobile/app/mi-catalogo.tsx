import { useLocalSearchParams } from 'expo-router';
import { RequireAuth } from '../src/components/AuthGuard';
import { MyCatalogScreen } from '../src/screens/MyCatalogScreen';

export default function MyCatalogRoute() {
  const { catalogId } = useLocalSearchParams<{ catalogId?: string }>();
  return <RequireAuth><MyCatalogScreen initialCatalogId={typeof catalogId === 'string' ? catalogId : undefined} /></RequireAuth>;
}
