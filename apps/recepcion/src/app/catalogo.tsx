import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useReceptionCatalog } from '../context/ReceptionCatalogProvider';
import { useReceptionSession } from '../context/ReceptionSessionProvider';
import type { CatalogExport } from '../lib/catalogFilters';
import { generateCatalogPdf, prepareCatalogPdfViewer, shareCatalogPdf } from '../lib/catalogPdfFile';
import { renderCatalogPhoto } from '../ui/CatalogPhoto';
import { CatalogListScreen } from '../ui/CatalogScreens';

export default function CatalogRoute() {
  const { snapshot, online } = useReceptionSession();
  const { catalog, ready, syncing, pendingCount, error, refresh, loadPhoto, setPreview } = useReceptionCatalog();
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const available = useRef(false);
  const mayExport = ready && snapshot?.user.role === 'admin';

  useEffect(() => {
    available.current = mayExport;
    return () => { available.current = false; };
  }, [mayExport]);
  useEffect(() => {
    if (online && mayExport) void prepareCatalogPdfViewer().catch(() => {});
  }, [mayExport, online]);

  if (!snapshot) return null;
  const user = snapshot.user;
  const exportCatalog: CatalogExport = async (products, options, action, filterSummary) => {
    if (!available.current) return false;
    setExportFeedback(null);
    const document = await generateCatalogPdf({ catalog, products, options, filterSummary, role: user.role,
      businessName: user.businessName, loadPhoto });
    if (!available.current) return false;
    if (action === 'preview') {
      setPreview(document);
      router.push('/catalogo-pdf');
      return true;
    }
    const saved = await shareCatalogPdf(document);
    if (saved && available.current) {
      const message = Platform.OS === 'android' ? 'PDF guardado.' : 'PDF preparado.';
      setExportFeedback(document.missingPhotos > 0
        ? `${message} ${document.missingPhotos === 1 ? 'Una foto no estaba disponible.' : `${document.missingPhotos} fotos no estaban disponibles.`}`
        : message);
    }
    return saved;
  };

  return <CatalogListScreen user={user} catalog={catalog} online={online}
    loading={(!ready && !error) || (syncing && catalog.products.length === 0)}
    pending={pendingCount} syncing={syncing} error={error}
    renderPhoto={renderCatalogPhoto} onRefresh={() => { void refresh(); }}
    onBack={() => router.canGoBack() ? router.back() : router.replace('/inicio')}
    onCreate={mayExport ? () => router.push('/producto-formulario') : undefined}
    onExport={mayExport ? exportCatalog : undefined} exportFeedback={exportFeedback}
    onOpen={id => router.push({ pathname: '/producto/[id]', params: { id } })} />;
}
