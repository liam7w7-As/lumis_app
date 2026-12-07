import { RequireAuth } from '../src/components/AuthGuard';
import { MyCatalogScreen } from '../src/screens/MyCatalogScreen';

export default function MyCatalogRoute() {
  return <RequireAuth><MyCatalogScreen /></RequireAuth>;
}
