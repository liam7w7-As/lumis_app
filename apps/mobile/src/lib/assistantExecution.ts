import * as Sharing from 'expo-sharing';
import { ApiError, mediaUrl, requestOnline, type Business, type Product, type SaleDetail } from './api';
import type { AssistantDocument, AssistantWrite } from './assistantBusiness';
import { documentBusiness } from './documentBusiness';
import { documentFileName } from './documentFileName';
import { loadDocFonts, loadDocImages } from './docAssets';
import { buildDeliveryNoteHtml } from './deliveryDocument';
import { assertPdfAvailable, generatePdfFile, type PreparedPdf } from './pdfFile';
import { rememberAssistantProduct, refreshAssistantRecords } from '../offline/runtime';

export type AssistantCompletion = { message: string; documents?: AssistantDocument[]; pdf?: PreparedPdf };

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
    case 'change_prices': {
      const { data } = await post<{ products: Product[] }>('/api/assistant/tasks/prices', { operationId, changes: task.changes });
      void Promise.all(data.products.map(product => rememberAssistantProduct(token, product))).catch(() => {});
      return { message: `Precios actualizados en ${data.products.length} ${data.products.length === 1 ? 'producto' : 'productos'}.` };
    }
    case 'draft_quote': {
      const id = await post<{ quote: { id: number } }>('/api/quotes', {
        clientId: task.clientId, items: task.items, solicitud_id: operationId,
      }).then(result => result.data.quote.id, async problem => {
        const receipt = await reconcile(problem);
        if (!receipt.quoteId) throw problem;
        return receipt.quoteId;
      });
      void refreshAssistantRecords(token).catch(() => {});
      return { message: `Cotización #${id} guardada como borrador.`, documents: [{ kind: 'quote', id, label: 'Ver cotización' }] };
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
