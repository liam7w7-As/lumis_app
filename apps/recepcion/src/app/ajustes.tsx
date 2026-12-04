import { router } from 'expo-router';
import { useReceptionSession } from '../context/ReceptionSessionProvider';
import { SettingsScreen } from '../ui/ReceptionScreens';

export default function SettingsRoute() {
  const { snapshot, changeTextSize } = useReceptionSession();
  if (!snapshot) return null;
  return <SettingsScreen user={snapshot.user} onChangeTextSize={changeTextSize} onBack={() => router.back()} />;
}
