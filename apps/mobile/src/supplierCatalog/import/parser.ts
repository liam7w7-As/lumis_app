import { unzipSync, strFromU8 } from 'fflate/browser';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { SUPPLIER_CATALOG_LIMITS } from '../../../../api/src/contracts/supplierCatalog';

export interface ImportImage { rowNumber: number; bytes: Uint8Array; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' }
export interface ImportSheet { id: string; name: string; rows: string[][]; rowNumbers: number[]; images?: ImportImage[] }
export interface ImportWorkbook { type: 'csv' | 'xlsx'; sheets: ImportSheet[]; delimiter?: string; warnings?: string[] }
export type CsvDelimiter = ',' | ';' | '\t';
const MAX_COLUMNS = 128;
const MAX_EXPANDED_BYTES = 20_000_000;
const MAX_XML_BYTES = 10_000_000;
const ROW_LIMIT = SUPPLIER_CATALOG_LIMITS.importRows + 20;
const fail = (message: string): never => { throw new Error(message); };

function boundedRows(rows: string[][], numbers: number[]): ImportSheet {
  const useful: string[][] = [], rowNumbers: number[] = [];
  rows.forEach((row, index) => {
    if (!row.some(cell => cell.trim())) return;
    if (row.length > MAX_COLUMNS) fail('El archivo tiene más de 128 columnas. Conserva solo las columnas del catálogo.');
    useful.push(row); rowNumbers.push(numbers[index]);
  });
  if (useful.length > ROW_LIMIT) fail('El archivo tiene demasiadas filas. Importa hasta 2000 artículos por archivo.');
  return { id: 'csv', name: 'Archivo CSV', rows: useful, rowNumbers };
}

/** RFC-style quoting: escaped quotes and embedded newlines remain literal cell data. */
export function readCsv(text: string, delimiter: CsvDelimiter): ImportSheet {
  if (text.includes('\0')) fail('El CSV contiene datos binarios. Guarda el archivo como CSV UTF-8.');
  const rows: string[][] = [], numbers: number[] = [];
  let row: string[] = [], value = '', quoted = false, closed = false, line = 1, startLine = 1;
  const cell = () => { row.push(value); value = ''; closed = false; if (row.length > MAX_COLUMNS) fail('El CSV supera las 128 columnas. Revisa el separador seleccionado.'); };
  const endRow = () => { cell();
    if (row.some(item => item.trim())) { rows.push(row); numbers.push(startLine); }
    row = []; startLine = line + 1;
    if (rows.length > ROW_LIMIT) fail('El CSV tiene demasiadas filas. Importa hasta 2000 artículos por archivo.'); };
  const input = text.replace(/^\uFEFF/, '');
  for (let index = 0; index < input.length; index++) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') { value += '"'; index++; }
      else if (character === '"') { quoted = false; closed = true; }
      else { value += character; if (character === '\n') line++; }
    } else if (character === '"') {
      if (value.length || closed) fail(`Hay comillas sin escapar en la fila ${line}. Revisa el CSV.`);
      quoted = true;
    } else if (character === delimiter) cell();
    else if (character === '\r' || character === '\n') {
      if (character === '\r' && input[index + 1] === '\n') index++;
      endRow(); line++;
    } else if (closed && !/\s/.test(character)) fail(`Hay texto después de cerrar comillas en la fila ${line}.`);
    else if (!closed) value += character;
  }
  if (quoted) fail('El CSV termina dentro de una celda con comillas. Revisa la última fila.');
  if (row.length || value || closed) { cell(); rows.push(row); numbers.push(startLine); }
  return boundedRows(rows, numbers);
}

export function detectDelimiter(text: string): CsvDelimiter {
  const candidates: CsvDelimiter[] = [';', ',', '\t'];
  let best: CsvDelimiter = ',', bestScore = -Infinity;
  for (const candidate of candidates) {
    try {
      const sample = readCsv(text, candidate).rows.slice(0, 12);
      const counts = sample.map(row => row.length);
      const frequencies = new Map<number, number>();
      counts.forEach(count => frequencies.set(count, (frequencies.get(count) ?? 0) + 1));
      let score = -100;
      for (const [columns, count] of frequencies) if (columns > 1) score = Math.max(score, count * 10 + Math.min(columns, 12));
      if (score > bestScore) { best = candidate; bestScore = score; }
    } catch { /* Try the next separator; the selected parse reports a precise error. */ }
  }
  return best;
}

function decodeCsv(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe || bytes[0] === 0xfe && bytes[1] === 0xff) {
    if (bytes.length % 2) fail('El CSV UTF-16 está incompleto. Vuelve a guardarlo como CSV UTF-8.');
    const little = bytes[0] === 0xff;
    let text = '';
    for (let index = 2; index + 1 < bytes.length; index += 2) text += String.fromCharCode(little ? bytes[index] + bytes[index + 1] * 256 : bytes[index] * 256 + bytes[index + 1]);
    return text;
  }
  let utf8 = '';
  try { utf8 = strFromU8(bytes); } catch { /* Fall back to Windows CSV exports below. */ }
  if (utf8 && !utf8.includes('\uFFFD')) return utf8;
  // Windows exports commonly use cp1252. This conversion needs no Node/TextDecoder polyfill.
  const windows = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ';
  return Array.from(bytes, byte => byte >= 128 && byte <= 159 ? windows[byte - 128] : String.fromCharCode(byte)).join('');
}

interface ZipEntry { name: string; size: number; crc: number }
/** Validate the central directory before allocating a decompression buffer. */
function zipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true), u32 = (offset: number) => view.getUint32(offset, true);
  let end = -1;
  for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 65557); index--) {
    if (u32(index) === 0x06054b50 && index + 22 + u16(index + 20) === bytes.length) { end = index; break; }
  }
  if (end < 0 || u16(end + 4) || u16(end + 6)) fail('El Excel no es un archivo .xlsx válido o está dividido en partes.');
  const count = u16(end + 10), centralSize = u32(end + 12), centralOffset = u32(end + 16);
  if (count === 0xffff || count > 512 || centralOffset + centralSize !== end || u16(end + 8) !== count) fail('El Excel tiene una estructura no compatible o demasiados archivos internos.');
  const entries = new Map<string, ZipEntry>();
  let cursor = centralOffset, total = 0;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50) fail('El archivo Excel está incompleto.');
    const flags = u16(cursor + 8), compressed = u32(cursor + 20), size = u32(cursor + 24);
    const nameLength = u16(cursor + 28), extraLength = u16(cursor + 30), commentLength = u16(cursor + 32), localOffset = u32(cursor + 42);
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (flags & 1) fail('El Excel está protegido con contraseña. Guarda una copia sin protección para importarla.');
    if (next > end || localOffset + 30 > centralOffset || compressed > bytes.length || size === 0xffffffff) fail('El Excel contiene un archivo interno no válido.');
    const name = strFromU8(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..') || entries.has(name)) fail('El Excel contiene rutas internas no válidas.');
    if (/vbaProject|(?:^|\/)workbook\.bin$/i.test(name)) fail('Guarda el libro como .xlsx sin macros antes de importarlo.');
    if (u32(localOffset) !== 0x04034b50 || localOffset + 30 + u16(localOffset + 26) + u16(localOffset + 28) + compressed > centralOffset) fail('El Excel contiene datos comprimidos incompletos.');
    total += size;
    if (total > MAX_EXPANDED_BYTES) fail('El contenido del Excel es demasiado grande. Divide el catálogo en archivos más pequeños.');
    entries.set(name, { name, size, crc: u32(cursor + 16) }); cursor = next;
  }
  if (cursor !== centralOffset + centralSize) fail('El índice del Excel está dañado.');
  return entries;
}

const crcTable = Array.from({ length: 256 }, (_, entry) => {
  let crc = entry;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ crc >>> 1 : crc >>> 1;
  return crc >>> 0;
});
function crc32(bytes: Uint8Array) { let crc = 0xffffffff; for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ crc >>> 8; return (crc ^ 0xffffffff) >>> 0; }

function checkXml(text: string) {
  if (/<!DOCTYPE|<!ENTITY|<\/?(?:\w+:)?(?:__proto__|constructor|prototype)(?=[\s/>])/i.test(text)) fail('El Excel contiene XML no permitido. Guarda una copia nueva del libro.');
  let cursor = 0, depth = 0, tags = 0;
  while ((cursor = text.indexOf('<', cursor)) !== -1) {
    if (text.startsWith('<!--', cursor) || text.startsWith('<![CDATA[', cursor)) {
      const comment = text.startsWith('<!--', cursor), stop = text.indexOf(comment ? '-->' : ']]>', cursor + 4);
      if (stop < 0) fail('El XML del Excel está incompleto.'); cursor = stop + 3; continue;
    }
    let end = cursor + 1, quote = '';
    for (; end < text.length; end++) {
      const char = text[end];
      if (quote) { if (char === quote) quote = ''; }
      else if (char === '"' || char === "'") quote = char;
      else if (char === '>') break;
    }
    if (end >= text.length) fail('El XML del Excel está incompleto.');
    if (!text.startsWith('<?', cursor) && !text.startsWith('<!', cursor)) {
      if (text[cursor + 1] === '/') depth--;
      else if (text[end - 1] !== '/') depth++;
      if (depth > 80 || ++tags > 200000) fail('El Excel contiene una estructura demasiado compleja.');
    }
    cursor = end + 1;
  }
  if (XMLValidator.validate(text) !== true) fail('El Excel contiene XML dañado. Guarda una copia nueva desde Excel.');
}

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text',
  parseTagValue: false, parseAttributeValue: false, trimValues: false, processEntities: false, removeNSPrefix: true });
const list = <T>(value: T | T[] | undefined | null): T[] => value == null ? [] : Array.isArray(value) ? value : [value];
type XmlNode = Record<string, any>;
function entityText(value: unknown): string {
  const text = value == null ? '' : String(value);
  return text.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[a-fA-F0-9]+);/g, entity => {
    const fixed: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
    if (fixed[entity]) return fixed[entity];
    const hexadecimal = entity.startsWith('&#x'), point = Number.parseInt(entity.slice(hexadecimal ? 3 : 2, -1), hexadecimal ? 16 : 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : '\uFFFD';
  });
}
function stringNode(value: unknown): string {
  if (value == null) return '';
  if (typeof value !== 'object') return entityText(value);
  const node = value as XmlNode;
  if (node['#text'] !== undefined) return entityText(node['#text']);
  if (node.t !== undefined) return stringNode(node.t);
  return list<XmlNode>(node.r).map(run => stringNode(run.t)).join('');
}

/** Resolve only package-local relationships. External URLs and package escapes are never read. */
function packageTarget(parent: string, target: string) {
  if (!target || /[\\:#?\u0000]/.test(target)) return null;
  const parts = target.startsWith('/') ? [] : parent.split('/').slice(0, -1);
  for (const part of target.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!parts.length) return null; parts.pop(); }
    else parts.push(part);
  }
  const name = parts.join('/');
  return name.startsWith('xl/') ? name : null;
}
function relationshipsPath(name: string) {
  const parts = name.split('/'), file = parts.pop();
  return parts.join('/') + '/_rels/' + file + '.rels';
}

export function readXlsx(bytes: Uint8Array): ImportWorkbook {
  try {
    const entries = zipEntries(bytes);
    const wanted = (name: string) => name === 'xl/workbook.xml' || name === 'xl/_rels/workbook.xml.rels'
      || name === 'xl/sharedStrings.xml' || name === 'xl/styles.xml' || /^xl\/worksheets\/[^/]+\.xml$/.test(name)
      || /^xl\/(?:worksheets|drawings)\/_rels\/[^/]+\.rels$/.test(name) || /^xl\/drawings\/[^/]+\.xml$/.test(name)
      || /^xl\/media\/[^/]+\.(?:jpe?g|png|webp)$/i.test(name);
    for (const entry of entries.values()) if (wanted(entry.name) && entry.size > MAX_XML_BYTES) fail('Una hoja de Excel es demasiado grande. Divide el catálogo antes de importarlo.');
    const files = unzipSync(bytes, { filter: entry => wanted(entry.name) && entries.has(entry.name) });
    const checkedBytes = (name: string) => {
      const data = files[name], expected = entries.get(name);
      if (!data || !expected) return null;
      if (data.length !== expected.size || crc32(data) !== expected.crc) fail('El archivo Excel está dañado. Vuelve a guardarlo e inténtalo otra vez.');
      return data;
    };
    const xml = (name: string, optional = false): XmlNode | null => {
      const data = checkedBytes(name);
      if (!data) { if (optional) return null; return fail('No se encontró una hoja válida en este Excel.'); }
      const text = strFromU8(data); checkXml(text); return parser.parse(text) as XmlNode;
    };
    const workbook = xml('xl/workbook.xml')?.workbook;
    const relationships = xml('xl/_rels/workbook.xml.rels')?.Relationships;
    if (!workbook || !relationships) fail('No se encontró el libro de Excel.');
    const strings = list<XmlNode>(xml('xl/sharedStrings.xml', true)?.sst?.si).map(stringNode);
    const styles = xml('xl/styles.xml', true)?.styleSheet;
    const formats = new Map(list<XmlNode>(styles?.numFmts?.numFmt).map(format => [String(format['@_numFmtId']), entityText(format['@_formatCode'])]));
    const cellStyles = list<XmlNode>(styles?.cellXfs?.xf);
    const links = new Map(list<XmlNode>(relationships.Relationship).filter(link => link['@_TargetMode'] !== 'External')
      .map(link => [String(link['@_Id']), String(link['@_Target'] ?? '')]));
    const sheets: ImportSheet[] = [], warnings: string[] = [];
    const localLinks = (name: string) => new Map(list<XmlNode>(xml(relationshipsPath(name), true)?.Relationships?.Relationship)
      .filter(link => link['@_TargetMode'] !== 'External')
      .map(link => [String(link['@_Id']), packageTarget(name, String(link['@_Target'] ?? ''))]));
    const bookSheets = list<XmlNode>(workbook.sheets?.sheet);
    if (bookSheets.length > 50) fail('El Excel tiene demasiadas hojas. Guarda solo el catálogo que quieres importar.');
    for (const sheet of bookSheets) {
      const target = links.get(String(sheet['@_id']));
      if (!target || target.includes('..') || target.includes('\\') || target.includes(':')) continue;
      const location = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
      if (!/^xl\/worksheets\/[^/]+\.xml$/.test(location)) continue;
      const document = xml(location)?.worksheet;
      if (!document) continue;
      const rows: string[][] = [], numbers: number[] = [];
      for (const row of list<XmlNode>(document.sheetData?.row)) {
        const cells: string[] = [];
        for (const cell of list<XmlNode>(row.c)) {
          const reference = /^([A-Z]+)[1-9]\d*$/.exec(String(cell['@_r'] ?? ''));
          let column = cells.length;
          if (reference) { column = 0; for (const letter of reference[1]) column = column * 26 + letter.charCodeAt(0) - 64; column--; }
          if (column >= MAX_COLUMNS) fail('La hoja supera las 128 columnas. Conserva solo las columnas del catálogo.');
          const raw = stringNode(cell.v);
          const type = cell['@_t'];
          let text = type === 's' ? /^\d+$/.test(raw) ? strings[Number(raw)] ?? '' : '' : type === 'inlineStr' ? stringNode(cell.is) : type === 'b' ? raw === '1' ? 'Sí' : 'No' : type === 'e' ? '' : raw;
          if ((!type || type === 'n') && /^-?\d+(?:\.\d+)?e[+-]?\d+$/i.test(text)) {
            const number = Number(text);
            if (Number.isFinite(number) && Math.abs(number) < 1e21) text = String(number);
          }
          const format = formats.get(String(cellStyles[Number(cell['@_s'] ?? 0)]?.['@_numFmtId']));
          if ((!type || type === 'n') && format && /^0{2,32}$/.test(format) && /^\d+$/.test(text)) text = text.padStart(format.length, '0');
          while (cells.length < column) cells.push(''); cells[column] = text;
        }
        if (cells.some(cell => cell?.trim())) {
          rows.push(cells); numbers.push(Number(row['@_r']) || rows.length);
          if (rows.length > ROW_LIMIT) fail('La hoja supera los 2000 artículos. Divide el catálogo antes de importarlo.');
        }
      }
      const images: ImportImage[] = [], ambiguous = new Set<number>();
      const sheetLinks = localLinks(location);
      for (const drawingReference of list<XmlNode>(document.drawing)) {
        const drawingPath = sheetLinks.get(String(drawingReference['@_id']));
        if (!drawingPath || !/^xl\/drawings\/[^/]+\.xml$/.test(drawingPath)) continue;
        const drawing = xml(drawingPath, true)?.wsDr, imageLinks = localLinks(drawingPath);
        for (const anchor of [...list<XmlNode>(drawing?.oneCellAnchor), ...list<XmlNode>(drawing?.twoCellAnchor)]) {
          const from = Number(stringNode(anchor.from?.row)), to = Number(stringNode(anchor.to?.row));
          const rowNumber = from + 1;
          if (!Number.isSafeInteger(from) || from < 0 || !numbers.includes(rowNumber)) continue;
          if (anchor.to && !(to === from || to === from + 1 && Number(stringNode(anchor.to?.rowOff)) === 0)) {
            warnings.push('Se omitió una imagen que abarca varias filas; no se pudo asociar a un producto con seguridad.'); continue;
          }
          const imagePath = imageLinks.get(String(anchor.pic?.blipFill?.blip?.['@_embed']));
          if (!imagePath || !/^xl\/media\/[^/]+\.(?:jpe?g|png|webp)$/i.test(imagePath)) continue;
          const bytes = checkedBytes(imagePath);
          if (!bytes?.length) continue;
          const mimeType = /\.png$/i.test(imagePath) ? 'image/png' : /\.webp$/i.test(imagePath) ? 'image/webp' : 'image/jpeg';
          if (images.some(image => image.rowNumber === rowNumber)) ambiguous.add(rowNumber);
          images.push({ rowNumber, bytes, mimeType });
        }
      }
      if (ambiguous.size) warnings.push('Se omitieron imágenes de filas con varias fotos para evitar elegir una portada equivocada.');
      const safeImages = images.filter(image => !ambiguous.has(image.rowNumber));
      if (rows.length) sheets.push({ id: String(sheet['@_id']), name: entityText(sheet['@_name']) || 'Hoja', rows, rowNumbers: numbers,
        ...(safeImages.length ? { images: safeImages } : {}) });
    }
    if (!sheets.length) fail('El Excel no contiene hojas con datos para importar.');
    return { type: 'xlsx', sheets, ...(warnings.length ? { warnings: [...new Set(warnings)] } : {}) };
  } catch (error) {
    if (error instanceof Error && /Excel|hoja|catálogo|XML|archivo|libro/i.test(error.message)) throw error;
    throw new Error('No se pudo abrir este Excel. Usa un archivo .xlsx válido, sin contraseña.');
  }
}

export function parseCatalogFile(bytes: Uint8Array, name: string, delimiter?: CsvDelimiter): ImportWorkbook {
  if (bytes.length > SUPPLIER_CATALOG_LIMITS.fileBytes) fail('El archivo supera 5 MB. Divide el catálogo antes de importarlo.');
  if (!bytes.length) fail('El archivo está vacío.');
  if (/\.xlsx$/i.test(name)) return readXlsx(bytes);
  if (!/\.csv$/i.test(name)) fail('Selecciona un archivo Excel .xlsx o CSV. Los archivos .xls deben guardarse primero como .xlsx.');
  const text = decodeCsv(bytes), selected = delimiter ?? detectDelimiter(text);
  const sheet = readCsv(text, selected);
  if (!sheet.rows.length) fail('El CSV está vacío.');
  return { type: 'csv', sheets: [sheet], delimiter: selected };
}
