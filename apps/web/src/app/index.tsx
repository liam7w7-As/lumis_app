import { Redirect } from 'expo-router';
import { useSession } from '../context/SessionContext';
import { Loading } from '../components/AppElements';
export default function Index() {
  const { state } = useSession();
  if (state.status === 'loading') return <Loading message="Abriendo Lumis…" />;
  return <Redirect href={state.user ? '/dashboard' : '/login'} />;
}
