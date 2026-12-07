import type { SupplierCatalogScanResult } from '../../../../api/src/contracts/supplierCatalogScan';
import { cleanImportCell, IMPORT_FIELDS, type ImportField } from '../import/model';
import { SUPPLIER_CATALOG_LIMITS } from '../../../../api/src/contracts/supplierCatalog';
import { CATALOG_SCAN_MAX_PAGES, emptyCatalogScanDraft, type CatalogScanDraft, type CatalogScanPage, type CatalogScanRow } from './types';

export interface CatalogScanSessionState {
  draft: CatalogScanDraft;
  ready: boolean;
  reading: boolean;
  progress: { current: number; total: number } | null;
  error: string | null;
}
interface DraftStorage {
  readDraft(key: string): Promise<string | null>;
  writeDraft(key: string, payload: string): Promise<void>;
  deleteDraft(key: string): Promise<void>;
}
const interrupted = 'La lectura se interrumpió. Reintenta esta página para recuperar el resultado sin descontar otro escaneo completado.';
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const message = (error: unknown) => error instanceof Error ? error.message : 'No se pudo completar la lectura. Reintenta la misma página.';

function decodeDraft(payload: string | null): CatalogScanDraft {
  if (!payload) return emptyCatalogScanDraft();
  const invalid = () => new Error('No se pudo leer el borrador guardado. Sus archivos siguen conservados en este teléfono.');
  let value: CatalogScanDraft;
  try { value = JSON.parse(payload) as CatalogScanDraft; } catch { throw invalid(); }
  if (!value || value.version !== 1 || !Array.isArray(value.pages) || !Array.isArray(value.rows)
    || value.pages.length > CATALOG_SCAN_MAX_PAGES || value.rows.length > SUPPLIER_CATALOG_LIMITS.importRows
    || value.pages.some(page => !page || typeof page.id !== 'string' || !page.id || typeof page.uri !== 'string' || !page.uri || typeof page.name !== 'string'
      || !['pdf', 'images'].includes(page.sourceType) || !Number.isInteger(page.pageNumber) || page.pageNumber < 1
      || !Number.isFinite(page.width) || page.width <= 0 || !Number.isFinite(page.height) || page.height <= 0
      || !['queued', 'reading', 'ready', 'error'].includes(page.status) || page.error !== null && typeof page.error !== 'string'
      || !Array.isArray(page.warnings) || page.warnings.some(warning => typeof warning !== 'string'))
    || new Set(value.pages.map(page => page.id)).size !== value.pages.length
    || value.rows.some(row => !row || typeof row.id !== 'string' || !row.id || typeof row.pageId !== 'string' || !value.pages.some(page => page.id === row.pageId)
      || !Number.isInteger(row.rowNumber) || row.rowNumber < 1 || typeof row.included !== 'boolean' || !row.values || IMPORT_FIELDS.some(([field]) => typeof row.values[field] !== 'string'))
    || new Set(value.rows.map(row => row.id)).size !== value.rows.length
    || value.preparation !== null && (!value.preparation || !value.preparation.document || typeof value.preparation.document.id !== 'string'
      || typeof value.preparation.document.uri !== 'string' || typeof value.preparation.document.name !== 'string'
      || !Number.isInteger(value.preparation.nextPage) || value.preparation.nextPage < 1 || value.preparation.nextPage > CATALOG_SCAN_MAX_PAGES + 1
      || value.preparation.total !== null && (!Number.isInteger(value.preparation.total) || value.preparation.total < 1 || value.preparation.total > CATALOG_SCAN_MAX_PAGES))) throw invalid();
  return { ...value, pages: value.pages.map(page => page.status === 'reading' ? { ...page, status: 'error', error: interrupted } : page) };
}

/** The page ID and input persist before reading. Successful output persists before presentation. */
export function createCatalogScanSession(options: {
  key: string;
  store: DraftStorage;
  id(): string;
  read(page: CatalogScanPage, signal: AbortSignal): Promise<SupplierCatalogScanResult['scan']>;
  changed(state: CatalogScanSessionState): void;
  afterRead?(): void;
  accessChanged?(error: unknown): void;
}) {
  let draft = emptyCatalogScanDraft(), ready = false, stopped = false, reading = false;
  let error: string | null = null, progress: CatalogScanSessionState['progress'] = null;
  let initialization: Promise<void> | null = null, writes = Promise.resolve();
  let request = 0, controller: AbortController | null = null;
  const snapshot = (): CatalogScanSessionState => ({ draft, ready, reading, progress, error });
  const publish = () => { if (!stopped) options.changed(snapshot()); };
  const serial = <T>(work: () => Promise<T>) => {
    const next = writes.then(work); writes = next.then(() => {}, () => {}); return next;
  };
  const initialize = () => {
    initialization ??= options.store.readDraft(options.key).then(payload => {
      if (stopped) return;
      draft = decodeDraft(payload); ready = true; error = null; publish();
    }).catch(problem => { initialization = null; error = message(problem); publish(); throw problem; });
    return initialization;
  };
  const persist = async (value = draft) => {
    if (stopped) throw new Error('Tu sesión cambió.');
    await options.store.writeDraft(options.key, JSON.stringify(value));
  };
  async function change(update: (current: CatalogScanDraft) => CatalogScanDraft, duringRead = false) {
    await initialize();
    return serial(async () => {
      if (stopped || reading && !duringRead) throw new Error('Espera o pausa la lectura antes de cambiar las páginas.');
      const next = update(draft);
      try { await persist(next); draft = next; error = null; }
      catch (problem) { error = 'No se pudo guardar el borrador en el teléfono. ' + message(problem); publish(); throw problem; }
      publish();
    });
  }
  async function cancel() {
    request++; controller?.abort(); controller = null; reading = false; progress = null;
    if (!ready || stopped) return;
    await change(current => ({ ...current, pages: current.pages.map(page => page.status === 'reading'
      ? { ...page, status: 'error', error: interrupted } : page) }));
  }
  return {
    initialize, snapshot,
    async flush() { await initialize(); await serial(() => persist()); },
    async addPages(pages: CatalogScanPage[]) {
      await change(current => {
        if (current.pages.length + pages.length > CATALOG_SCAN_MAX_PAGES) throw new Error('Añade hasta 50 páginas por importación. Divide los catálogos más largos.');
        const fingerprints = new Set(current.pages.flatMap(page => page.fingerprint ? [page.fingerprint] : []));
        for (const page of pages) {
          if (page.fingerprint && fingerprints.has(page.fingerprint)) throw new Error('Una de estas imágenes ya está añadida. Se conservan las páginas anteriores.');
          if (page.fingerprint) fingerprints.add(page.fingerprint);
        }
        return { ...current, pages: [...current.pages, ...copy(pages)] };
      });
    },
    async prepare(value: CatalogScanDraft['preparation']) { await change(current => ({ ...current, preparation: value })); },
    async pdfTotal(total: number) {
      await change(current => {
        if (!current.preparation) throw new Error('El PDF ya no está abierto.');
        if (!Number.isInteger(total) || total < 1 || total + current.pages.length - current.preparation.nextPage + 1 > CATALOG_SCAN_MAX_PAGES) {
          throw new Error('La importación admite hasta 50 páginas. Divide el PDF antes de añadirlo.');
        }
        return { ...current, preparation: { ...current.preparation, total } };
      });
    },
    async prepared(page: CatalogScanPage) {
      await change(current => {
        if (!current.preparation || page.pageNumber !== current.preparation.nextPage) throw new Error('La preparación del PDF cambió.');
        if (current.pages.length >= CATALOG_SCAN_MAX_PAGES) throw new Error('Añade hasta 50 páginas por importación.');
        const nextPage = page.pageNumber + 1;
        return { ...current, pages: [...current.pages, copy(page)], preparation: current.preparation.total !== null && nextPage > current.preparation.total
          ? null : { ...current.preparation, nextPage } };
      });
    },
    async removePage(id: string) { await change(current => ({ ...current, pages: current.pages.filter(page => page.id !== id), rows: current.rows.filter(row => row.pageId !== id) })); },
    async edit(id: string, values: Partial<Record<ImportField, string>>) {
      await change(current => ({ ...current, rows: current.rows.map(row => row.id === id ? { ...row, values: { ...row.values, ...values } } : row) }));
    },
    async toggle(id: string) { await change(current => ({ ...current, rows: current.rows.map(row => row.id === id ? { ...row, included: !row.included } : row) })); },
    async readPages(id?: string) {
      await initialize();
      if (stopped || reading || draft.preparation) return;
      const pages = draft.pages.filter(page => id ? page.id === id && page.status !== 'ready' : page.status !== 'ready');
      if (!pages.length) return;
      const sequence = ++request;
      reading = true; error = null; publish();
      try {
        for (const [index, page] of pages.entries()) {
          if (stopped || sequence !== request) break;
          const attempt = new AbortController(); controller = attempt; progress = { current: index + 1, total: pages.length };
          await change(current => ({ ...current, pages: current.pages.map(value => value.id === page.id ? { ...value, status: 'reading', error: null } : value) }), true);
          if (stopped || sequence !== request) break;
          try {
            const result = await options.read(page, attempt.signal);
            if (stopped || sequence !== request) break;
            const rows: CatalogScanRow[] = result.items.map((item, row) => ({ id: options.id(), pageId: page.id, rowNumber: row + 1, included: true,
              values: Object.fromEntries(IMPORT_FIELDS.map(([field]) => [field, cleanImportCell(item[field])])) as CatalogScanRow['values'] }));
            await change(current => {
              const other = current.rows.filter(row => row.pageId !== page.id);
              if (other.length + rows.length > SUPPLIER_CATALOG_LIMITS.importRows) throw new Error('La revisión admite hasta 2000 artículos. Guarda esta parte y continúa en otro catálogo.');
              return { ...current, rows: current.pages.flatMap(value => value.id === page.id ? rows : other.filter(row => row.pageId === value.id)), pages: current.pages.map(value => value.id === page.id
                ? { ...value, status: 'ready', error: null, warnings: result.warnings } : value) };
            }, true);
            options.afterRead?.();
          } catch (problem) {
            if (stopped || sequence !== request) break;
            const fault = problem as { status?: number; code?: string };
            await change(current => ({ ...current, pages: current.pages.map(value => value.id === page.id ? { ...value, status: 'error', error: message(problem) } : value) }), true);
            error = message(problem); publish();
            if (fault.status === 401 || fault.status === 403) { options.accessChanged?.(problem); break; }
            // Do not turn a lost network or an overloaded provider into many repeated requests.
            if (!fault.status || fault.status === 0 || fault.status >= 500 || fault.status === 429 || fault.code === 'SCAN_PENDING') break;
          }
        }
      } catch (problem) { if (!stopped && sequence === request) { error = message(problem); publish(); } }
      finally { if (sequence === request) { controller = null; reading = false; progress = null; publish(); } }
    },
    cancel,
    async discard() {
      await cancel(); await serial(async () => {
        if (stopped) return;
        await options.store.deleteDraft(options.key);
        draft = emptyCatalogScanDraft(); ready = true; initialization = Promise.resolve(); error = null; publish();
      });
    },
    /** enqueue() has already removed this draft in the same SQLite transaction. */
    accepted() { request++; controller?.abort(); draft = emptyCatalogScanDraft(); reading = false; progress = null; error = null; publish(); },
    stop() { stopped = true; request++; controller?.abort(); controller = null; },
  };
}
