import type { ProductSheetProposal, ProductSheetResponse } from '../../../api/src/contracts/assistantProductSheet';
import { ApiError, mediaUrl, requestOnline, type Business } from './api';
import { productSheetPath } from './assistantProductSheet';
import { loadDocFonts, loadDocImages } from './docAssets';
import { documentBusiness } from './documentBusiness';
import { generatePdfFile } from './pdfFile';
import { buildProductSheetHtml, productSheetFileName } from './productSheetDocument';
import type { AssistantCompletion } from './assistantExecution';

function inlinePhoto(base64?: string): string {
  if (!base64 || base64.length > 666668 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw Error('La foto no está disponible. Adjunta de nuevo la imagen original.');
  const type = base64.startsWith('/9j/') ? 'jpeg' : base64.startsWith('iVBORw0KGgo') ? 'png' : undefined;
  if (!type) throw Error('La foto debe ser JPEG o PNG.');
  return 'data:image/' + type + ';base64,' + base64;
}

export async function createAssistantProductSheet(proposal: ProductSheetProposal, token: string, signal: AbortSignal, attachedPhoto?: string): Promise<AssistantCompletion> {
  const read = async <T>(path: string) => (await requestOnline<T>(path, { token, signal })).data;
  const verify = async () => {
    const current = await read<ProductSheetResponse>(productSheetPath(proposal.product.source, proposal.product.id));
    if (current.version !== proposal.version) throw new ApiError(409,
      'El producto cambió desde la revisión. Pídeme preparar de nuevo la ficha con sus datos actuales.', 'ASSISTANT_SHEET_CHANGED');
  };
  await verify();
  const [{ business }, fonts, photos] = await Promise.all([
    read<{ business: Business }>('/api/business'), loadDocFonts(),
    proposal.photo === 'attached' ? Promise.resolve([inlinePhoto(attachedPhoto)]) : proposal.photo === 'stored'
      ? Promise.all(Array.from({ length: Math.min(6, proposal.product.photoCount) }, async (_, index) => {
        const photo = await read<{ base64: string; version: string }>(proposal.product.source === 'products'
          ? '/api/product-media/articles/' + encodeURIComponent(proposal.product.id)
          : '/api/modules/recepcion/catalog/products/' + encodeURIComponent(proposal.product.id) + '/photo' + (index ? '?index=' + index : ''));
        if (photo.version !== proposal.product.photoVersion) throw new ApiError(409,
          'Las fotos cambiaron. Pídeme preparar de nuevo la ficha para usar la portada actual.', 'ASSISTANT_SHEET_CHANGED');
        return inlinePhoto(photo.base64);
      })) : Promise.resolve([] as string[]),
  ]);
  const images = await loadDocImages({ token, includeSeal: false, logoUrl: mediaUrl(business.logo_url), selloUrl: null });
  if (signal.aborted) throw Error('La generación de la ficha fue cancelada.');
  // Recheck access and the snapshot after loading protected photos and branding.
  await verify();
  const html = buildProductSheetHtml({ proposal, business: documentBusiness(business), images, fonts, photos });
  const pdf = await generatePdfFile(html, productSheetFileName(proposal.product.name), { width: 595.28, height: 841.89 });
  return { message: 'Ficha comercial de ' + proposal.product.name + ' lista para ver y compartir.', pdf };
}
