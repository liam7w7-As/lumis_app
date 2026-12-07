import type { CatalogExportOptions } from './catalogFilters';
import { calculateProductPpp, type CatalogProduct, type CatalogSnapshot } from './catalogTypes';
import { DEFAULT_CATALOG_UNIT, productMeasurements } from './catalogUnits';
import { contrastText } from '../../../mobile/src/lib/brandColors';

interface CatalogPdfContent {
  catalog: CatalogSnapshot;
  products: readonly CatalogProduct[];
  options: CatalogExportOptions;
  businessName: string;
  primaryColor?: string;
  logoDataUri?: string | null;
  currency?: string;
  date: string;
  filterSummary: string;
  photos: ReadonlyMap<string, string>;
}

const money = new Intl.NumberFormat('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const measure = new Intl.NumberFormat('es-BO', { maximumFractionDigits: 3 });
const validPhoto = (value?: string): value is string => !!value && /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value);

function escape(value: string) {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, character => entities[character]);
}

function widthOf(value: string) {
  // Un margen conservador cubre las diferencias tipográficas de los motores de impresión.
  return Array.from(value).reduce((width, char) => width + (/^[il.,:! '|]$/.test(char) ? .4
    : /^[A-Z0-9ÁÉÍÓÚÑ]$/.test(char) && !/^[MW]$/.test(char) ? .78
      : /^[a-záéíóúñ]$/.test(char) && !/^[mw]$/.test(char) ? .65 : 1.04), 0);
}

function wrap(value: string, units: number): string[] {
  const result: string[] = [];
  let line = '';
  for (let word of value.trim().split(/\s+/)) {
    if (!word) continue;
    if (widthOf(line ? `${line} ${word}` : word) <= units) {
      line += (line ? ' ' : '') + word;
      continue;
    }
    if (line) result.push(line);
    while (widthOf(word) > units) {
      const chars = Array.from(word);
      let end = 1;
      while (end < chars.length && widthOf(chars.slice(0, end + 1).join('')) <= units) end++;
      result.push(chars.slice(0, end).join(''));
      word = chars.slice(end).join('');
    }
    line = word;
  }
  if (line) result.push(line);
  return result;
}

function lines(values: readonly string[]) {
  return values.map(value => `<div class="line">${escape(value)}</div>`).join('');
}

function technicalLines(product: CatalogProduct, units: number) {
  const measurements = productMeasurements(product).map(item => `${item.name}: ${measure.format(item.value)} ${item.unit}`);

  return [
    `Unidad: ${product.unit?.trim() || DEFAULT_CATALOG_UNIT}`,
    product.finishes.length ? `Acabados: ${product.finishes.map(finish => finish.name).join(', ')}` : '',
    measurements.length ? `Medidas: ${measurements.join(' / ')}` : '',
    product.tones.length ? `Tonos de luz: ${product.tones.join(', ')}` : '',
  ].flatMap(value => wrap(value, units));
}

interface PdfRow { height: number; html: string }

const stylesheet = `
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;color:#201937;font-family:Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet{height:278mm;padding:10mm 11mm 0;display:flex;flex-direction:column;break-after:page;page-break-after:always}
.sheet:last-child{break-after:auto;page-break-after:auto}
header{border-top:4pt solid #5036bb;padding-top:11pt;min-height:93pt}
.meta{display:flex;justify-content:space-between;gap:12pt;align-items:flex-start;font-size:10pt;line-height:12pt;color:#595467}
.company{max-width:69%;overflow-wrap:anywhere}.date{white-space:nowrap}
h1{margin:4pt 0 6pt;font-size:25pt;line-height:30pt;letter-spacing:-.5pt}
.filter,.missing{line-height:12pt;font-size:9pt;color:#595467;margin:0}
.missing{margin-top:3pt;color:#744811}
main{margin-top:10pt}
.line{min-height:12pt;line-height:12pt;overflow-wrap:anywhere}
.name{font-size:12pt;font-weight:bold}.category{color:#595467;font-size:9pt}
.card{display:flex;align-items:flex-start;gap:10pt;padding:9pt;border:1px solid #dad6e6;border-radius:8pt;margin:0 0 7pt;font-size:10pt;break-inside:avoid}
.thumb{width:74pt;height:64pt;flex:none;border-radius:5pt;border:1px solid #dad6e6;background:#f5f3fb;display:flex;align-items:center;justify-content:center;color:#595467;font-size:9pt}
.thumb img{width:100%;height:100%;object-fit:contain}
.card-data{min-width:0;flex:1}.tech{margin-top:3pt}.prices{margin-top:4pt;color:#5036bb;font-weight:bold;font-size:9pt;line-height:12pt}
.continued{font-size:9pt;color:#595467}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:9pt}
th{text-align:left;background:#5036bb;color:white;padding:6pt;line-height:12pt;font-size:9pt}
td{padding:5pt 6pt;border-bottom:1px solid #dad6e6;vertical-align:top;line-height:12pt}
.number{width:6%}.product{width:27%}.money{width:16%;text-align:right;white-space:nowrap;font-size:8.5pt}
tr:nth-child(even) td{background:#f7f5fc}
.compact-name{font-weight:bold}
footer{margin-top:auto;border-top:1px solid #dad6e6;padding-top:7pt;text-align:right;font-size:9pt;color:#595467}
`;

export function buildCatalogPdfHtml({ catalog, products, options, businessName, date, filterSummary, photos, primaryColor, logoDataUri, currency }: CatalogPdfContent) {
  const accent = primaryColor && /^#[0-9a-fA-F]{6}$/.test(primaryColor) ? primaryColor : '#5036bb';
  const logo = logoDataUri && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(logoDataUri) ? logoDataUri : null;
  const symbol = currency?.trim().slice(0, 10) || 'Bs.';
  const amount = (value?: number | null) => value == null ? '-' : `${symbol} ${money.format(value)}`;
  const categoryNames = new Map(catalog.categories.map(category => [category.id, category.name]));
  const showSale = options.prices === 'sale' || options.prices === 'both';
  const showPurchase = options.prices === 'purchase' || options.prices === 'both';
  const lotsByProduct = new Map<string, CatalogSnapshot['lots']>();
  if (showPurchase) {
    for (const lot of catalog.lots) {
      const lots = lotsByProduct.get(lot.productId);
      if (lots) lots.push(lot);
      else lotsByProduct.set(lot.productId, [lot]);
    }
  }

  const rows: PdfRow[] = [];
  let missingPhotos = 0;
  products.forEach((product, index) => {
    const photo = options.withPhoto ? photos.get(product.id) : undefined;
    if (options.withPhoto && !validPhoto(photo)) missingPhotos++;
    const category = categoryNames.get(product.categoryId) ?? 'Sin categoría';
    const techUnits = options.withPhoto ? 45 : 43 - (Number(showSale) + Number(showPurchase)) * 10;
    const tech = technicalLines(product, techUnits);
    const nameLines = wrap(product.name, options.withPhoto ? 31 : 15.5);
    const categoryLines = wrap(category, options.withPhoto ? 38 : 16);
    const sale = showSale ? escape(amount(product.salePrice)) : '';
    const purchase = showPurchase ? escape(amount(calculateProductPpp(product, lotsByProduct.get(product.id) ?? []))) : '';
    const maxTechnicalLines = 15;
    const partCount = Math.max(1, Math.ceil(tech.length / maxTechnicalLines));

    for (let part = 0; part < partCount; part++) {
      const partLines = tech.slice(part * maxTechnicalLines, (part + 1) * maxTechnicalLines);
      const technical = partLines.length ? lines(partLines) : '<div class="line">-</div>';
      const identifier = part ? `<div class="line continued">Continuación · ${index + 1}</div>` : '';
      if (options.withPhoto) {
        const preview = part ? '<div class="thumb">Continuación</div>' : validPhoto(photo)
          ? `<div class="thumb"><img alt="" src="data:image/jpeg;base64,${photo}"></div>`
          : '<div class="thumb">Sin foto</div>';
        const prices = part ? '' : [showSale ? `Venta ${sale}` : '', showPurchase ? `Compra (PPP) ${purchase}` : ''].filter(Boolean).join(' &nbsp;·&nbsp; ');
        const height = 29 + Math.max(65, (nameLines.length + categoryLines.length + Math.max(1, partLines.length) + Number(!!identifier) + Number(!!prices)) * 12 + 8);
        rows.push({ height, html: `<article class="card">${preview}<div class="card-data">${identifier}<div class="name">${lines(nameLines)}</div><div class="category">${lines(categoryLines)}</div><div class="tech">${technical}</div>${prices ? `<div class="prices">${prices}</div>` : ''}</div></article>` });
      } else {
        const height = 13 + Math.max(nameLines.length + categoryLines.length + Number(!!identifier), partLines.length, 1) * 12;
        rows.push({ height, html: `<tr><td>${index + 1}</td><td>${identifier}<div class="compact-name">${lines(nameLines)}</div><div class="category">${lines(categoryLines)}</div></td><td>${technical}</td>${showSale ? `<td class="money">${part ? '' : sale}</td>` : ''}${showPurchase ? `<td class="money">${part ? '' : purchase}</td>` : ''}</tr>` });
      }
    }
  });

  const filters = filterSummary.trim() || 'Sin filtros';
  const filterLines = wrap(filters, 58);
  const companyLines = wrap(businessName, 28);
  const bodyHeight = Math.max(335, 557 - (logo ? 32 : 0) - Math.max(0, filterLines.length - 1) * 12 - Math.max(0, companyLines.length - 1) * 12);
  const pages: string[][] = [[]];
  let used = 0;
  for (const row of rows) {
    if (used && used + row.height > bodyHeight) {
      pages.push([]);
      used = 0;
    }
    pages[pages.length - 1].push(row.html);
    used += row.height;
  }

  const tableHead = `<thead><tr><th class="number">N.º</th><th class="product">Producto</th><th>Características</th>${showSale ? '<th class="money">Venta</th>' : ''}${showPurchase ? '<th class="money">Compra (PPP)</th>' : ''}</tr></thead>`;
  const pageHtml = pages.map((page, index) => `
<section class="sheet">
  <header>
    <div class="meta"><div class="company">${logo ? `<img class="company-logo" alt="" src="${logo}"><br>` : ''}${lines(companyLines)}</div><div class="date">${escape(date.split('-').reverse().join('/'))}</div></div>
    <h1>Lista de productos</h1>
    <div class="filter">${products.length} ${products.length === 1 ? 'producto' : 'productos'} · Filtros</div>
    <div class="filter">${lines(filterLines)}</div>
    ${missingPhotos ? `<div class="missing">${missingPhotos} ${missingPhotos === 1 ? 'foto no disponible' : 'fotos no disponibles'}</div>` : ''}
  </header>
  <main>${options.withPhoto ? page.join('') : `<table>${tableHead}<tbody>${page.join('')}</tbody></table>`}</main>
  <footer>Página ${index + 1} de ${pages.length}</footer>
</section>`).join('');

  const brandedStyles = stylesheet.replaceAll('#5036bb', accent) + `\n.company-logo{display:inline-block;max-width:150pt;max-height:32pt;object-fit:contain;margin-bottom:3pt}th{color:${contrastText(accent)}}`;
  return { html: `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${brandedStyles}</style></head><body>${pageHtml}</body></html>`, missingPhotos, pageCount: pages.length };
}
