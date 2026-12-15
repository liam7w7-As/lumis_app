// Local visual proof of the same HTML used by Expo Print. No live business data.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildProductSheetHtml } from '../../apps/mobile/src/lib/productSheetDocument';
import { sampleProductSheet } from './productSheetFixtures';
import { sampleBusiness, sampleImages } from './documentFixtures';
import type { DocFonts, DocImages } from '../../apps/mobile/src/lib/docAssets';

const out = resolve('apps/mobile/.expo/product-sheet-proof');
mkdirSync(out, { recursive: true });
const base = resolve('apps/mobile/assets');
const data = (name: string, mime: string) => 'data:' + mime + ';base64,' + readFileSync(resolve(base, name)).toString('base64');
const fonts: DocFonts = { regular: data('fonts/Poppins-Regular.ttf', 'font/ttf'), medium: data('fonts/Poppins-Medium.ttf', 'font/ttf'),
  semibold: data('fonts/Poppins-SemiBold.ttf', 'font/ttf'), bold: data('fonts/Poppins-Bold.ttf', 'font/ttf'), footer: data('fonts/Prompt-Regular.ttf', 'font/ttf') };
const images: DocImages = { ...sampleImages, logo: data('brand/lumis-logo.png', 'image/png'),
  ...Object.fromEntries(['facebook', 'instagram', 'tiktok', 'linkedin', 'web', 'map'].map(key => [key, data('pdf/' + key + '.png', 'image/png')])) };
const photo = data('brand/lumis-assistant.webp', 'image/webp');
const business = { ...sampleBusiness, nombre: 'Lumis Demostración', redes_sociales: '@lumis_demo', website: 'www.ejemplo.test' };
const cases = [
  { name: 'sample', proposal: sampleProductSheet, photos: [photo, photo], business },
  { name: 'without-price', proposal: { ...sampleProductSheet, includePrice: false }, photos: [], business },
  { name: 'long', proposal: { ...sampleProductSheet, product: { ...sampleProductSheet.product,
    name: 'Producto de demostración con nombre extenso para comprobar alineaciones y saltos de línea',
    description: Array(12).fill('Esta descripción de prueba comprueba el salto de página y la legibilidad del texto sin cubrir el pie del documento.').join('\n\n'),
    attributes: Array.from({ length: 120 }, (_, index) => ({ label: 'Característica ' + (index + 1), value: 'Valor técnico de demostración ' + (index + 1) })),
  } }, photos: [photo, photo, photo, photo, photo, photo], business: { ...business, direccion: 'Dirección de demostración con referencias detalladas. '.repeat(4).slice(0, 200) } },
];
for (const item of cases) {
  writeFileSync(resolve(out, item.name + '.html'), buildProductSheetHtml({ ...item, images, fonts }));
  console.log(item.name + '.html preparado');
}
