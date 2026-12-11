import { isReceptionSession, isReceptionUser } from './types';
import type { CreateReceptionUser, ReceptionSession, ReceptionUser, TextSize } from './types';
import type { CatalogOperation, CatalogSnapshot } from './catalogTypes';
import { isReceptionSheet, type ReceptionSheet } from './catalogSheet';

const productionUrl = 'https://lumis.novaledbolivia.com';
export const RECEPTION_API_URL = (__DEV__ ? process.env.EXPO_PUBLIC_RECEPCION_API_URL?.trim() || productionUrl : productionUrl)
  .replace(/\/+$/, '');

class ReceptionApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function request(path: string, options: { method?: string; token?: string; body?: object; timeoutMs?: number; signal?: AbortSignal } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort);
  if (options.signal?.aborted) controller.abort();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 12000);
  try {
    const response = await fetch(RECEPTION_API_URL + '/api/recepcion' + path, {
      method: options.method ?? 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new ReceptionApiError(response.status,
      typeof payload?.error === 'string' ? payload.error : 'El servidor no pudo completar la solicitud.');
    return payload;
  } catch (error) {
    if (error instanceof ReceptionApiError) throw error;
    throw new ReceptionApiError(0, 'No se pudo conectar con Lumis. Inténtalo cuando vuelva internet.');
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abort);
  }
}

function readUser(payload: { user?: unknown } | null): ReceptionUser {
  if (isReceptionUser(payload?.user)) return payload.user;
  throw new ReceptionApiError(502, 'Lumis devolvió datos de usuario incompletos.');
}

export const receptionApi = {
  async readSheet(token: string, base64: string, scanId: string, signal: AbortSignal): Promise<ReceptionSheet> {
    const data = await request('/scan', { method: 'POST', token, body: { base64, scanId }, timeoutMs: 75000, signal });
    if (!isReceptionSheet(data?.sheet)) throw new ReceptionApiError(502, 'No se pudo leer una ficha válida. Continúa escribiendo o elige otra foto.');
    return data.sheet;
  },
  async login(username: string, password: string): Promise<ReceptionSession> {
    const data = await request('/login', { method: 'POST', body: { username: username.trim(), password } });
    if (!isReceptionSession(data)) throw new ReceptionApiError(502, 'Lumis devolvió una sesión incompleta.');
    return data;
  },
  async me(token: string): Promise<ReceptionUser> {
    return readUser(await request('/me', { token }));
  },
  async saveTextSize(token: string, textSize: TextSize): Promise<ReceptionUser> {
    return readUser(await request('/preferences', { method: 'PUT', token, body: { textSize } }));
  },
  async listUsers(token: string): Promise<ReceptionUser[]> {
    const data = await request('/users', { token });
    if (!Array.isArray(data?.users) || !data.users.every(isReceptionUser)) {
      throw new ReceptionApiError(502, 'Lumis devolvió una lista de usuarios incompleta.');
    }
    return data.users;
  },
  async createUser(token: string, input: CreateReceptionUser): Promise<ReceptionUser> {
    return readUser(await request('/users', { method: 'POST', token, body: input }));
  },
};

export function receptionCatalogApi(token: string, role: ReceptionUser['role']) {
  return {
    async fetchCatalog(): Promise<CatalogSnapshot> {
      const data = await request('/catalog', { token });
      if (!data || !Array.isArray(data.products) || !Array.isArray(data.categories) ||
          !Array.isArray(data.suppliers) || !Array.isArray(data.lots)) {
        throw new ReceptionApiError(502, 'Lumis devolvió un catálogo incompleto.');
      }
      if (data.role !== role) throw new ReceptionApiError(403, 'Tu rol de Recepción cambió.');
      if ((data.units !== undefined && (!Array.isArray(data.units) || !data.units.every((unit: unknown) => typeof unit === 'string'))) ||
          (data.costings !== undefined && !Array.isArray(data.costings))) {
        throw new ReceptionApiError(502, 'Lumis devolvió unidades o cálculos incompletos.');
      }
      return { products: data.products, categories: data.categories, suppliers: data.suppliers, lots: data.lots,
        units: data.units ?? [], costings: role === 'admin' ? data.costings ?? [] : [] };
    },
    async apply(operation: CatalogOperation): Promise<void> {
      const data = await request('/catalog/sync', {
        method: 'POST', token, body: operation, timeoutMs: 30000,
      });
      if (data?.ok !== true) throw new ReceptionApiError(502, 'Lumis no confirmó los cambios del catálogo.');
    },
    async fetchPhoto(productId: string, index = 0): Promise<{ base64: string; version: string }> {
      const data = await request(`/catalog/products/${encodeURIComponent(productId)}/photo` + (index ? '?index=' + index : ''), { token });
      if (typeof data?.base64 !== 'string' || typeof data?.version !== 'string') {
        throw new ReceptionApiError(502, 'Lumis no devolvió una foto válida.');
      }
      return data;
    },
  };
}
