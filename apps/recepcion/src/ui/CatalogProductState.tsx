import { ActivityIndicator } from 'react-native';
import { Notice, Page, Title } from './ReceptionScreens';
import { useReceptionHost } from './ReceptionHost';

export function CatalogProductState({ loading, error, onBack }: {
  loading: boolean;
  error: string | null;
  onBack(): void;
}) {
  const { colors } = useReceptionHost();
  return <Page>
    <Title title="Producto" onBack={onBack} />
    {loading ? <ActivityIndicator color={colors.accent} accessibilityLabel="Cargando producto" /> :
      <Notice message={error ?? 'Este producto no está disponible en el catálogo del dispositivo.'} />}
  </Page>;
}
