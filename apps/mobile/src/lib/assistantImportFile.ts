import { parseCatalogFile, type ImportImage } from '../supplierCatalog/import/parser';
import { buildDraftRows, cleanImportCell, parseImportPrice, suggestHeader, suggestMapping } from '../supplierCatalog/import/model';
import { ASSISTANT_IMPORT_ROWS } from '../../../api/src/contracts/assistantImport';

export type AssistantSpreadsheetRow = {
  sheetName: string; rowNumber: number; name: string; sku: string; description: string; unit: string; brand: string; origin: string;
  cost: number | null; salePrice: number | null; quantity: number | null; image?: Omit<ImportImage, 'rowNumber'>;
};
const normalized = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Read only explicit column mappings. A purchase cost never becomes a sale price automatically. */
export function parseAssistantSpreadsheet(bytes: Uint8Array, name: string): { rows: AssistantSpreadsheetRow[]; warnings: string[] } {
  const workbook = parseCatalogFile(bytes, name), rows: AssistantSpreadsheetRow[] = [], warnings = [...(workbook.warnings ?? [])];
  for (const sheet of workbook.sheets) {
    const header = suggestHeader(sheet), mapping = suggestMapping(sheet.rows[header]);
    if (mapping.name === undefined) {
      warnings.push(`${sheet.name}: no se identificó la columna del nombre. Añade un encabezado «Producto» o «Nombre» y vuelve a importar esa hoja.`);
      continue;
    }
    const quantityColumn = sheet.rows[header].findIndex(value => ['cantidad', 'cant', 'qty', 'quantity', 'unidades', 'cantidadrecibida'].includes(normalized(value)));
    const rawRows = new Map(sheet.rowNumbers.map((number, index) => [number, sheet.rows[index]]));
    for (const row of buildDraftRows(sheet, header, mapping, key => key)) {
      const price = (value: string, field: string) => {
        try { return parseImportPrice(value); }
        catch { warnings.push(`${sheet.name}, fila ${row.rowNumber}: revisa ${field}; se dejó vacío para corregirlo en el chat.`); return null; }
      };
      let quantity: number | null = null;
      const rawQuantity = quantityColumn < 0 ? '' : cleanImportCell(rawRows.get(row.rowNumber)?.[quantityColumn]);
      if (rawQuantity) {
        // A single separator with three trailing digits is ambiguous in supplier files.
        if (/^\d+(?:[.,]\d{1,2})?$/.test(rawQuantity)) quantity = Number(rawQuantity.replace(',', '.'));
        else warnings.push(`${sheet.name}, fila ${row.rowNumber}: revisa la cantidad; se dejó vacía para corregirla en el chat.`);
        if (quantity !== null && (!Number.isFinite(quantity) || quantity > 999999999.999)) {
          quantity = null; warnings.push(`${sheet.name}, fila ${row.rowNumber}: la cantidad supera el límite permitido.`);
        }
      }
      const image = sheet.images?.find(item => item.rowNumber === row.rowNumber);
      const { supplierPrice, salePrice, ...values } = row.values;
      rows.push({ ...values, sheetName: sheet.name, rowNumber: row.rowNumber, cost: price(supplierPrice, 'el costo'),
        salePrice: price(salePrice, 'el precio de venta'), quantity,
        ...(image ? { image: { bytes: image.bytes, mimeType: image.mimeType } } : {}) });
      if (rows.length > ASSISTANT_IMPORT_ROWS) throw Error('Importa hasta 2000 productos por archivo. Divide las hojas en varios archivos.');
    }
  }
  if (!rows.length) throw Error(warnings[0] ?? 'No se encontraron productos en este archivo. Revisa sus encabezados.');
  return { rows, warnings: [...new Set(warnings)] };
}
