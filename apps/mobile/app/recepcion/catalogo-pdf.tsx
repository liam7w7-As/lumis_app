import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { useReceptionCatalog } from '../../../recepcion/src/context/ReceptionCatalogProvider';
import { useReceptionSession } from '../../../recepcion/src/context/ReceptionSessionProvider';
import { CatalogPdfPreview } from '../../../recepcion/src/ui/CatalogPdfPreview';
import { factorFor, Notice, Page, Title } from '../../../recepcion/src/ui/ReceptionScreens';
import { useReceptionModule } from '../../src/receptionModule/ReceptionModuleProvider';

export default function ReceptionPdfRoute() {
  const { session } = useReceptionModule();
  const { snapshot } = useReceptionSession();
  const { ready, preview, setPreview } = useReceptionCatalog();
  const back = () => router.canGoBack() ? router.back() : router.replace('/recepcion/catalogo');
  useFocusEffect(useCallback(() => () => setPreview(null), [setPreview]));
  if (!snapshot || !session?.permissions.viewCosts) return null;
  const scale = factorFor(snapshot.user.textSize);
  if (!ready || !preview) return <Page>
    <Title title="Lista de productos" onBack={back} scale={scale} />
    <Notice message="Vuelve al catálogo y genera el PDF para abrirlo." scale={scale} />
  </Page>;
  return <CatalogPdfPreview document={preview} onBack={back} scale={scale} />;
}
