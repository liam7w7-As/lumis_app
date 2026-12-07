import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { buildSync } from 'esbuild';
import { strToU8, zipSync } from 'fflate';
import { parseCatalogFile, readCsv } from '../../apps/mobile/src/supplierCatalog/import/parser';
import { buildDraftRows, cleanImportCell, parseImportPrice, suggestHeader, suggestMapping, validateImportRows } from '../../apps/mobile/src/supplierCatalog/import/model';

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const cell = (reference: string, value: string, type = 'inlineStr') => type === 'inlineStr'
  ? `<c r="${reference}" t="inlineStr"><is><t>${escape(value)}</t></is></c>`
  : `<c r="${reference}"${type ? ` t="${type}"` : ''}><v>${value}</v></c>`;
const worksheet = (rows: string) => `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
function xlsx(overrides: Record<string, string> = {}) {
  const files = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'xl/workbook.xml': '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Precios &amp; lista" sheetId="1" r:id="rIdCatalog"/><sheet name="Otra hoja" sheetId="2" r:id="rIdOther"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rIdCatalog" Type="worksheet" Target="worksheets/catalog.xml"/><Relationship Id="rIdOther" Type="worksheet" Target="/xl/worksheets/other.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>Nombre</t></si><si><t>SKU</t></si><si><t>Precio proveedor</t></si><si><r><t>Café </t></r><r><t>&amp; azúcar</t></r></si><si><t>00012</t></si></sst>',
    'xl/styles.xml': '<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="000000"/></numFmts><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>',
    'xl/worksheets/catalog.xml': worksheet(`<row r="1">${cell('A1', '0', 's')}${cell('B1', '1', 's')}${cell('C1', '2', 's')}</row><row r="2">${cell('A2', '3', 's')}${cell('B2', '4', 's')}${cell('C2', '0', 'n')}</row><row r="3">${cell('A3', 'Tornillo')}${cell('B3', '00013')}${cell('C3', '1234.50', '')}</row>`),
    'xl/worksheets/other.xml': worksheet(`<row r="1">${cell('A1', 'Producto')}${cell('B1', 'Código')}</row><row r="2">${cell('A2', 'Otra pieza')}<c r="B2" s="1"><v>42</v></c></row>`),
    ...overrides,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, contents]) => [name, strToU8(contents)])));
}
function draftsFrom(text: string) {
  const sheet = parseCatalogFile(strToU8(text), 'proveedor.csv').sheets[0];
  return buildDraftRows(sheet, 0, suggestMapping(sheet.rows[0]), key => `id:${key}`);
}
function firstCentral(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = 0; index + 46 <= bytes.length; index++) if (view.getUint32(index, true) === 0x02014b50) return { view, index };
  throw new Error('Fixture sin ZIP');
}

test('CSV UTF-8, BOM, comillas, saltos de línea y separador decimal conservan datos literales', () => {
  const bytes = strToU8('\uFEFFCódigo;Nombre;Descripción;Precio proveedor;Precio venta\r\n0007;"Café, azúcar";"Primera línea\nCon ""comillas""";"1.234,50";0\r\n;Tornillo;;null;\r\n;;;;\r\n');
  const book = parseCatalogFile(bytes, 'LISTA.CSV');
  assert.equal(book.delimiter, ';');
  assert.equal(book.sheets[0].rows.length, 3);
  const rows = buildDraftRows(book.sheets[0], 0, suggestMapping(book.sheets[0].rows[0]), key => key);
  assert.equal(rows[0].values.sku, '0007');
  assert.equal(rows[0].values.description, 'Primera línea\nCon "comillas"');
  const result = validateImportRows(rows, 'catalog');
  assert.deepEqual(result.issues, []);
  assert.equal(result.items[0].supplierPrice, 1234.5);
  assert.equal(result.items[0].salePrice, 0);
  assert.equal(result.items[1].supplierPrice, null);
  assert.equal(result.items[1].salePrice, null);
  assert.equal(result.items[1].description, '');
});

test('detecta CSV de coma y tabulación; rechaza comillas incompletas sin aceptar datos parciales', () => {
  assert.equal(parseCatalogFile(strToU8('Nombre,Precio\n"Tornillo, grande",5.20'), 'a.csv').delimiter, ',');
  assert.equal(parseCatalogFile(strToU8('Nombre\tPrecio\nTornillo\t5,20'), 'a.csv').delimiter, '\t');
  assert.throws(() => readCsv('Nombre;Precio\n"Tornillo;5', ';'), /comillas/);
  assert.throws(() => readCsv('Nombre;Precio\n"Tornillo"resto;5', ';'), /comillas/);
  assert.throws(() => readCsv('Nombre;Pre\u0000cio', ';'), /binarios/);
  assert.equal(readCsv('Nombre;Código\n' + '\n;;\n'.repeat(3000) + 'Una pieza;0001', ';').rows.length, 2);
});

test('CSV de Excel Windows-1252 y UTF-16 se leen sin requerir TextDecoder o Buffer', () => {
  const latin = Uint8Array.from([...Array.from('Nombre;Precio\nCaf', char => char.charCodeAt(0)), 233, ...Array.from(';1,50', char => char.charCodeAt(0))]);
  assert.equal(parseCatalogFile(latin, 'windows.csv').sheets[0].rows[1][0], 'Café');
  const text = 'Nombre;Código\nÁrbol;00004';
  const utf16 = Uint8Array.from([255, 254, ...Array.from(text, char => [char.charCodeAt(0) & 255, char.charCodeAt(0) >> 8]).flat()]);
  assert.equal(parseCatalogFile(utf16, 'utf16.csv').sheets[0].rows[1][1], '00004');
});

test('precios: vacío no se convierte a cero; los separadores ambiguos o valores negativos exigen revisión', () => {
  assert.equal(parseImportPrice(''), null);
  assert.equal(parseImportPrice(' NULL '), null);
  assert.equal(parseImportPrice('Bs. 0,00'), 0);
  assert.equal(parseImportPrice('USD 1,234.50'), 1234.5);
  assert.equal(parseImportPrice('1.234,50'), 1234.5);
  assert.equal(parseImportPrice('1,234', '.'), 1234);
  assert.equal(parseImportPrice('1.234', ','), 1234);
  assert.equal(parseImportPrice('1.234.567'), 1234567);
  assert.throws(() => parseImportPrice('1,234'), /ambiguo/);
  assert.throws(() => parseImportPrice('-4'), /positivo/);
  assert.throws(() => parseImportPrice('2,3,4'), /decimales/);
  assert.throws(() => parseImportPrice('1.2.345,00'), /miles/);
  assert.throws(() => parseImportPrice('1abc'), /positivo/);
  assert.throws(() => parseImportPrice('10,999', ','), /decimales/);
  assert.equal(cleanImportCell(undefined), '');
  assert.equal(cleanImportCell('undefined'), '');
});

test('el mapeo sugiere encabezado tras una portada y conserva IDs al volver a revisar', () => {
  const sheet = parseCatalogFile(strToU8('Catálogo diciembre\nNombre;SKU;Precio\nTornillo;00001;5'), 'a.csv').sheets[0];
  assert.equal(suggestHeader(sheet), 1);
  let serial = 0;
  const ids = new Map<string, string>();
  const idForRow = (key: string) => { if (!ids.has(key)) ids.set(key, 'stable-' + ++serial); return ids.get(key)!; };
  const first = buildDraftRows(sheet, 1, suggestMapping(sheet.rows[1]), idForRow);
  const second = buildDraftRows(sheet, 1, suggestMapping(sheet.rows[1]), idForRow);
  assert.equal(first[0].id, second[0].id);
  assert.equal(first[0].values.sku, '00001');
  assert.throws(() => buildDraftRows(sheet, 1, {}, idForRow), /nombre/);
});

test('revisión bloquea SKU repetidos y filas inválidas; permite corregir o excluir antes de importar', () => {
  const rows = draftsFrom('Nombre;SKU;Precio\nPrimero;0001;0\nSegundo;0001;-5\n;0002;2');
  let reviewed = validateImportRows(rows, 'cat');
  assert.equal(reviewed.issues.length, 3);
  assert.ok(reviewed.issues.some(issue => issue.field === 'sku'));
  assert.ok(reviewed.issues.some(issue => issue.field === 'supplierPrice'));
  assert.ok(reviewed.issues.some(issue => issue.field === 'name'));
  rows[1].values.sku = '0003'; rows[1].values.supplierPrice = ''; rows[2].included = false;
  reviewed = validateImportRows(rows, 'cat');
  assert.equal(reviewed.issues.length, 0);
  assert.equal(reviewed.items.length, 2);
  assert.equal(reviewed.items[0].supplierPrice, 0);
  assert.equal(reviewed.items[1].supplierPrice, null);
  const existing = { ...reviewed.items[0], id: 'existing' };
  assert.ok(validateImportRows(rows, 'cat', 'auto', [existing]).issues.some(issue => issue.field === 'sku'));
  assert.deepEqual(validateImportRows(rows, 'other-cat', 'auto', [existing]).issues, []);
});

test('XLSX real: hojas por relaciones, shared strings, inline strings, ceros de códigos y celdas numéricas', () => {
  const book = parseCatalogFile(xlsx(), 'PROVEEDOR.XLSX');
  assert.equal(book.type, 'xlsx');
  assert.deepEqual(book.sheets.map(sheet => sheet.name), ['Precios & lista', 'Otra hoja']);
  assert.equal(book.sheets[0].rows[1][0], 'Café & azúcar');
  assert.equal(book.sheets[0].rows[1][1], '00012');
  assert.equal(book.sheets[1].rows[1][1], '000042');
  const drafts = buildDraftRows(book.sheets[0], 0, suggestMapping(book.sheets[0].rows[0]), key => key);
  const result = validateImportRows(drafts, 'cat');
  assert.deepEqual(result.issues, []);
  assert.equal(result.items[0].supplierPrice, 0);
  assert.equal(result.items[1].supplierPrice, 1234.5);
});

test('XLSX no ejecuta fórmulas ni abre enlaces externos y deja en blanco fórmulas sin valor cacheado', () => {
  const file = xlsx({
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rIdCatalog" Target="worksheets/catalog.xml"/><Relationship Id="rIdOther" TargetMode="External" Target="https://example.com/other.xml"/></Relationships>',
    'xl/worksheets/catalog.xml': worksheet(`<row r="1">${cell('A1', 'Nombre')}${cell('B1', 'Precio')}</row><row r="2">${cell('A2', 'Pieza')}<c r="B2"><f>WEBSERVICE("https://example.com")</f><v>8.5e+0</v></c></row><row r="3">${cell('A3', 'Sin cálculo')}<c r="B3"><f>1+1</f></c></row>`),
  });
  const book = parseCatalogFile(file, 'a.xlsx');
  assert.equal(book.sheets.length, 1);
  assert.equal(book.sheets[0].rows[1][1], '8.5');
  assert.equal(book.sheets[0].rows[2][1], '');
});

test('protege XML/ZIP: DTD, XML corrupto, CRC, cifrado, macros, expansión y rutas internas', () => {
  assert.throws(() => parseCatalogFile(xlsx({ 'xl/workbook.xml': '<!DOCTYPE workbook [<!ENTITY value "x">]><workbook/>' }), 'a.xlsx'), /XML/);
  assert.throws(() => parseCatalogFile(xlsx({ 'xl/workbook.xml': '<workbook><sheets></workbook>' }), 'a.xlsx'), /XML/);
  assert.throws(() => parseCatalogFile(xlsx({ 'xl/vbaProject.bin': 'macro' }), 'a.xlsx'), /macros/);
  assert.throws(() => parseCatalogFile(xlsx({ '../outside.xml': 'outside' }), 'a.xlsx'), /rutas/);
  const corrupt = xlsx(), central = firstCentral(corrupt);
  central.view.setUint32(central.index + 16, 0, true);
  // The first ZIP entry is not needed. Corrupt the workbook, which is the next entry.
  const next = central.index + 46 + central.view.getUint16(central.index + 28, true) + central.view.getUint16(central.index + 30, true) + central.view.getUint16(central.index + 32, true);
  central.view.setUint32(next + 16, 0, true);
  assert.throws(() => parseCatalogFile(corrupt, 'a.xlsx'), /dañado/);
  const encrypted = xlsx(), encryption = firstCentral(encrypted);
  encryption.view.setUint16(encryption.index + 8, 1, true);
  assert.throws(() => parseCatalogFile(encrypted, 'a.xlsx'), /contraseña/);
  const bomb = xlsx(), expanded = firstCentral(bomb);
  expanded.view.setUint32(expanded.index + 24, 21_000_000, true);
  assert.throws(() => parseCatalogFile(bomb, 'a.xlsx'), /demasiado grande/);
  assert.throws(() => parseCatalogFile(Uint8Array.of(1, 2, 3), 'a.xlsx'), /válido/);
});

test('límites de archivo y filas se verifican antes de preparar una importación', () => {
  assert.throws(() => parseCatalogFile(new Uint8Array(5_000_001), 'a.csv'), /5 MB/);
  assert.throws(() => parseCatalogFile(strToU8('a'), 'a.xls'), /\.xlsx/);
  assert.throws(() => parseCatalogFile(new Uint8Array(), 'a.csv'), /vacío/);
  const sheet = parseCatalogFile(strToU8('Nombre\n' + Array.from({ length: 2001 }, (_, index) => `Artículo ${index}`).join('\n')), 'a.csv').sheets[0];
  assert.throws(() => buildDraftRows(sheet, 0, { name: 0 }, key => key), /2000/);
  const rows = draftsFrom('Nombre;Código\n' + 'x'.repeat(151) + ';' + '1'.repeat(81));
  assert.equal(validateImportRows(rows, 'cat').issues.length, 2);
});

test('el bundle de lectura funciona sin Node, DOM, Buffer ni TextDecoder', () => {
  const bundle = buildSync({ entryPoints: [resolve('apps/mobile/src/supplierCatalog/import/parser.ts')],
    bundle: true, platform: 'browser', format: 'iife', globalName: 'CatalogReader', target: 'es2022', write: false });
  const sandbox = { Buffer: undefined, TextDecoder: undefined, TextEncoder: undefined } as Record<string, any>;
  runInNewContext(bundle.outputFiles[0].text, sandbox);
  const workbook = sandbox.CatalogReader.parseCatalogFile(xlsx(), 'catalog.xlsx');
  assert.equal(workbook.sheets[0].rows[1][0], 'Café & azúcar');
  const csv = sandbox.CatalogReader.parseCatalogFile(strToU8('Nombre;Código\nCafé;00001'), 'catalog.csv');
  assert.equal(csv.sheets[0].rows[1][1], '00001');
});
