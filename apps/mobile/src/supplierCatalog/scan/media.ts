import { Directory, File, FileMode, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as Crypto from 'expo-crypto';

export const CATALOG_MEDIA_LIMITS = { pdfBytes: 20_000_000, imageBytes: 2_000_000, pages: 50, width: 1800, height: 2600 } as const;
const PRIVATE_FOLDER = 'supplier-catalog-media';
export interface CatalogImage { uri: string; name: string; width: number; height: number; fingerprint: string }
const generatedName = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:pdf|jpg)$/i;
function cancelled(signal?: AbortSignal) {
  if (signal?.aborted) { const error = new Error('La selección se canceló.'); error.name = 'AbortError'; throw error; }
}
function folder() {
  const directory = new Directory(Paths.document, PRIVATE_FOLDER);
  directory.create({ idempotent: true, intermediates: true });
  return directory;
}
function output(extension: 'pdf' | 'jpg') { return new File(folder(), Crypto.randomUUID() + '.' + extension); }
function byteCount(base64: string) { return base64.length * 3 / 4 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0); }
export function validCatalogJpeg(base64: unknown): base64 is string {
  return typeof base64 === 'string' && base64.length >= 8 && base64.length <= Math.ceil(CATALOG_MEDIA_LIMITS.imageBytes / 3) * 4
    && base64.length % 4 === 0 && /^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(base64) && byteCount(base64) <= CATALOG_MEDIA_LIMITS.imageBytes;
}
export function isCatalogMediaUri(uri: unknown): uri is string {
  if (typeof uri !== 'string') return false;
  const base = new Directory(Paths.document, PRIVATE_FOLDER).uri.replace(/\/$/, '') + '/';
  if (!uri.startsWith(base)) return false;
  return generatedName.test(uri.slice(base.length));
}
/** Only our UUID files are removable; never the selected content:// or a user file. */
export function removeCatalogMedia(uri: string): void {
  if (!isCatalogMediaUri(uri)) return;
  try { const file = new File(uri); if (file.exists) file.delete(); } catch { /* Already absent or temporarily unavailable. */ }
}
function removeTemporary(uri: string) {
  const cache = Paths.cache.uri.replace(/\/$/, '') + '/';
  if (!uri.startsWith(cache) || /(?:^|\/)\.\.(?:\/|$)|%2e|%2f|%5c/i.test(uri)) return;
  try { const file = new File(uri); if (file.exists) file.delete(); } catch { /* A cache file may already be evicted. */ }
}

/** Bounded copy also works with the single content URI permission granted by Android's picker. */
export async function selectCatalogPdf(signal?: AbortSignal, attachment?: DocumentPicker.DocumentPickerAsset): Promise<{ uri: string; name: string; fingerprint?: string } | null> {
  cancelled(signal);
  let asset = attachment;
  if (!asset) {
    const picked = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'application/octet-stream'],
      copyToCacheDirectory: Platform.OS !== 'android', multiple: false });
    if (picked.canceled) { cancelled(signal); return null; }
    asset = picked.assets[0];
  }
  let destination: File | null = null;
  let reader: ReturnType<File['open']> | null = null, writer: ReturnType<File['open']> | null = null;
  try {
    cancelled(signal);
    if (!asset || !/\.pdf$/i.test(asset.name) || asset.mimeType && !['application/pdf', 'application/octet-stream'].includes(asset.mimeType.toLowerCase().split(';')[0])) {
      throw new Error('Selecciona un documento PDF.');
    }
    if ((asset.size ?? 0) > CATALOG_MEDIA_LIMITS.pdfBytes) throw new Error('El PDF supera 20 MB. Divide el catálogo antes de importarlo.');
    const source = new File(asset.uri);
    destination = output('pdf');
    if (source.size > CATALOG_MEDIA_LIMITS.pdfBytes) throw new Error('El PDF supera 20 MB. Divide el catálogo antes de importarlo.');
    reader = source.open(FileMode.ReadOnly); destination.create(); writer = destination.open(FileMode.WriteOnly);
    let total = 0;
    while (true) {
      cancelled(signal);
      const bytes = reader.readBytes(256 * 1024);
      if (!bytes.length) break;
      if (!total) {
        const header = Array.from(bytes.subarray(0, 1024), byte => String.fromCharCode(byte)).join('');
        if (!/%PDF-\d\.\d/.test(header)) throw new Error('El archivo elegido no contiene un PDF válido.');
      }
      total += bytes.length;
      if (total > CATALOG_MEDIA_LIMITS.pdfBytes) throw new Error('El PDF supera 20 MB. Divide el catálogo antes de importarlo.');
      writer.writeBytes(bytes);
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
    if (!total) throw new Error('El PDF está vacío.');
    cancelled(signal);
    const fingerprint = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, await destination.base64());
    cancelled(signal);
    return { uri: destination.uri, name: asset.name.slice(0, 180), fingerprint };
  } catch (cause) {
    if (destination) removeCatalogMedia(destination.uri);
    if (cause instanceof Error) throw cause;
    throw new Error('No se pudo guardar una copia del PDF en este teléfono. Selecciónalo de nuevo.');
  } finally {
    try { reader?.close(); } catch { /* Ensure both handles close independently. */ }
    try { writer?.close(); } catch { /* Ensure both handles close independently. */ }
    if (Platform.OS !== 'android' && asset) removeTemporary(asset.uri);
  }
}

export async function persistCatalogPage(base64: string, signal?: AbortSignal): Promise<string> {
  cancelled(signal);
  if (!validCatalogJpeg(base64)) throw new Error('La página no contiene una imagen JPEG válida de hasta 2 MB.');
  const destination = output('jpg');
  try {
    destination.create(); destination.write(base64, { encoding: 'base64' });
    cancelled(signal);
    return destination.uri;
  } catch (cause) { removeCatalogMedia(destination.uri); throw cause; }
}

async function optimizeImage(photo: ImagePicker.ImagePickerAsset, signal?: AbortSignal): Promise<CatalogImage> {
  cancelled(signal);
  if (!Number.isFinite(photo.width) || !Number.isFinite(photo.height) || photo.width <= 0 || photo.height <= 0 || photo.width * photo.height > 80_000_000) {
    throw new Error('La imagen tiene un tamaño no compatible. Elige una foto de menor resolución.');
  }
  if ((photo.fileSize ?? 0) > CATALOG_MEDIA_LIMITS.pdfBytes) throw new Error('La imagen supera 20 MB. Elige una versión más pequeña.');
  const context = ImageManipulator.manipulate(photo.uri);
  let savedUri: string | null = null;
  try {
    const scale = Math.min(1, CATALOG_MEDIA_LIMITS.width / photo.width, CATALOG_MEDIA_LIMITS.height / photo.height);
    for (const reduction of [1, 0.75, 0.5]) {
      cancelled(signal);
      context.reset().resize({ width: Math.max(1, Math.floor(photo.width * scale * reduction)), height: Math.max(1, Math.floor(photo.height * scale * reduction)) });
      const image = await context.renderAsync();
      try {
        for (const quality of [0.82, 0.65, 0.45]) {
          cancelled(signal);
          const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: quality, base64: true });
          try {
            cancelled(signal);
            if (result.base64 && validCatalogJpeg(result.base64)) {
              const fingerprint = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, result.base64);
              cancelled(signal);
              savedUri = await persistCatalogPage(result.base64, signal);
              return { uri: savedUri, name: (photo.fileName?.replace(/\.[^.]+$/, '') || 'Foto del catálogo').slice(0, 170) + '.jpg', width: result.width, height: result.height, fingerprint };
            }
          } finally { removeTemporary(result.uri); }
        }
      } finally { image.release(); }
    }
    throw new Error('No se pudo reducir la imagen a 2 MB. Elige una foto más pequeña.');
  } catch (cause) {
    if (savedUri) removeCatalogMedia(savedUri);
    throw cause;
  } finally { context.release(); }
}

export async function selectCatalogImages(source: 'camera' | 'library', signal?: AbortSignal): Promise<CatalogImage[]> {
  cancelled(signal);
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    cancelled(signal);
    if (!permission.granted) throw new Error('Permite el acceso a la cámara o selecciona las fotos desde la galería.');
  }
  const result = source === 'camera'
    ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 1 })
    : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, allowsMultipleSelection: true,
      orderedSelection: true, selectionLimit: CATALOG_MEDIA_LIMITS.pages, quality: 1 });
  cancelled(signal);
  if (result.canceled) return [];
  if (!result.assets?.length) throw new Error('No se encontró ninguna imagen seleccionada.');
  if (result.assets.length > CATALOG_MEDIA_LIMITS.pages) throw new Error('Selecciona hasta 50 imágenes por catálogo.');
  const outputImages: CatalogImage[] = [];
  try {
    for (const photo of result.assets) {
      const optimized = await optimizeImage(photo, signal);
      outputImages.push(optimized);
    }
    cancelled(signal);
    return outputImages;
  } catch (cause) { outputImages.forEach(image => removeCatalogMedia(image.uri)); throw cause; }
}
