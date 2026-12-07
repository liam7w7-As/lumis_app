import { router } from 'expo-router';
import { useReceptionSession } from '../../../recepcion/src/context/ReceptionSessionProvider';
import { SettingsScreen } from '../../../recepcion/src/ui/ReceptionScreens';

export default function ReceptionPreferencesRoute() {
  const { snapshot, changeTextSize } = useReceptionSession();
  if (!snapshot) return null;
  return <SettingsScreen user={snapshot.user} onChangeTextSize={changeTextSize}
    onBack={() => router.canGoBack() ? router.back() : router.replace('/recepcion')} />;
}
