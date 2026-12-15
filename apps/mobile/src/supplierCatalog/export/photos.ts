import type { SupplierCatalogItem } from '../../../../api/src/contracts/supplierCatalog';

/** Keep photo allocation bounded even for a 2000-product list. Never silently export stale/missing pictures. */
export async function loadCatalogExportPhotos(items: readonly SupplierCatalogItem[], read: (path: string) => Promise<{ base64: string; version: string }>, active: () => boolean) {
  const photos = new Map<string, string>();
  let bytes = 0;
  const candidates = items.filter(item => item.photoVersion);
  for (let start = 0; start < candidates.length; start += 4) {
    if (!active()) throw Error('Se canceló la preparación del catálogo.');
    await Promise.all(candidates.slice(start, start + 4).map(async item => {
      const photo = await read('/api/product-media/supplier_catalog/' + encodeURIComponent(item.id));
      if (photo.version !== item.photoVersion) throw Error('Una foto cambió. Actualiza el catálogo antes de generar su PDF.');
      if (photo.base64.length > 200000 || !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(photo.base64)) throw Error('No se pudo leer una imagen del catálogo. Vuelve a intentar.');
      bytes += photo.base64.length;
      if (bytes > 12_000_000) throw Error('Hay demasiadas imágenes para un solo PDF. Selecciona una parte del catálogo para exportarla.');
      photos.set(item.id, 'data:image/jpeg;base64,' + photo.base64);
    }));
  }
  return photos;
}
