import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareAssistantProductSheet } from '../../apps/mobile/src/lib/assistantProductSheet';
import { buildProductSheetHtml, productSheetFileName } from '../../apps/mobile/src/lib/productSheetDocument';
import { sampleProductSheet } from './productSheetFixtures';
import { sampleBusiness, sampleFonts, sampleImages } from './documentFixtures';
import type { AssistantRead } from '../../apps/mobile/src/lib/assistantBusiness';

const article = { ...sampleProductSheet.product, source: 'products' as const, id: '11', photoCount: 0, photoVersion: null, name: 'Foco' };
const read: AssistantRead = async <T>(path: string) => ({ data: (path.includes('/sheet-products?')
  ? { candidates: [{ source: 'products', id: '11', name: 'Foco' }, { source: 'reception', id: sampleProductSheet.product.id, name: 'Foco' }], truncated: false }
  : { product: article, version: sampleProductSheet.version }) as T });

test('la ficha pide distinguir inventarios y conserva la foto vinculada al producto', async () => {
  const ambiguous = await prepareAssistantProductSheet({ kind: 'product_sheet', query: 'Foco' }, read, []);
  assert.equal(ambiguous.sheet, undefined);
  assert.match(ambiguous.lines?.join(' ') ?? '', /Artículos.*Recepción/);
  const proposal = await prepareAssistantProductSheet({ kind: 'product_sheet', reference: 11, sheet: { source: 'products', price: 0 } }, read, [], { source: 'products', id: '11' });
  assert.equal(proposal.sheet?.photo, 'attached');
  assert.equal(proposal.sheet?.price, 0);
  assert.equal(proposal.sheet?.product.price, 120);
  assert.equal(proposal.write, undefined);
  assert.equal((await prepareAssistantProductSheet({ kind: 'product_sheet', reference: 11, sheet: { photo: 'attached' } }, read, [], { source: 'products', id: '12' })).sheet, undefined);
  assert.equal((await prepareAssistantProductSheet({ kind: 'product_sheet', reference: 11, sheet: { source: 'reception' } }, read, [])).sheet, undefined);
  assert.equal((await prepareAssistantProductSheet({ kind: 'product_sheet', reference: 11, sheet: { photo: 'stored' } }, read, [])).sheet, undefined);
  const selected = await prepareAssistantProductSheet({ kind: 'product_sheet', sheet: { includePrice: false } }, read, [{ id: 11, name: 'Foco' }]);
  assert.equal(selected.sheet?.includePrice, false);
});

test('la ficha oculta precios no autorizados y conserva la portada guardada de Recepción', async () => {
  const receptionRead: AssistantRead = async <T>() => ({ data: { product: { ...sampleProductSheet.product, price: null }, version: sampleProductSheet.version } as T });
  const result = await prepareAssistantProductSheet({ kind: 'product_sheet', sheet: { source: 'reception', receptionId: sampleProductSheet.product.id } }, receptionRead, []);
  assert.equal(result.sheet?.photo, 'stored');
  assert.equal(result.sheet?.includePrice, false);
  const price = await prepareAssistantProductSheet({ kind: 'product_sheet', sheet: { source: 'reception', receptionId: sampleProductSheet.product.id, price: 95 } }, receptionRead, []);
  assert.equal(price.sheet?.price, 95);
  assert.equal(price.sheet?.product.price, null);
});

test('la plantilla conserva transparencia, escapa contenido y respeta precio y footer', () => {
  const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
  const html = buildProductSheetHtml({ proposal: { ...sampleProductSheet, product: { ...sampleProductSheet.product, name: 'Foco <script>alert(1)</script>' }, price: 0 },
    business: { ...sampleBusiness, mostrar_website: false, website: 'https://no-visible.test', redes_sociales: '@micuenta', mostrar_direccion: false },
    images: { ...sampleImages, logo: photo, facebook: photo }, fonts: sampleFonts, photos: [photo] });
  assert.match(html, /Foco &lt;script&gt;/);
  assert.doesNotMatch(html, /<script>|no-visible\.test/);
  assert.match(html, /Bs\. 0[,.]00/);
  assert.match(html, /@micuenta/);
  assert.match(html, /src="data:image\/png;base64,/);
  assert.doesNotMatch(html, /NaN|undefined|null/);
  const privatePrice = buildProductSheetHtml({ proposal: { ...sampleProductSheet, includePrice: false }, business: sampleBusiness, images: sampleImages, fonts: sampleFonts, photos: [] });
  assert.doesNotMatch(privatePrice, /PRECIO DE VENTA|120[,.]00|class="cover"/);
  assert.doesNotMatch(privatePrice, /PPP|Costo unitario|Existencias|stock/);
  assert.equal(productSheetFileName('../Fóco / "A"'), 'Ficha-Foco-A.pdf');
});
