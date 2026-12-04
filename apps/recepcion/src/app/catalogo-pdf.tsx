import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { useReceptionCatalog } from '../context/ReceptionCatalogProvider';
import { useReceptionSession } from '../context/ReceptionSessionProvider';
import { CatalogPdfPreview } from '../ui/CatalogPdfPreview';
import { factorFor, Notice, Page, Title } from '../ui/ReceptionScreens';

export default function CatalogPdfRoute() {
  const { snapshot } = useReceptionSession();
  const { ready, preview, setPreview } = useReceptionCatalog();
  const back = () => router.canGoBack() ? router.back() : router.replace('/catalogo');
  useFocusEffect(useCallback(() => () => setPreview(null), [setPreview]));

  if (snapshot?.user.role !== 'admin') return null;
  const scale = factorFor(snapshot.user.textSize);
  if (!ready || !preview) return <Page>
    <Title title="Lista de productos" onBack={back} scale={scale} />
    <Notice message="Vuelve al catálogo y genera el PDF para abrirlo." scale={scale} />
  </Page>;

  return <CatalogPdfPreview document={preview} onBack={back} scale={scale} />;
}
