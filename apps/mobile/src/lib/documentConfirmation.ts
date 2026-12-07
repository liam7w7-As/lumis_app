import { getOfflineGateway, offlineRequest, type Gateway } from '../offline/bridge';

export interface DocumentConfirmation {
  kind: 'quote' | 'sale' | 'delivery';
  id: number;
  number: string | number;
}
type ObservableGateway = Gateway & { subscribe(listener: () => void): () => void };
const observable = (gateway: Gateway): gateway is ObservableGateway => 'subscribe' in gateway && typeof gateway.subscribe === 'function';
const provisional = (value: unknown) => typeof value === 'string' && /^P-/i.test(value.trim());

/** Observe only this document through the local gateway; no HTTP polling or PDF regeneration for unrelated changes. */
export function watchDocumentConfirmation(document: DocumentConfirmation | undefined, token: string, confirmed: () => void): () => void {
  if (!document || !provisional(document.number)) return () => {};
  const gateway = getOfflineGateway(token);
  if (!gateway || !observable(gateway)) return () => {};
  let active = true, reading = false, again = false;
  let unsubscribe = () => {};
  const stop = () => { active = false; unsubscribe(); };
  const check = async () => {
    if (!active) return;
    if (getOfflineGateway(token) !== gateway) { stop(); return; }
    if (reading) { again = true; return; }
    reading = true;
    try {
      // This detail already exists in the local cache that supplied the provisional PDF.
      // The bridge enforces that this token still owns the active gateway.
      const pending = offlineRequest(`/api/${document.kind === 'quote' ? 'quotes' : 'sales'}/${document.id}`, { token });
      if (!pending) { stop(); return; }
      const result = await pending;
      if (!active) return;
      if (getOfflineGateway(token) !== gateway) { stop(); return; }
      const source = document.kind === 'quote' ? result?.quote
        : document.kind === 'delivery' ? result?.sale?.deliverySnapshot ?? result?.sale : result?.sale;
      const number = source?.number;
      if (number !== undefined && number !== null && String(number).trim() && !provisional(number) && String(number) !== String(document.number)) {
        stop(); confirmed();
      }
    } catch { stop(); /* A removed/unavailable document never starts a PDF/HTTP retry loop. */ }
    finally { reading = false; if (active && again) { again = false; void check(); } }
  };
  unsubscribe = gateway.subscribe(() => { void check(); });
  void check(); // Also catches confirmation that completed while fonts/images/PDF generation were loading.
  return stop;
}
