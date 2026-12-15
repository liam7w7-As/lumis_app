import type { ProductSheetProposal } from '../../../api/src/contracts/assistantProductSheet';
import type { DocBusiness } from './quoteDocument';
import type { DocFonts, DocImages } from './docAssets';
import { buildDocumentFooter } from './documentFooter';
import { contrastText } from './brandColors';

const escape = (value: string) => value.replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
const image = (value: string | null | undefined) => value && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : '';

export function productSheetFileName(name: string) {
  const part = name.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100).replace(/-+$/g, '');
  return 'Ficha-' + (part || 'Producto') + '.pdf';
}

export function buildProductSheetHtml({ proposal, business, images, fonts, photos }: {
  proposal: ProductSheetProposal; business: DocBusiness; images: DocImages; fonts: DocFonts; photos: readonly string[];
}): string {
  const { product } = proposal;
  const accent = /^#[\da-f]{6}$/i.test(business.color_primario) ? business.color_primario : '#5842F4';
  const onAccent = contrastText(accent);
  const validPhotos = photos.map(image).filter(Boolean).slice(0, 6);
  const cover = validPhotos[0];
  const attributes = [{ label: 'Unidad de medida', value: product.unit }, ...product.attributes].filter(field => field.value.trim());
  const fontFaces = (['regular', 'medium', 'semibold', 'bold'] as const).map((key, index) => fonts[key]
    ? `@font-face{font-family:Poppins;font-weight:${[400, 500, 600, 700][index]};src:url("${fonts[key]}") format('truetype')}` : '').join('\n')
    + (fonts.footer ? `@font-face{font-family:Prompt;src:url("${fonts.footer}") format('truetype')}` : '');
  const logo = image(images.logo);
  const address = [business.direccion, business.ciudad].filter(Boolean).join(', ');
  const footer = buildDocumentFooter(business, images, address);
  const footerBlocks = [
    { text: ['mostrar_facebook', 'mostrar_instagram', 'mostrar_tiktok', 'mostrar_linkedin'].some(field => business[field as keyof DocBusiness] !== false) ? business.redes_sociales : '', weight: 30 },
    { text: business.mostrar_website !== false ? business.website : '', weight: 30 },
    { text: business.mostrar_direccion !== false ? address : '', weight: 40 },
  ].filter(block => block.text?.trim());
  const totalWeight = footerBlocks.reduce((sum, block) => sum + block.weight, 0);
  const footerLines = Math.max(1, ...footerBlocks.map(block => Math.ceil(block.text!.length / Math.max(10, Math.floor(182 * block.weight / totalWeight / 1.65)))));
  const footerHeight = 4 + footerLines * 4.3;
  const price = proposal.includePrice && proposal.price !== null
    ? `<div class="price"><div class="price-label">PRECIO DE VENTA</div><div class="price-value">${escape(business.moneda)} ${new Intl.NumberFormat('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(proposal.price)}</div><div class="price-unit">por ${escape(product.unit.toLocaleLowerCase('es'))}</div></div>` : '';
  const paragraphs = product.description.split(/\n\s*\n/).filter(value => value.trim());
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Ficha - ${escape(product.name)}</title><style>
${fontFaces}
@page{size:A4 portrait;margin:14mm 14mm 0}
*{box-sizing:border-box}body{margin:0;color:#201e36;font-family:Poppins,Arial,sans-serif;font-size:9.5pt;line-height:1.6;-webkit-print-color-adjust:exact;print-color-adjust:exact}
table{width:100%;border-collapse:collapse}td{padding:0;vertical-align:top}
.page-frame{table-layout:fixed}.page-frame>tfoot{display:table-footer-group}.page-frame>tfoot>tr>td{height:${footerHeight + 13}mm}
.masthead{table-layout:fixed;border-bottom:1px solid #e3e1ed;margin-bottom:7mm}.masthead td{padding-bottom:5mm;vertical-align:middle}
.brand{width:55%;padding-right:6mm}.brand img{display:block;max-width:54mm;max-height:19mm}.company-name{font-size:19pt;line-height:1.25;font-weight:700;overflow-wrap:anywhere}
.contact{text-align:right;font-size:8pt;line-height:1.6;color:#696579;overflow-wrap:anywhere}
.eyebrow{color:${accent};font-size:9pt;font-weight:600;letter-spacing:1.6pt;margin-bottom:2mm}
h1{font-size:24pt;line-height:1.25;letter-spacing:-.6pt;margin:0 0 2mm;overflow-wrap:anywhere}h2{font-size:11pt;line-height:1.4;margin:0 0 3mm;font-weight:600;page-break-after:avoid;break-after:avoid}
.subtitle{font-size:10pt;color:#696579;line-height:1.6;margin:0;overflow-wrap:anywhere}.heading{margin-bottom:7mm;page-break-inside:avoid}
.hero{table-layout:fixed;margin:0 0 7mm;page-break-inside:avoid}.cover-cell{width:66%;padding-right:7mm}.cover{height:73mm;text-align:center;background:#faf9fd;border:1px solid #ebe8f2;border-radius:12px;padding:4mm;overflow:hidden}.cover img{height:100%;width:100%;object-fit:contain}
.cover-cell.only{width:100%;padding-right:0}.hero-info{vertical-align:middle}.hero-info.wide{width:100%}.price{padding:5mm 5mm 4mm;background:${accent};color:${onAccent};border-radius:12px;overflow-wrap:anywhere;page-break-inside:avoid}
.price-label{font-size:7.5pt;letter-spacing:.5pt}.price-value{font-size:22pt;font-weight:700;line-height:1.3;margin:1.5mm 0}.price-unit{font-size:8pt}.wide .price{max-width:75mm}.reference{color:#696579;font-size:8pt;margin-top:4mm;overflow-wrap:anywhere}
.section{margin:0 0 6mm}.description p{margin:0 0 3mm;white-space:pre-line;overflow-wrap:anywhere;orphans:3;widows:3}
.facts{table-layout:fixed}.facts tr{break-inside:avoid;page-break-inside:avoid}.facts th,.facts td{text-align:left;padding:2.4mm 3mm;border-bottom:1px solid #e9e6f0;line-height:1.6;overflow-wrap:anywhere;font-size:9pt}.facts th{width:39%;color:#696579;font-weight:400;background:#faf9fd}.facts td{font-weight:500}
.finishes{margin-bottom:2mm}.finish{display:inline-block;border:1px solid #e3e1ed;border-radius:7px;padding:1.3mm 3mm;margin:0 2mm 2mm 0;font-size:9pt}.swatch{display:inline-block;width:9px;height:9px;vertical-align:middle;border:1px solid #bdb9cc;border-radius:50%;margin-right:2mm}
.gallery{table-layout:fixed}.gallery td{width:33.33%;padding:0 2mm 3mm 0}.gallery tr{page-break-inside:avoid}.gallery img{width:100%;height:39mm;object-fit:contain;background:#faf9fd;border:1px solid #ebe8f2;border-radius:7px;padding:2mm}
.note{border-left:3px solid ${accent};padding:1mm 0 1mm 4mm;white-space:pre-line;overflow-wrap:anywhere}
.page-footer{position:fixed;left:0;right:0;bottom:8mm;height:${footerHeight}mm}.footer-divider{border-top:.6pt solid #cbc7d8;margin-bottom:3.5mm}.footer-bottom-accent{position:absolute;bottom:-8mm;left:-14mm;right:-14mm;height:2.5mm;background:${accent}}
.page-footer table{table-layout:fixed}.page-footer td{vertical-align:middle;padding:0}.page-footer>table>tbody>tr>td+td{padding-left:2mm}.page-footer .footer-group{width:auto;max-width:100%;table-layout:auto}.footer-group td{vertical-align:middle;line-height:12pt}.page-footer .footer-icon-cell{width:3.6mm;padding-right:.8mm}.footer-icon{display:block;width:2.8mm;height:2.8mm;margin:0}.footer-text{display:block;position:relative;top:-.7pt;font-family:Prompt,Poppins,Arial,sans-serif;font-size:8pt;line-height:12pt;color:#888297;overflow-wrap:anywhere}.footer-web{margin-left:auto}
</style></head><body><div class="page-footer"><div class="footer-divider"></div>${footer}<div class="footer-bottom-accent"></div></div>
<table class="page-frame"><tfoot><tr><td></td></tr></tfoot><tbody><tr><td>
<table class="masthead"><tr><td class="brand">${logo ? `<img src="${logo}" alt="${escape(business.nombre)}">` : `<div class="company-name">${escape(business.nombre)}</div>`}</td><td class="contact">${[business.telefono, business.email].filter(Boolean).map(value => `<div>${escape(value!)}</div>`).join('')}</td></tr></table>
<div class="heading"><div class="eyebrow">FICHA COMERCIAL</div><h1>${escape(product.name)}</h1>${product.subtitle ? `<p class="subtitle">${escape(product.subtitle)}</p>` : ''}</div>
${cover || price ? `<table class="hero"><tr>${cover ? `<td class="cover-cell${price ? '' : ' only'}"><div class="cover"><img src="${cover}" alt="${escape(product.name)}"></div></td>` : ''}${price ? `<td class="hero-info${cover ? '' : ' wide'}">${price}${product.unit ? `<div class="reference">Unidad de venta: ${escape(product.unit)}</div>` : ''}</td>` : ''}</tr></table>` : ''}
${paragraphs.length ? `<section class="section description"><h2>Descripción</h2>${paragraphs.map(value => `<p>${escape(value)}</p>`).join('')}</section>` : ''}
${attributes.length ? `<section class="section"><h2>Características</h2><table class="facts"><tbody>${attributes.map(field => `<tr><th>${escape(field.label)}</th><td>${escape(field.value)}</td></tr>`).join('')}</tbody></table></section>` : ''}
${product.finishes.length ? `<section class="section"><h2>Acabados</h2><div class="finishes">${product.finishes.map(finish => `<span class="finish"><span class="swatch" style="background:${/^#[\da-f]{6}$/i.test(finish.color) ? finish.color : '#cccccc'}"></span>${escape(finish.name)}</span>`).join('')}</div></section>` : ''}
${product.tones.length ? `<section class="section"><h2>Variantes</h2><p>${product.tones.map(escape).join(' / ')}</p></section>` : ''}
${validPhotos.length > 1 ? `<section class="section"><h2>Más imágenes</h2><table class="gallery"><tbody>${Array.from({ length: Math.ceil((validPhotos.length - 1) / 3) }, (_, row) => `<tr>${validPhotos.slice(1 + row * 3, 4 + row * 3).map((photo, index) => `<td><img src="${photo}" alt="Vista ${row * 3 + index + 2}"></td>`).join('')}</tr>`).join('')}</tbody></table></section>` : ''}
${proposal.note ? `<section class="section note">${escape(proposal.note)}</section>` : ''}
</td></tr></tbody></table></body></html>`;
}
