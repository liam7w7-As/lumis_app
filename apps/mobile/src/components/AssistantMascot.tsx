import { Image } from 'react-native';

/** Lumis-only companion. Decorative inside buttons that already have an accessible label. */
export function AssistantMascot({ size = 44 }: { size?: number }) {
  return <Image source={require('../../assets/brand/lumis-assistant.webp')} resizeMode="contain"
    accessible={false} style={{ width: size, height: size }} />;
}
