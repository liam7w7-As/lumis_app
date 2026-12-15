import { File, FileMode, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { SupplierCatalogScannedItem } from '../../../api/src/contracts/supplierCatalogScan';
import { createSupplierCatalogId } from '../supplierCatalog/ids';

/** Full draft identity participates in this non-secret, deterministic 128-bit hash. */
export function importRowId(id: string, page: number, row: number) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) || !Number.isInteger(page) || page < 1 || page > 20000 || !Number.isInteger(row) || row < 1 || row > 65535)
    throw new Error('La identidad de la página no es válida.');
  const input = id.toLowerCase() + ':' + page + ':' + row;
  let a = 1779033703, b = 3144134277, c = 1013904242, d = 2773480762;
  for (let index = 0; index < input.length; index++) {
    const value = input.charCodeAt(index);
    a = b ^ Math.imul(a ^ value, 597399067); b = c ^ Math.imul(b ^ value, 2869860233);
    c = d ^ Math.imul(c ^ value, 951274213); d = a ^ Math.imul(d ^ value, 2716044179);
  }
  a = Math.imul(c ^ (a >>> 18), 597399067); b = Math.imul(d ^ (b >>> 22), 2869860233);
  c = Math.imul(a ^ (c >>> 17), 951274213); d = Math.imul(b ^ (d >>> 19), 2716044179);
  const hex = [a ^ b ^ c ^ d, b ^ a, c ^ a, d ^ a].map(value => (value >>> 0).toString(16).padStart(8, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16), 'a' + hex.slice(17, 20), hex.slice(20)].join('-');
}
const cancelled = (signal: AbortSignal) => { if (signal.aborted) throw new Error('Lectura pausada.'); };
const unsupportedImage = () => new Error('No se pudieron leer las dimensiones de la imagen. Usa una copia JPEG, PNG o WebP más pequeña.');
const checkedBounds = (width: number, height: number) => {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width > 16384 || height > 16384 || width * height > 40000000)
    throw new Error('La imagen tiene demasiada resolución. Usa una copia de hasta 40 megapíxeles y 16384 píxeles por lado.');
  return { width, height };
};

/** Inspect bounded headers before invoking a native decoder, including embedded spreadsheet images. */
export function importImageBounds(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (start: number, size: number) => Array.from(bytes.subarray(start, start + size), value => String.fromCharCode(value)).join('');
  if (bytes.length >= 24 && text(0, 8) === '\x89PNG\r\n\x1a\n' && text(12, 4) === 'IHDR') return checkedBounds(view.getUint32(16), view.getUint32(20));
  if (bytes.length >= 12 && text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') {
    if (bytes.length >= 30 && text(12, 4) === 'VP8X') return checkedBounds(1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16), 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16));
    if (bytes.length >= 30 && text(12, 4) === 'VP8 ' && bytes[23] === 157 && bytes[24] === 1 && bytes[25] === 42) return checkedBounds(view.getUint16(26, true) & 16383, view.getUint16(28, true) & 16383);
    if (bytes.length >= 25 && text(12, 4) === 'VP8L' && bytes[20] === 47) return checkedBounds(1 + bytes[21] + ((bytes[22] & 63) << 8), 1 + (bytes[22] >> 6) + (bytes[23] << 2) + ((bytes[24] & 15) << 10));
  }
  if (bytes.length >= 12 && text(4, 4) === 'ftyp') {
    // ISO-BMFF HEIF/AVIF spatial extents. Reject when unavailable in the bounded header.
    let maximum = { width: 0, height: 0 };
    for (let index = 8; index + 16 <= bytes.length; index++) if (text(index, 4) === 'ispe' && view.getUint32(index - 4) >= 20) {
      const bounds = checkedBounds(view.getUint32(index + 8), view.getUint32(index + 12));
      if (bounds.width * bounds.height > maximum.width * maximum.height) maximum = bounds;
    }
    if (maximum.width) return maximum;
  }
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2, orientation = 1;
    while (offset + 3 < bytes.length) {
      if (bytes[offset++] !== 255) throw unsupportedImage();
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 217 || marker === 218) break;
      if (marker === 1 || marker >= 208 && marker <= 215) continue;
      if (offset + 2 > bytes.length) break;
      const size = view.getUint16(offset);
      if (size < 2 || offset + size > bytes.length) break;
      if (marker === 225 && text(offset + 2, 6) === 'Exif\0\0') {
        const base = offset + 8, little = text(base, 2) === 'II';
        if (base + 8 <= offset + size && (little || text(base, 2) === 'MM')) {
          const directory = base + view.getUint32(base + 4, little);
          if (directory >= base && directory + 2 <= offset + size) {
            const entries = Math.min(view.getUint16(directory, little), 128);
            for (let index = 0; index < entries; index++) {
              const entry = directory + 2 + index * 12;
              if (entry + 12 > offset + size) break;
              if (view.getUint16(entry, little) === 274 && view.getUint16(entry + 2, little) === 3 && view.getUint32(entry + 4, little) === 1) orientation = view.getUint16(entry + 8, little);
            }
          }
        }
      }
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && size >= 7) {
        const height = view.getUint16(offset + 3), width = view.getUint16(offset + 5);
        return orientation >= 5 && orientation <= 8 ? checkedBounds(height, width) : checkedBounds(width, height);
      }
      offset += size;
    }
  }
  throw unsupportedImage();
}
function localImageBounds(uri: string) {
  const file = new File(uri);
  if (!file.size || file.size > 20000000) throw new Error('La imagen debe pesar entre 1 byte y 20 MB.');
  const reader = file.open(FileMode.ReadOnly);
  try { return importImageBounds(reader.readBytes(Math.min(file.size, 512000))); }
  finally { reader.close(); }
}
export async function imageJpeg(uri: string, signal: AbortSignal, thumbnail = false,
  crop?: { box: NonNullable<SupplierCatalogScannedItem['imageBox']>; width: number; height: number }) {
  cancelled(signal);
  let bounds = localImageBounds(uri);
  const context = ImageManipulator.manipulate(uri);
  try {
    if (crop) {
      const { box } = crop, { width, height } = bounds;
      if (![box.left, box.top, box.width, box.height].every(Number.isFinite) || box.left < 0 || box.top < 0 || box.width <= 0 || box.height <= 0 || box.left + box.width > 1.001 || box.top + box.height > 1.001) throw new Error('No se pudo delimitar la foto de este producto.');
      const x = Math.floor(box.left * width), y = Math.floor(box.top * height);
      bounds = { width: Math.max(1, Math.min(width - x, Math.floor(box.width * width))), height: Math.max(1, Math.min(height - y, Math.floor(box.height * height))) };
      context.crop({ originX: x, originY: y, ...bounds });
    }
    const maxWidth = thumbnail ? 480 : 1600, maxHeight = thumbnail ? 480 : 2400;
    const ratio = Math.min(1, maxWidth / bounds.width, maxHeight / bounds.height);
    if (ratio < 1) context.resize({ width: Math.max(1, Math.floor(bounds.width * ratio)), height: Math.max(1, Math.floor(bounds.height * ratio)) });
    const rendered = await context.renderAsync();
    try {
      const limit = thumbnail ? 150000 : 2000000;
      for (const compress of [.75, .5, .28]) {
        cancelled(signal);
        const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress, base64: true });
        try {
          cancelled(signal);
          if (saved.base64 && saved.base64.length <= Math.floor(limit / 3) * 4)
            return { base64: saved.base64, width: saved.width, height: saved.height };
        } finally { try { new File(saved.uri).delete(); } catch { /* Only this generated image is removed. */ } }
      }
      throw new Error(thumbnail ? 'La miniatura supera 150 KB.' : 'La imagen supera 2 MB después de optimizarla.');
    } finally { rendered.release(); }
  } finally { context.release(); }
}
export async function bytesThumbnail(bytes: Uint8Array, signal: AbortSignal) {
  cancelled(signal); importImageBounds(bytes);
  const file = new File(Paths.cache, 'assistant-image-' + createSupplierCatalogId());
  file.create();
  try { file.write(bytes); return (await imageJpeg(file.uri, signal, true)).base64; }
  finally { try { file.delete(); } catch { /* Generated temporary file. */ } }
}
