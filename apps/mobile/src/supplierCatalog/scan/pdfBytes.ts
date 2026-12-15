/** Bounded bridge payload; no full-file base64 string is kept in JS memory. */
export const CATALOG_PDF_RANGE_BYTES = 262144;
export function encodePdfBytes(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const groups: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1] ?? 0, c = bytes[i + 2] ?? 0;
    groups.push(alphabet[a >> 2] + alphabet[(a & 3) << 4 | b >> 4] +
      (i + 1 < bytes.length ? alphabet[(b & 15) << 2 | c >> 6] : '=') +
      (i + 2 < bytes.length ? alphabet[c & 63] : '='));
  }
  return groups.join('');
}
