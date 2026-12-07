import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { printToFileAsync } from 'expo-print';
import { localCatalogDay } from './catalogDate';
import { saveCatalogFile } from './catalogFiles';
import type { CatalogExportOptions } from './catalogFilters';
import { buildCatalogPdfHtml } from './catalogPdfHtml';
import type { CatalogProduct, CatalogSnapshot } from './catalogTypes';
import type { ReceptionUser } from './types';

export { loadPdfViewerAssets as prepareCatalogPdfViewer } from '../../../mobile/src/lib/pdfViewerAssets';

export interface CatalogPdfDocument {
  uri: string;
  base64: string;
  name: string;
  missingPhotos: number;
}

export interface CatalogPdfInput {
  catalog: CatalogSnapshot;
  products: readonly CatalogProduct[];
  options: CatalogExportOptions;
  role: ReceptionUser['role'];
  businessName: string;
  primaryColor?: string;
  logoDataUri?: string | null;
  currency?: string;
  filterSummary: string;
  loadPhoto(productId: string, version: string): Promise<string | null>;
}

function cleanup(entry: File | Directory) {
  try { if (entry.exists) entry.delete(); } catch { /* El sistema puede haber retirado el temporal. */ }
}

async function makeThumbnail(base64: string, folder: Directory) {
  const input = new File(folder, 'foto-original.jpg');
  input.create({ overwrite: true });
  try {
    input.write(base64, { encoding: 'base64' });
    const context = ImageManipulator.manipulate(input.uri);
    try {
      const original = await context.renderAsync();
      let image = original;
      try {
        const { width, height } = original;
        if (Math.max(width, height) > 220) {
          context.resize(width >= height ? { width: 220 } : { height: 220 });
          image = await context.renderAsync();
        }
        const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: .66, base64: true });
        cleanup(new File(result.uri));
        return result.base64;
      } finally {
        if (image !== original) image.release();
        original.release();
      }
    } finally { context.release(); }
  } finally { cleanup(input); }
}

function pruneExports(root: Directory) {
  const expiry = Date.now() - 24 * 60 * 60 * 1000;
  if (!root.exists) return;
  for (const entry of root.list()) {
    if (entry instanceof Directory && /^[a-z0-9]+-[a-z0-9]+$/.test(entry.name) &&
      (entry.info().modificationTime ?? Date.now()) < expiry) cleanup(entry);
  }
}

export async function generateCatalogPdf(input: CatalogPdfInput): Promise<CatalogPdfDocument> {
  if (input.role !== 'admin') throw new Error('Solo el administrador puede exportar el catálogo.');
  if (!input.products.length) throw new Error('No hay productos para exportar.');
  const root = new Directory(Paths.cache, 'recepcion-catalog-pdfs');
  try { pruneExports(root); } catch { /* Una limpieza fallida no impide exportar. */ }
  const folder = new Directory(root, `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
  folder.create({ intermediates: true });
  const date = localCatalogDay();
  const name = `lista-productos-${date}.pdf`;
  const photos = new Map<string, string>();
  let original: File | undefined;

  try {
    if (input.options.withPhoto) {
      for (const product of input.products) {
        try {
          const photo = await input.loadPhoto(product.id, product.photoVersion);
          if (!photo) continue;
          // La miniatura conserva la proporción y mantiene el PDF ligero al exportar catálogos grandes.
          const thumbnail = await makeThumbnail(photo, folder);
          if (thumbnail) photos.set(product.id, thumbnail);
        } catch { /* Se informa el total de fotos no disponibles en el PDF. */ }
      }
    }
    const { html, missingPhotos } = buildCatalogPdfHtml({ ...input, photos, date });
    const result = await printToFileAsync({ html, base64: true, width: 595, height: 842,
      margins: { top: 0, right: 0, bottom: 0, left: 0 } });
    original = new File(result.uri);
    if (!result.base64?.startsWith('JVBERi0')) throw new Error('No se pudo generar el PDF del catálogo.');
    const file = new File(folder, name);
    // El archivo temporal de Print puede quedar fuera del directorio accesible en Expo Go.
    file.create();
    file.write(result.base64, { encoding: 'base64' });
    return { uri: file.uri, base64: result.base64, name, missingPhotos };
  } catch (error) {
    cleanup(folder);
    throw error;
  } finally {
    if (original) cleanup(original);
  }
}

export async function shareCatalogPdf(document: CatalogPdfDocument) {
  const file = new File(document.uri);
  if (!file.exists) throw new Error('Este PDF temporal ya no está disponible. Genera el PDF otra vez.');
  return saveCatalogFile(file, 'application/pdf');
}
