import assert from 'node:assert/strict';
import test from 'node:test';
import { getOfflineGateway, setOfflineGateway, type Gateway } from '../../apps/mobile/src/offline/bridge';
import { watchDocumentConfirmation } from '../../apps/mobile/src/lib/documentConfirmation';

const settle = () => new Promise(resolve => setImmediate(resolve));
function local() {
  const listeners = new Set<() => void>(), requests: { path: string; token?: string }[] = [];
  let number: string | number = 'P-LOCAL-1', delivery: string | number = 'P-LOCAL-2';
  let response: (() => Promise<any>) | null = null;
  const gateway = { status: () => ({ online: false, syncing: false, pending: 1, errors: 0, preparing: false }),
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    request: async (path: string, options: { token?: string }) => { requests.push({ path, token: options.token });
      if (response) return response(); return { quote: { number }, sale: { number, deliverySnapshot: { number: delivery } } }; } } satisfies Gateway & { subscribe(listener: () => void): () => void };
  setOfflineGateway(gateway, 'session');
  return { gateway, requests, listeners, emit() { listeners.forEach(listener => listener()); },
    number(value: string | number) { number = value; }, delivery(value: string | number) { delivery = value; }, pending(fn: () => Promise<any>) { response = fn; } };
}

test('solo el paso provisional a confirmado del documento observado notifica una vez; offline/polling ajeno no recargan', async () => {
  const state = local(); let changed = 0;
  const stop = watchDocumentConfirmation({ kind: 'quote', id: 1234567890000, number: 'P-LOCAL-1' }, 'session', () => { changed++; });
  await settle(); state.emit(); state.emit(); await settle(); assert.equal(changed, 0);
  assert.ok(state.requests.every(request => request.path === '/api/quotes/1234567890000' && request.token === 'session'));
  state.number(1); state.emit(); await settle(); assert.equal(changed, 1); assert.equal(state.listeners.size, 0);
  state.emit(); await settle(); assert.equal(changed, 1); stop(); setOfflineGateway(null, null);
});

test('detecta confirmación ya terminada al suscribirse y conserva numeración propia de entrega', async () => {
  const state = local(); state.number(5); state.delivery(17); let changed = 0;
  watchDocumentConfirmation({ kind: 'delivery', id: 456, number: 'P-LOCAL-2' }, 'session', () => { changed++; });
  await settle(); assert.equal(changed, 1); assert.equal(state.requests[0].path, '/api/sales/456');
  const before = state.requests.length;
  watchDocumentConfirmation({ kind: 'quote', id: 123, number: 1 }, 'session', () => { throw Error('Ya estaba confirmado'); });
  watchDocumentConfirmation(undefined, 'session', () => { throw Error('Sin documento'); });
  await settle(); assert.equal(state.requests.length, before); setOfflineGateway(null, null);
});

test('blur, token reemplazado y gateway cambiado ignoran respuestas locales tardías', async () => {
  for (const reason of ['blur', 'token', 'gateway'] as const) {
    const state = local(); let finish!: (value: any) => void, changed = 0;
    state.pending(() => new Promise(resolve => { finish = resolve; }));
    const stop = watchDocumentConfirmation({ kind: 'sale', id: 1, number: 'P-LOCAL-1' }, 'session', () => { changed++; });
    if (reason === 'blur') stop();
    if (reason === 'token') setOfflineGateway(state.gateway, 'other-token');
    if (reason === 'gateway') setOfflineGateway({ ...state.gateway }, 'session');
    finish({ sale: { number: 1 } }); await settle(); assert.equal(changed, 0, reason); stop();
  }
  setOfflineGateway(null, null); assert.equal(getOfflineGateway('session'), null);
});
