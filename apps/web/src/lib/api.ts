export class WebApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: Record<string, string[]>) {
    super(message); this.name = 'WebApiError';
  }
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown;
  accountId?: number;
  signal?: AbortSignal; timeoutMs?: number; operationId?: string; baseVersion?: string; assistantTaskId?: string;
};
export type WebReply<T> = { data: T; headers: Headers };

/** Same-origin transport. Tokens are supplied by the session layer, never read from browser storage. */
export function createWebApi(fetcher: typeof fetch = fetch) {
  let accountId: number | null = null, epoch = 0;
  const listeners = new Set<(error: WebApiError) => void>();
  async function request<T>(path: string, options: RequestOptions = {}): Promise<WebReply<T>> {
    if (!/^\/api\/[a-zA-Z0-9/_-]+(?:\?[^#]*)?$/.test(path)) throw new WebApiError(0, 'La dirección de la solicitud no es válida.', 'INVALID_PATH');
    if (options.accountId !== undefined && options.accountId !== accountId) throw new WebApiError(409, 'La cuenta cambió. Vuelve a cargar los datos antes de continuar.', 'SESSION_CHANGED');
    const controller = new AbortController();
    const requestEpoch = epoch;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, options.timeoutMs ?? 20000);
    const cancel = () => controller.abort();
    options.signal?.addEventListener('abort', cancel, { once: true });
    if (options.signal?.aborted) controller.abort();
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (accountId !== null) headers['X-Lumis-Account-Id'] = String(accountId);
      if (options.body !== undefined) headers['Content-Type'] = 'application/json';
      if (options.operationId) headers['X-Lumis-Operation-Id'] = options.operationId;
      if (options.baseVersion) headers['X-Lumis-Base-Version'] = options.baseVersion;
      if (options.assistantTaskId) headers['X-Lumis-Assistant-Task'] = options.assistantTaskId;
      const response = await fetcher(path, { method: options.method ?? 'GET', headers, signal: controller.signal,
        credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}) });
      if (response.status === 204 && response.ok) return { data: undefined as T, headers: response.headers };
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new WebApiError(response.status, 'Lumis devolvió una respuesta que no se pudo leer. Intenta nuevamente.', 'INVALID_RESPONSE');
      }
      let result;
      try { result = await response.json(); } catch {
        throw new WebApiError(response.status, 'La respuesta de Lumis está incompleta. Intenta nuevamente.', 'INVALID_RESPONSE');
      }
      if (!response.ok) {
        const error = new WebApiError(response.status, typeof result?.error === 'string' ? result.error : 'No se pudo completar la operación.',
          typeof result?.code === 'string' ? result.code : undefined, result?.details);
        if (requestEpoch === epoch && !['/api/auth/login', '/api/auth/register', '/api/auth/logout'].includes(path)) listeners.forEach(listener => listener(error));
        throw error;
      }
      return { data: result as T, headers: response.headers };
    } catch (error) {
      if (error instanceof WebApiError) throw error;
      if (options.signal?.aborted) throw new DOMException('Operación cancelada.', 'AbortError');
      throw new WebApiError(0, timedOut ? 'La conexión está tardando más de lo esperado. Intenta nuevamente.'
        : 'No se pudo conectar con Lumis. Revisa tu conexión e intenta nuevamente.', timedOut ? 'API_TIMEOUT' : 'NETWORK_ERROR');
    } finally {
      clearTimeout(timer); options.signal?.removeEventListener('abort', cancel);
    }
  }
  async function health(signal?: AbortSignal) {
    const { data } = await request<{ ok: boolean; service: string; time: string }>('/api/health', { signal, timeoutMs: 10000 });
    if (data?.ok !== true || data.service !== 'lumis-api') throw new WebApiError(502, 'No se pudo verificar el servicio de Lumis.', 'INVALID_SERVICE');
    return data;
  }
  return { request, health,
    changeSession(id: number | null) { accountId = id; epoch++; },
    subscribeErrors(listener: (error: WebApiError) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

export const webApi = createWebApi();
