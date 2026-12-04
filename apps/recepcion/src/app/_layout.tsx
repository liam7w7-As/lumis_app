import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useFonts } from 'expo-font';
import Ionicons from '@expo/vector-icons/Ionicons';
import { MotionProvider, useReducedMotion } from '../../../mobile/src/context/MotionContext';
import { colors } from '../ui/designTokens';
import { ReceptionCatalogProvider } from '../context/ReceptionCatalogProvider';
import { ReceptionSessionProvider, useReceptionSession } from '../context/ReceptionSessionProvider';
import { ReceptionVoiceProvider } from '../context/ReceptionVoiceProvider';

function Navigator() {
  const { loading, snapshot } = useReceptionSession();
  const reducedMotion = useReducedMotion();
  if (loading) return (
    <View style={styles.loading}>
      <ActivityIndicator accessibilityLabel="Abriendo Lumis Recepción" size="large" color={colors.accent} />
    </View>
  );
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background },
      animation: reducedMotion ? 'none' : 'fade_from_bottom', animationDuration: 280 }}>
      <Stack.Protected guard={!snapshot}>
        <Stack.Screen name="index" options={{ animation: reducedMotion ? 'none' : 'fade' }} />
      </Stack.Protected>
      <Stack.Protected guard={!!snapshot}>
        <Stack.Screen name="inicio" options={{ animation: reducedMotion ? 'none' : 'fade' }} />
        <Stack.Screen name="ajustes" />
        <Stack.Screen name="catalogo" />
        <Stack.Screen name="producto/[id]" />
      </Stack.Protected>
      <Stack.Protected guard={snapshot?.user.role === 'admin'}>
        <Stack.Screen name="equipo" />
        <Stack.Screen name="catalogo-pdf" />
        <Stack.Screen name="producto-formulario" options={{ gestureEnabled: false }} />
        <Stack.Screen name="producto-lote" options={{ gestureEnabled: false }} />
        <Stack.Screen name="produccion" options={{ gestureEnabled: false }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    'Poppins-Regular': require('../../assets/fonts/Poppins-Regular.ttf'),
    'Poppins-Medium': require('../../assets/fonts/Poppins-Medium.ttf'),
    'Poppins-SemiBold': require('../../assets/fonts/Poppins-SemiBold.ttf'),
    'Poppins-Bold': require('../../assets/fonts/Poppins-Bold.ttf'),
    ...Ionicons.font,
  });
  if (!fontsLoaded && !fontError) return <View style={styles.loading}>
    <ActivityIndicator color={colors.accent} accessibilityLabel="Preparando Recepción" />
  </View>;
  return (
    <MotionProvider><ReceptionSessionProvider>
      <StatusBar style="dark" />
      <ReceptionVoiceProvider><ReceptionCatalogProvider><Navigator /></ReceptionCatalogProvider></ReceptionVoiceProvider>
    </ReceptionSessionProvider></MotionProvider>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
});
