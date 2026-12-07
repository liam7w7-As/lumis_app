import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useReceptionCatalog } from '../../../recepcion/src/context/ReceptionCatalogProvider';
import { useReceptionSession } from '../../../recepcion/src/context/ReceptionSessionProvider';
import type { CatalogExport } from '../../../recepcion/src/lib/catalogFilters';
import { generateCatalogPdf, prepareCatalogPdfViewer, shareCatalogPdf } from '../../../recepcion/src/lib/catalogPdfFile';
import { renderCatalogPhoto } from '../../../recepcion/src/ui/CatalogPhoto';
import { CatalogListScreen } from '../../../recepcion/src/ui/CatalogScreens';
import { useReceptionHost } from '../../../recepcion/src/ui/ReceptionHost';
import { useReceptionModule } from '../../src/receptionModule/ReceptionModuleProvider';

export default function ReceptionCatalogRoute() {
  const { session } = useReceptionModule();
  const host = useReceptionHost();
  const { snapshot, online } = useReceptionSession();
  const { catalog, ready, syncing, pendingCount, error, refresh, loadPhoto, setPreview } = useReceptionCatalog();
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const available = useRef(false);
  const mayExport = ready && !!session?.permissions.viewCosts;
  useEffect(() => { available.current = mayExport; return () => { available.current = false; }; }, [mayExport]);
  useEffect(() => { if (online && mayExport) void prepareCatalogPdfViewer().catch(() => {}); }, [mayExport, online]);
  if (!snapshot || !session) return null;
  const exportCatalog: CatalogExport = async (products, options, action, filterSummary) => {
    if (!available.current) return false;
    setExportFeedback(null);
    const document = await generateCatalogPdf({ catalog, products, options, filterSummary, role: snapshot.user.role,
      businessName: session.business.nombre, primaryColor: host.colors.accent,
      logoDataUri: host.logoUri, currency: session.business.moneda, loadPhoto });
    if (!available.current) return false;
    if (action === 'preview') { setPreview(document); router.push('/recepcion/catalogo-pdf'); return true; }
    const saved = await shareCatalogPdf(document);
    if (saved && available.current) {
      const message = Platform.OS === 'android' ? 'PDF guardado.' : 'PDF preparado.';
      setExportFeedback(document.missingPhotos > 0
        ? `${message} ${document.missingPhotos === 1 ? 'Una foto no estaba disponible.' : `${document.missingPhotos} fotos no estaban disponibles.`}` : message);
    }
    return saved;
  };
  return <CatalogListScreen user={snapshot.user} catalog={catalog} online={online}
    loading={(!ready && !error) || (syncing && catalog.products.length === 0)}
    pending={pendingCount} syncing={syncing} error={error} renderPhoto={renderCatalogPhoto}
    onRefresh={() => { void refresh(); }}
    onBack={() => router.canGoBack() ? router.back() : router.replace('/recepcion')}
    onCreate={ready && session.permissions.writeCatalog ? () => router.push('/recepcion/producto-formulario') : undefined}
    onExport={mayExport ? exportCatalog : undefined} exportFeedback={exportFeedback}
    onOpen={id => router.push({ pathname: '/recepcion/producto/[id]', params: { id } })} />;
}
