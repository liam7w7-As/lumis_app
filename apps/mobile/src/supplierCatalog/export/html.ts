import type { DocFonts, DocImages } from '../../lib/docAssets';
import type { DocBusiness } from '../../lib/quoteDocument';
import { buildDocumentFooter } from '../../lib/documentFooter';
import { contrastText } from '../../lib/brandColors';
import { CATALOG_EXPORT_MAX_ITEMS, catalogExportDay, type PublicCatalogProduct } from './model';

export interface PublicCatalogDocument {
  title: string; business: DocBusiness; products: readonly PublicCatalogProduct[]; currency: string; date: Date;
  revision: number; fonts: DocFonts; images: DocImages;
}
const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const safeImage = (value: string | null | undefined) => value && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : null;
const safeFont = (value: string | null | undefined) => value && /^data:font\/ttf;base64,[A-Za-z0-9+/=]+$/.test(value) ? value : null;
const color = (value: string) => /^#[a-fA-F\d]{6}$/.test(value) ? value.toLowerCase() : '#5842f4';
const money = (value: number) => value.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** No supplier object, source name, acquisition price, margin, or pricing rule is accepted here. */
export function buildSupplierCatalogExportHtml(input: PublicCatalogDocument): string {
  const { business, products, fonts } = input;
  const title = input.title.trim();
  if (!title || title.length > 100) throw new Error('Escribe un título de hasta 100 caracteres.');
  if (!products.length) throw new Error('No hay artículos seleccionados para el PDF.');
  if (products.length > CATALOG_EXPORT_MAX_ITEMS) throw new Error('El PDF admite hasta 2000 artículos.');
  const brand = color(business.color_primario), onBrand = contrastText(brand);
  const showBrand = products.some(item => item.brand.trim()), showOrigin = products.some(item => item.origin.trim());
  const showPhotos = products.some(item => safeImage(item.photo));
  const day = catalogExportDay(input.date), displayDay = day.split('-').reverse().join('/');
  const revision = Number.isSafeInteger(input.revision) && input.revision >= 0 ? input.revision : 1;
  const images = { logo: safeImage(input.images.logo), facebook: safeImage(input.images.facebook), instagram: safeImage(input.images.instagram),
    tiktok: safeImage(input.images.tiktok), linkedin: safeImage(input.images.linkedin), web: safeImage(input.images.web), map: safeImage(input.images.map) };
  const fontFaces = (['regular', 'medium', 'semibold', 'bold'] as const).map((key, index) => {
    const source = safeFont(fonts[key]); return source ? `@font-face{font-family:Poppins;font-weight:${[400, 500, 600, 700][index]};src:url("${source}") format('truetype')}` : '';
  }).join('') + (safeFont(fonts.footer) ? `@font-face{font-family:Prompt;font-weight:400;src:url("${safeFont(fonts.footer)}") format('truetype')}` : '');
  const contact = [business.telefono, business.email].filter(Boolean).map(value => escape(value!)).join(' <span class="contact-dot">·</span> ');
  const address = [business.direccion, business.ciudad].filter(Boolean).join(', ');
  const footer = buildDocumentFooter({ redes_sociales: business.redes_sociales, website: business.website,
    mostrar_facebook: business.mostrar_facebook, mostrar_instagram: business.mostrar_instagram, mostrar_tiktok: business.mostrar_tiktok,
    mostrar_linkedin: business.mostrar_linkedin, mostrar_website: business.mostrar_website, mostrar_direccion: business.mostrar_direccion }, images, address);
  const articleWidth = 36 + (!showBrand ? 12 : 0) + (!showOrigin ? 12 : 0) - (showPhotos ? 10 : 0);
  const rows = products.map((item, index) => `<tr class="${index % 2 ? 'even' : 'odd'}${item.name.length + item.description.length > 1800 ? ' long-row' : ''}">
    ${showPhotos ? `<td class="product-photo">${safeImage(item.photo) ? `<img src="${safeImage(item.photo)}" alt="${escape(item.name)}">` : ''}</td>` : ''}<td class="code">${escape(item.code || '-')}</td><td class="article"><div class="product-name">${escape(item.name || 'Artículo')}</div>${item.description ? `<div class="description">${escape(item.description)}</div>` : ''}</td>
    ${showBrand ? `<td class="brand">${escape(item.brand || '-')}</td>` : ''}${showOrigin ? `<td class="origin">${escape(item.origin || '-')}</td>` : ''}
    <td class="unit">${escape(item.unit || 'Unidad')}</td><td class="price">${item.salePrice === null ? '<span class="unpriced">Consultar precio</span>' : escape(input.currency) + ' ' + money(item.salePrice)}</td></tr>`).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${escape(title)} - ${escape(business.nombre)}</title>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;">
  <style>${fontFaces}
  @page{size:A4 portrait;margin:14mm 14mm 0}*{box-sizing:border-box}body{margin:0;color:#202331;font-family:Poppins,'DejaVu Sans',sans-serif;font-size:8pt;line-height:1.45}
  table{width:100%;border-collapse:collapse}.page-frame{table-layout:fixed}.page-frame>tbody>tr>td{padding:0;vertical-align:top}.page-frame>tfoot{display:table-footer-group}.page-frame>tfoot>tr>td{height:25mm;padding:0;border:0}
  .masthead{table-layout:fixed;margin-bottom:7mm}.masthead td{padding:0;vertical-align:top}.identity{width:47%;padding-right:6mm!important}.logo{display:block;max-width:48mm;max-height:22mm;object-fit:contain;margin-bottom:3mm}
  .company{font-size:12pt;font-weight:600;overflow-wrap:anywhere}.contact{color:#687082;font-size:7.3pt;margin-top:1mm;overflow-wrap:anywhere}.contact-dot{margin:0 1mm;color:#9aa1af}
  .heading{width:53%;text-align:right}.eyebrow{font-size:7pt;letter-spacing:1.5pt;text-transform:uppercase;color:#747c8d;margin:0 0 2mm}.title{font-size:21pt;font-weight:700;line-height:1.2;margin:0 0 3mm;overflow-wrap:anywhere}.edition{font-size:7.5pt;color:#747c8d}
  .catalog-meta{border-top:1.1mm solid ${brand};padding-top:3mm;margin-bottom:4mm;font-size:8pt;color:#687082}.catalog-meta strong{color:#202331;font-weight:600}.meta-currency{float:right}
  .products{table-layout:fixed}.products thead{display:table-header-group}.products tr{break-inside:avoid;page-break-inside:avoid}.products .long-row{break-inside:auto;page-break-inside:auto}
  .products th{background:${brand};color:${onBrand};text-align:left;font-weight:600;font-size:7.3pt;padding:3mm 2mm;line-height:1.25;border-right:.4pt solid ${onBrand}33}
  .products th:last-child{border-right:0;text-align:right}.products td{padding:3mm 2mm;border-bottom:.5pt solid #e4e7ef;vertical-align:middle;overflow-wrap:anywhere;font-size:7.8pt;line-height:1.45}
  .products .even td{background:#f6f7fb}.product-photo{width:10%;text-align:center}.product-photo img{display:block;width:13mm;height:13mm;object-fit:contain;margin:auto}.code{width:12%;font-size:7.1pt!important;color:#687082}.article{width:${articleWidth}%}.brand,.origin{width:12%}.unit{width:10%}.price{width:18%;text-align:right;white-space:nowrap;font-weight:600;font-variant-numeric:tabular-nums}.product-name{font-weight:500}.description{color:#687082;font-size:7pt;line-height:1.5;margin-top:1mm;white-space:pre-line;overflow-wrap:anywhere}.unpriced{font-weight:400;font-size:7pt;white-space:normal;color:#687082}
  .closing{margin:4mm 0;color:#747c8d;font-size:7pt}.page-footer{position:fixed;left:0;right:0;bottom:4mm;height:19mm;color:#858c99}.footer-rule{border-top:.5pt solid #c9ced8;margin-bottom:2.2mm}.footer-edition{font-size:6.5pt;line-height:1.3;margin-bottom:2mm;overflow-wrap:anywhere}
  .page-footer table{table-layout:fixed}.page-footer td{vertical-align:middle;padding:0}.page-footer .footer-group{width:auto;table-layout:auto}.footer-group td{vertical-align:middle;line-height:10pt}.footer-icon-cell{width:3.2mm;padding-right:.7mm!important}.footer-icon{display:block;width:2.5mm;height:2.5mm;margin:0}.footer-text{display:block;position:relative;top:1.1pt;font-family:Prompt,Poppins,sans-serif;font-size:7.2pt;line-height:10pt;color:#858c99;overflow-wrap:anywhere}.footer-web{margin-left:auto}
  </style></head><body><div class="page-footer"><div class="footer-rule"></div><div class="footer-edition">${escape(business.nombre)} · ${displayDay} · Revisión ${revision}</div>${footer}</div>
  <table class="page-frame"><tbody><tr><td><table class="masthead"><tr><td class="identity">${images.logo ? `<img class="logo" src="${images.logo}" alt="${escape(business.nombre)}">` : ''}<div class="company">${escape(business.nombre)}</div>${contact ? `<div class="contact">${contact}</div>` : ''}</td>
  <td class="heading"><div class="eyebrow">Catálogo comercial</div><h1 class="title">${escape(title)}</h1><div class="edition">${displayDay}<br>Revisión ${revision}</div></td></tr></table>
  <div class="catalog-meta"><strong>${products.length} ${products.length === 1 ? 'artículo' : 'artículos'}</strong><span class="meta-currency">Precios en ${escape(input.currency)}</span></div>
  <table class="products"><colgroup>${showPhotos ? '<col class="product-photo">' : ''}<col class="code"><col class="article">${showBrand ? '<col class="brand">' : ''}${showOrigin ? '<col class="origin">' : ''}<col class="unit"><col class="price"></colgroup>
  <thead><tr>${showPhotos ? '<th>Foto</th>' : ''}<th>Código</th><th>Artículo</th>${showBrand ? '<th>Marca</th>' : ''}${showOrigin ? '<th>Procedencia</th>' : ''}<th>Unidad</th><th>Precio de venta</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="closing">${products.some(item => item.salePrice === null) ? 'Los artículos indicados como «Consultar precio» requieren confirmación.' : ''}</div></td></tr></tbody><tfoot aria-hidden="true"><tr><td></td></tr></tfoot></table></body></html>`;
}
