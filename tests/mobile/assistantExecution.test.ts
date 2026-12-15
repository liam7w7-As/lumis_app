import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

test('la confirmación del asistente conserva claves, recupera resultados inciertos y comparte solo al pulsar Compartir', async () => {
  class ApiError extends Error {
    constructor(readonly status: number, message: string, readonly code: string) { super(message); }
  }
  const calls: { path: string; options: any }[] = [];
  const shared: string[] = [];
  let pdfFails = false, uncertain = false, receipt: { task: string; quoteId: number | null; saleId: number | null } | undefined;
  const record = { id: 21, clientName: 'David', branchName: null, includeSeal: false, includeSello: false };
  const imports: Record<string, unknown> = {
    'expo-sharing': { isAvailableAsync: async () => true, shareAsync: async (uri: string) => { shared.push(uri); } },
    './api': { ApiError, mediaUrl: (value: unknown) => value, requestOnline: async (path: string, options: any) => {
      calls.push({ path, options });
      if (options.method === 'POST') {
        if (uncertain) throw new ApiError(0, 'Se perdió la respuesta.', 'NETWORK_ERROR');
        if (path.endsWith('/inventory-changes')) return { data: { updated: options.body.changes.map((change: any) => ({ source: change.source, id: change.id })) } };
        return { data: { quote: { id: 21 }, sale: { id: 31 }, ok: true } };
      }
      if (path.startsWith('/api/assistant/tasks/receipts/')) {
        if (!receipt) throw new ApiError(404, 'Sin comprobante.', 'NOT_FOUND');
        return { data: receipt };
      }
      if (path === '/api/business') return { data: { business: { logo_url: null, sello_url: null } } };
      return { data: { quote: record, sale: record } };
    } },
    './documentBusiness': { documentBusiness: (value: unknown) => value },
    './documentFileName': { documentFileName: (kind: string) => kind + '-David-21' },
    './docAssets': { loadDocFonts: async () => ({}), loadDocImages: async () => ({}) },
    './deliveryDocument': { buildDeliveryNoteHtml: () => '<html>Venta</html>' },
    './quoteDocument': { buildQuoteHtml: () => '<html>Cotización</html>' },
    './pdfFile': { assertPdfAvailable: () => {}, generatePdfFile: async (_html: string, fileName: string) => {
      if (pdfFails) throw Error('No se pudo crear el PDF.');
      return { fileName, uri: 'file:///local/' + fileName + '.pdf' };
    } },
    '../offline/runtime': { rememberAssistantProduct: async () => {}, refreshAssistantRecords: async () => {} },
  };
  const { outputText } = ts.transpileModule(readFileSync(new URL('../../apps/mobile/src/lib/assistantExecution.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, require: (name: string) => { assert.ok(name in imports, name); return imports[name]; } });
  const signal = new AbortController().signal;
  const items = [{ description: 'Foco', quantity: 1, unit: 'Unidad', unitPrice: 12 }];
  const clientDetails = { name: 'David', phone: null, email: null, address: null, nit: null };
  const quote = { kind: 'draft_quote', clientId: null, clientDetails, total: 12, items };
  const result = await exports.confirmAssistantWrite(quote, 'stable-quote-operation', 'token', signal);
  const write = calls.find(call => call.options.method === 'POST')!;
  assert.equal(write.path, '/api/quotes');
  assert.equal(write.options.headers['X-Lumis-Assistant-Task'], 'draft_quote');
  assert.equal(write.options.headers['X-Lumis-Operation-Id'], 'stable-quote-operation');
  assert.equal(write.options.body.clientDetails.name, 'David');
  assert.equal(write.options.body.solicitud_id, 'stable-quote-operation');
  assert.equal(shared.length, 0);
  await exports.shareAssistantPdf(result.pdf);
  assert.equal(shared.length, 1);

  calls.length = 0;
  await exports.confirmAssistantWrite({ ...quote, kind: 'draft_sale', paymentMethod: 'por_pagar', initialPayment: 3, includeSeal: true }, 'stable-sale-operation', 'token', signal);
  const sale = calls.find(call => call.options.method === 'POST')!;
  assert.equal(sale.path, '/api/sales');
  assert.equal(sale.options.body.metodoPago, 'por_pagar');
  assert.equal(sale.options.body.pagoInicial, 3);
  assert.equal(sale.options.body.includeSello, true);
  assert.equal(sale.options.body.includeSeal, undefined);
  assert.equal(shared.length, 1);

  calls.length = 0;
  pdfFails = true;
  const version = 'a'.repeat(64);
  const edit = { kind: 'edit_quote', id: 21, version, total: 0, patch: { notes: 'Validez 10 días' },
    changes: [{ action: 'update', id: 100, fields: { unitPrice: 0 } }] };
  const edited = await exports.confirmAssistantWrite(edit, 'stable-edit-operation', 'token', signal);
  assert.equal(edited.pdf, undefined);
  assert.match(edited.message, /actualizada/);
  assert.ok(edited.documents.some((document: any) => document.preview));
  const editWrite = calls.find(call => call.options.method === 'POST')!;
  assert.equal(editWrite.options.headers['X-Lumis-Base-Version'], version);
  assert.equal(editWrite.options.body.changes[0].fields.unitPrice, 0);
  assert.equal(calls.filter(call => call.options.method === 'POST').length, 1, 'Un fallo de PDF nunca repite la escritura.');

  calls.length = 0;
  uncertain = true;
  receipt = { task: 'convert_quote', quoteId: 21, saleId: 31 };
  const converted = await exports.confirmAssistantWrite({ kind: 'convert_quote', id: 21, version, paymentMethod: 'qr' }, 'stable-convert', 'token', signal);
  assert.match(converted.message, /venta #31/);
  assert.equal(calls.filter(call => call.options.method === 'POST').length, 1);
  assert.equal(calls[0].options.headers['X-Lumis-Base-Version'], version);
  receipt = undefined;
  await assert.rejects(exports.confirmAssistantWrite(edit, 'stable-unknown-edit', 'token', signal), /Se perdió la respuesta/);
  uncertain = false; calls.length = 0;
  const changed = await exports.confirmAssistantWrite({ kind: 'edit_inventory', changes: [{ source: 'reception', id: 'reception-id', version,
    patch: { useAttachedCover: true }, photoBase64: 'attached-photo' }] }, 'stable-inventory-operation', 'token', signal);
  assert.match(changed.message, /1 producto/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/assistant/tasks/inventory-changes');
  assert.equal(calls[0].options.body.operationId, 'stable-inventory-operation');
  assert.equal(calls[0].options.body.changes[0].photoBase64, 'attached-photo');
  assert.equal(calls[0].options.headers['X-Lumis-Assistant-Task'], 'edit_inventory');
});
