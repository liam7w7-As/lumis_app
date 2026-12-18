import * as Sharing from 'expo-sharing';
import { ApiError, mediaUrl, requestOnline, type Business, type Product, type QuoteDetail, type SaleDetail } from './api';
import type { AssistantDocument, AssistantWrite } from './assistantBusiness';
import { documentBusiness } from './documentBusiness';
import { documentFileName } from './documentFileName';
import { loadDocFonts, loadDocImages } from './docAssets';
import { buildDeliveryNoteHtml } from './deliveryDocument';
import { buildQuoteHtml } from './quoteDocument';
import { assertPdfAvailable, generatePdfFile, type PreparedPdf } from './pdfFile';
import { rememberAssistantProduct, refreshAssistantRecords } from '../offline/runtime';

export type AssistantCompletion = { message: string; documents?: AssistantDocument[]; pdf?: PreparedPdf };

async function documentCompletion(kind: 'quote' | 'sale', id: number, message: string, token: string, signal: AbortSignal): Promise<AssistantCompletion> {
  const documents: AssistantDocument[] = [
    { kind, id, label: kind === 'quote' ? 'Ver cotización' : 'Ver venta' },
    { kind, id, label: 'Ver PDF', preview: true },
  ];
  try {
    const [{ data }, { data: { business } }, fonts] = await Promise.all([
      requestOnline<{ quote?: QuoteDetail; sale?: SaleDetail }>('/api/' + (kind === 'quote' ? 'quotes/' : 'sales/') + id, { token, signal }),
      requestOnline<{ business: Business }>('/api/business', { token, signal }), loadDocFonts(),
    ]);
    const document = kind === 'quote' ? data.quote! : data.sale!;
    const includeSeal = kind === 'quote' ? data.quote!.includeSeal : data.sale!.includeSello;
    const images = await loadDocImages({ token, includeSeal, logoUrl: mediaUrl(business.logo_url), selloUrl: mediaUrl(business.sello_url) });
    const base = { business: documentBusiness(business), branchName: document.branchName, fonts, images };
    const html = kind === 'quote' ? buildQuoteHtml({ ...base, quote: data.quote! })
      : buildDeliveryNoteHtml({ ...base, sale: data.sale!, documentType: 'sale', showPaymentSummary: false, deliveryLayout: 'lumis' });
    const pdf = await generatePdfFile(html, documentFileName(kind, document));
    return { message, documents, pdf };
  } catch {
    // The document is already committed. A failed PDF cannot turn this into a second confirmation.
    return { message: message + ' Puedes abrir su vista previa para generar el PDF.', documents };
  }
}

export async function confirmAssistantWrite(task: AssistantWrite, operationId: string, token: string, signal: AbortSignal): Promise<AssistantCompletion> {
  const read = <T>(path: string) => requestOnline<T>(path, { token, signal });
  const post = <T>(path: string, body: unknown, version?: string) => requestOnline<T>(path, {
    token, signal, method: 'POST', body, headers: {
      'X-Lumis-Operation-Id': operationId,
      'X-Lumis-Assistant-Task': task.kind,
      ...(version ? { 'X-Lumis-Base-Version': version } : {}),
    },
  });
  const reconcile = async (problem: unknown) => {
    if (signal.aborted || !(problem instanceof ApiError) || !['OFFLINE_OUTCOME_UNKNOWN', 'OFFLINE_OPERATION_PENDING', 'TIMEOUT', 'NETWORK_ERROR'].includes(problem.code ?? '')) throw problem;
    const verified = await read<{ task: string; quoteId: number | null; saleId: number | null }>('/api/assistant/tasks/receipts/' + operationId).catch(() => null);
    if (!verified || verified.data.task !== task.kind) throw problem;
    return verified.data;
  };
  switch (task.kind) {
    case 'edit_inventory': {
      const { data } = await post<{ updated: { source: string; id: string }[] }>('/api/assistant/tasks/inventory-changes', { operationId, changes: task.changes });
      if (task.changes.some(change => change.source === 'articles')) void refreshAssistantRecords(token).catch(() => {});
      return { message: `Cambios guardados en ${data.updated.length} ${data.updated.length === 1 ? 'producto' : 'productos'}.` };
    }
    case 'change_prices': {
      const { data } = await post<{ products: Product[] }>('/api/assistant/tasks/prices', { operationId, changes: task.changes });
      void Promise.all(data.products.map(product => rememberAssistantProduct(token, product))).catch(() => {});
      return { message: `Precios actualizados en ${data.products.length} ${data.products.length === 1 ? 'producto' : 'productos'}.` };
    }
    case 'draft_quote': {
      const { kind: _kind, total: _total, ...fields } = task;
      const id = await post<{ quote: { id: number } }>('/api/quotes', {
        ...fields, solicitud_id: operationId,
      }).then(result => result.data.quote.id, async problem => {
        const receipt = await reconcile(problem);
        if (!receipt.quoteId) throw problem;
        return receipt.quoteId;
      });
      void refreshAssistantRecords(token).catch(() => {});
      return documentCompletion('quote', id, `Cotización #${id} guardada como borrador.`, token, signal);
    }
    case 'draft_sale': {
      const { kind: _kind, total: _total, paymentMethod, initialPayment, includeSeal, ...fields } = task;
      const id = await post<{ sale: { id: number } }>('/api/sales', { ...fields, metodoPago: paymentMethod,
        ...(includeSeal === undefined ? {} : { includeSello: includeSeal }), ...(initialPayment ? { pagoInicial: initialPayment } : {}) })
        .then(result => result.data.sale.id, async problem => {
          const receipt = await reconcile(problem);
          if (!receipt.saleId) throw problem;
          return receipt.saleId;
        });
      void refreshAssistantRecords(token).catch(() => {});
      return documentCompletion('sale', id, `Venta #${id} guardada.`, token, signal);
    }
    case 'edit_quote': case 'edit_sale': {
      const kind = task.kind === 'edit_quote' ? 'quote' : 'sale';
      await post('/api/' + (kind === 'quote' ? 'quotes/' : 'sales/') + task.id + '/assistant-edit', {
        patch: task.patch, changes: task.changes,
      }, task.version).catch(async problem => {
        const receipt = await reconcile(problem);
        if ((kind === 'quote' ? receipt.quoteId : receipt.saleId) !== task.id) throw problem;
      });
      void refreshAssistantRecords(token).catch(() => {});
      return documentCompletion(kind, task.id, `${kind === 'quote' ? 'Cotización' : 'Venta'} #${task.id} actualizada.`, token, signal);
    }
    case 'convert_quote': {
      const id = await post<{ sale: { id: number } }>('/api/sales/from-quote', { quoteId: task.id, metodoPago: task.paymentMethod,
        ...(task.initialPayment ? { pagoInicial: task.initialPayment } : {}) }, task.version)
        .then(result => result.data.sale.id, async problem => {
          const receipt = await reconcile(problem);
          if (receipt.quoteId !== task.id || !receipt.saleId) throw problem;
          return receipt.saleId;
        });
      void refreshAssistantRecords(token).catch(() => {});
      return documentCompletion('sale', id, `Cotización #${task.id} convertida en venta #${id}.`, token, signal);
    }
    case 'add_payment': {
      await post('/api/sales/' + task.id + '/payments', { monto: task.monto }, task.version).catch(async problem => {
        if ((await reconcile(problem)).saleId !== task.id) throw problem;
      });
      void refreshAssistantRecords(token).catch(() => {});
      return { message: `Abono registrado en la venta #${task.id}.`, documents: [{ kind: 'sale', id: task.id, label: 'Ver venta y saldo' }] };
    }
    case 'delivery': {
      if (!task.delivered) {
        await post('/api/sales/' + task.id + '/deliver', {}, task.version).catch(async problem => {
          if ((await reconcile(problem)).saleId !== task.id) throw problem;
        });
        void refreshAssistantRecords(token).catch(() => {});
      }
      const documents: AssistantDocument[] = [{ kind: 'delivery', id: task.id, label: 'Ver nota de entrega' }];
      try {
        const [{ data: { sale } }, { data: { business } }, fonts] = await Promise.all([
          read<{ sale: SaleDetail }>('/api/sales/' + task.id), read<{ business: Business }>('/api/business'), loadDocFonts(),
        ]);
        const images = await loadDocImages({ token, includeSeal: sale.includeSello,
          logoUrl: mediaUrl(business?.logo_url), selloUrl: mediaUrl(business?.sello_url) });
        const delivery = { ...sale, ...sale.deliverySnapshot, includeSello: sale.includeSello, includeSignature: sale.includeSignature, showNotes: sale.showNotes, notes: sale.notes };
        const html = buildDeliveryNoteHtml({ documentType: 'delivery', sale: delivery, business: documentBusiness(business),
          branchName: delivery.branchName, images, fonts, deliverySignature: { mode: 'asesor', name: '' }, deliveryLayout: 'lumis' });
        const pdf = await generatePdfFile(html, documentFileName('delivery', delivery));
        return { message: `Nota de entrega #${delivery.number ?? delivery.id} lista.`, pdf, documents };
      } catch {
        return { message: 'La entrega quedó registrada. Puedes abrir la nota para regenerar su PDF.', documents };
      }
    }
    case 'edit_supplier':
      await post('/api/modules/recepcion/catalog/sync', task.operation);
      return { message: 'Proveedor actualizado en Recepción.' };
    case 'receive_lot':
      await post('/api/modules/recepcion/catalog/sync', task.operation);
      return { message: 'Lote registrado en Recepción.' };
  }
}

export async function shareAssistantPdf(pdf: PreparedPdf) {
  assertPdfAvailable(pdf);
  if (!await Sharing.isAvailableAsync()) throw Error('Compartir archivos no está disponible en este dispositivo.');
  await Sharing.shareAsync(pdf.uri, { mimeType: 'application/pdf', UTI: '.pdf', dialogTitle: pdf.fileName });
}
