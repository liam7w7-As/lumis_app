import assert from 'node:assert/strict';
import test from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { parseCatalogFile } from '../../apps/mobile/src/supplierCatalog/import/parser';
import { parseAssistantSpreadsheet } from '../../apps/mobile/src/lib/assistantImportFile';
import { loadCatalogExportPhotos } from '../../apps/mobile/src/supplierCatalog/export/photos';
import type { SupplierCatalogItem } from '../../apps/api/src/contracts/supplierCatalog';
import { publicCatalogProducts } from '../../apps/mobile/src/supplierCatalog/export/model';
import { buildSupplierCatalogExportHtml } from '../../apps/mobile/src/supplierCatalog/export/html';
import type { DocBusiness } from '../../apps/mobile/src/lib/quoteDocument';
import type { DocFonts, DocImages } from '../../apps/mobile/src/lib/docAssets';

const cell = (id: string, value: string) => `<c r="${id}" t="inlineStr"><is><t>${value}</t></is></c>`;
function fixture(anchor = '<xdr:oneCellAnchor><xdr:from><xdr:row>3</xdr:row></xdr:from><xdr:pic><xdr:blipFill><a:blip r:embed="photo"/></xdr:blipFill></xdr:pic></xdr:oneCellAnchor>', target = '../media/product.png', mode = '') {
  const xml: Record<string, string> = {
    'xl/workbook.xml': '<workbook xmlns:r="relationships"><sheets><sheet name="Lista" r:id="sheet"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="sheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet xmlns:r="relationships"><sheetData><row r="1">${cell('A1','Nombre')}${cell('B1','Costo')}${cell('C1','Precio venta')}${cell('D1','Cantidad')}</row><row r="4">${cell('A4','Panel')}${cell('B4','Bs. 42,50')}${cell('C4','0')}${cell('D4','2')}</row></sheetData><drawing r:id="drawing"/></worksheet>`,
    'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships><Relationship Id="drawing" Target="../drawings/drawing1.xml"/></Relationships>',
    'xl/drawings/drawing1.xml': `<xdr:wsDr xmlns:xdr="drawing" xmlns:a="drawing-main" xmlns:r="relationships">${anchor}</xdr:wsDr>`,
    'xl/drawings/_rels/drawing1.xml.rels': `<Relationships><Relationship Id="photo" Target="${target}" ${mode}/></Relationships>`,
  };
  const png = Uint8Array.of(137,80,78,71,13,10,26,10,1,2,3);
  return { bytes: zipSync({ ...Object.fromEntries(Object.entries(xml).map(([name,text]) => [name,strToU8(text)])), 'xl/media/product.png': png }), png };
}

test('la lectura de Excel vincula la imagen a la fila real y separa costo, precio de venta y cantidad', () => {
  const { bytes, png } = fixture();
  const result = parseAssistantSpreadsheet(bytes, 'compra.xlsx');
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].rowNumber, 4);
  assert.equal(result.rows[0].cost, 42.5);
  assert.equal(result.rows[0].salePrice, 0);
  assert.equal(result.rows[0].quantity, 2);
  assert.equal(result.rows[0].image?.mimeType, 'image/png');
  assert.deepEqual(result.rows[0].image?.bytes, png);
  assert.deepEqual(result.warnings, []);
});

test('no descarga vínculos externos ni acepta relaciones que escapan del paquete', () => {
  for (const [target,mode] of [['https://example.com/photo.png','TargetMode="External"'], ['../../../xl/media/product.png',''], ['../media/product.png#foo','']]) {
    const result = parseAssistantSpreadsheet(fixture(undefined,target,mode).bytes, 'compra.xlsx');
    assert.equal(result.rows[0].image, undefined);
  }
});

test('varias imágenes o imágenes que abarcan varias filas quedan sin asociar y avisan', () => {
  const single = '<xdr:oneCellAnchor><xdr:from><xdr:row>3</xdr:row></xdr:from><xdr:pic><xdr:blipFill><a:blip r:embed="photo"/></xdr:blipFill></xdr:pic></xdr:oneCellAnchor>';
  const double = '<xdr:twoCellAnchor><xdr:from><xdr:row>3</xdr:row></xdr:from><xdr:to><xdr:row>6</xdr:row><xdr:rowOff>10</xdr:rowOff></xdr:to><xdr:pic><xdr:blipFill><a:blip r:embed="photo"/></xdr:blipFill></xdr:pic></xdr:twoCellAnchor>';
  for (const anchors of [single+single, double]) {
    const result = parseAssistantSpreadsheet(fixture(anchors).bytes, 'compra.xlsx');
    assert.equal(result.rows[0].image, undefined);
    assert.ok(result.warnings.length);
  }
});

test('CSV conserva ausencias y precios ambiguos vacíos; el costo no sustituye al precio de venta', () => {
  const result = parseAssistantSpreadsheet(strToU8('Nombre;Costo;Cantidad\nFoco;1,234;null\nOtro;0;3,5'), 'compra.csv');
  assert.equal(result.rows[0].cost, null);
  assert.equal(result.rows[0].salePrice, null);
  assert.equal(result.rows[0].quantity, null);
  assert.equal(result.rows[1].cost, 0);
  assert.equal(result.rows[1].quantity, 3.5);
  assert.match(result.warnings[0], /fila 2/);
});

test('imágenes conservan la validación CRC y los límites del lector existente', () => {
  const { bytes } = fixture();
  const corrupted = new Uint8Array(bytes), view = new DataView(corrupted.buffer);
  for (let at=0; at<corrupted.length-46; at++) {
    if (view.getUint32(at,true) !== 0x02014b50) continue;
    const length=view.getUint16(at+28,true), name=new TextDecoder().decode(corrupted.subarray(at+46,at+46+length));
    if (name==='xl/media/product.png') { view.setUint32(at+16,0,true); break; }
  }
  assert.throws(() => parseCatalogFile(corrupted, 'compra.xlsx'), /dañado/);
});

test('la exportación verifica versión y no carga imágenes después de cancelar', async () => {
  const item = {id:'a',photoVersion:'v1'} as SupplierCatalogItem;
  let calls=0;
  await assert.rejects(loadCatalogExportPhotos([item], async () => { calls++; return {base64:'/9j/YQ==',version:'v1'}; }, () => false), /canceló/);
  assert.equal(calls,0);
  await assert.rejects(loadCatalogExportPhotos([item], async () => ({base64:'/9j/YQ==',version:'v2'}), () => true), /cambió/);
  const result=await loadCatalogExportPhotos([item], async () => ({base64:'/9j/YQ==',version:'v1'}), () => true);
  assert.equal(result.get('a'),'data:image/jpeg;base64,/9j/YQ==');
});

test('el PDF comercial incluye imágenes válidas sin exponer el costo ni permitir URLs externas', () => {
  const item = {id:'a',catalogId:'c',sku:'sku',name:'Panel',description:'',unit:'Unidad',brand:'',origin:'',salePrice:12,supplierPrice:5} as SupplierCatalogItem;
  const products=publicCatalogProducts([item],'c',{photos:new Map([['a','data:image/jpeg;base64,/9j/YQ==']])});
  const input={title:'Lista',business:{nombre:'Mi negocio',color_primario:'#5842f4'} as DocBusiness,products,currency:'Bs.',date:new Date(2026,11,15),revision:1,fonts:{} as DocFonts,images:{} as DocImages};
  const html=buildSupplierCatalogExportHtml(input);
  assert.match(html,/<th>Foto<\/th>/);
  assert.match(html,/<img src="data:image\/jpeg;base64,\/9j\/YQ=="/);
  assert.equal(JSON.stringify(products).includes('supplierPrice'),false);
  products[0].photo='https://untrusted.example/image.png';
  const safe=buildSupplierCatalogExportHtml(input);
  assert.equal(safe.includes('<th>Foto</th>'),false);
  assert.equal(safe.includes('untrusted.example'),false);
});
