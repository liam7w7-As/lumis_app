import { Stack } from 'expo-router';
import { RequireAuth } from '../../src/components/AuthGuard';
import { useStackMotion } from '../../src/hooks/useStackMotion';
import { IntegratedReceptionProvider } from '../../src/receptionModule/IntegratedReceptionProvider';
import { useReceptionModule } from '../../src/receptionModule/ReceptionModuleProvider';

function ReceptionStack() {
  const { session } = useReceptionModule();
  const screenOptions = useStackMotion();
  return <Stack screenOptions={screenOptions}>
    <Stack.Screen name="index" />
    <Stack.Screen name="ajustes" />
    <Stack.Screen name="catalogo" />
    <Stack.Screen name="producto/[id]" />
    <Stack.Protected guard={!!session?.permissions.viewCosts}>
      <Stack.Screen name="catalogo-pdf" />
      <Stack.Screen name="produccion" options={{ gestureEnabled: false }} />
    </Stack.Protected>
    <Stack.Protected guard={!!session?.permissions.writeCatalog}>
      <Stack.Screen name="producto-formulario" options={{ gestureEnabled: false }} />
      <Stack.Screen name="producto-lote" options={{ gestureEnabled: false }} />
    </Stack.Protected>
  </Stack>;
}

export default function ReceptionLayout() {
  return <RequireAuth><IntegratedReceptionProvider><ReceptionStack /></IntegratedReceptionProvider></RequireAuth>;
}
