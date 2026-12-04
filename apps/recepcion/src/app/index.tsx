import { useReceptionSession } from '../context/ReceptionSessionProvider';
import { LoginScreen } from '../ui/ReceptionScreens';

export default function LoginRoute() {
  const { login, online, notice } = useReceptionSession();
  return <LoginScreen onLogin={login} online={online} notice={notice} />;
}
