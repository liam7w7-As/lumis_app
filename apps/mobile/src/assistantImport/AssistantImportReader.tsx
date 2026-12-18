import { useEffect, useRef, useState } from 'react';
import { File } from 'expo-file-system';
import type { DocumentPickerAsset } from 'expo-document-picker';
import type { SupplierCatalogScanResult } from '../../../api/src/contracts/supplierCatalogScan';
import type { AssistantImportReview } from '../../../api/src/contracts/assistantImport';
import { requestOnline } from '../lib/api';
import { parseAssistantSpreadsheet } from '../lib/assistantImportFile';
import { SupplierCatalogPdfRenderer } from '../supplierCatalog/scan/SupplierCatalogPdfRenderer';
import { persistCatalogPage, removeCatalogMedia } from '../supplierCatalog/scan/media';
import { bytesThumbnail, imageJpeg, importRowId } from './media';
import type { ImportReadingFailure, ImportReadingProgress } from './status';
export type AssistantImportLocalFile = { id: string; asset: DocumentPickerAsset; assets?: DocumentPickerAsset[] };
type ImportRow = { name: string; sku: string; description: string; unit: string; brand: string; origin: string;
  cost: number | null; salePrice: number | null; quantity: number | null; photoBase64?: string };
const createLifecycle = (review: AssistantImportReview) => ({ controller: new AbortController(), pageCount: 0, busy: false, total: review.total,
  nextPage: review.nextPage, pagesRead: 0, finishing: false, done: false, warnings: [] as string[] });
type Lifecycle = ReturnType<typeof createLifecycle>;

/** Reads one bounded page/chunk at a time. No original file or base64 image enters model chat history. */
export function AssistantImportReader({ token, local, review, onProgress, onFinished, onError, onStatus, onInterrupted }: {
  token: string; local: AssistantImportLocalFile; review: AssistantImportReview;
  onProgress(message: string): void; onFinished(warnings?: string[]): void; onError(message: string): void;
  onStatus?(progress: ImportReadingProgress): void; onInterrupted?(failure: ImportReadingFailure): void;
}) {
  const [pdf, setPdf] = useState<{ id: string; uri: string; name: string } | null>(null);
  const [page, setPage] = useState<number | null>(null);
  const lifecycle = useRef(createLifecycle(review));
  const callbacks = useRef({ onProgress, onFinished, onError, onStatus, onInterrupted });
  useEffect(()=>{callbacks.current = { onProgress, onFinished, onError, onStatus, onInterrupted };},[onProgress,onFinished,onError,onStatus,onInterrupted]);
  const path = '/api/assistant/imports/' + local.id;
  const active = (state: Lifecycle) => state === lifecycle.current && !state.controller.signal.aborted && !state.done;
  const snapshot = (state: Lifecycle, stage: ImportReadingProgress['stage']): ImportReadingProgress => ({
    stage, page: state.pageCount && state.nextPage <= state.pageCount ? state.nextPage : null, pageCount: state.pageCount || null,
    completedPages: Math.max(0, state.nextPage - 1), total: state.total, unit: /\.(xlsx|csv)$/i.test(local.asset.name) ? 'batches' : 'pages',
  });
  const report = (state: Lifecycle, stage: ImportReadingProgress['stage']) => { if (active(state)) callbacks.current.onStatus?.(snapshot(state, stage)); };
  const warnings = (state: Lifecycle, values: string[]) => {
    for (const warning of values) if (!state.warnings.includes(warning) && state.warnings.length < 20) state.warnings.push(warning);
  };
  const warningSummary = (state: Lifecycle) => state.warnings.slice(0, 3).join(' · ') + (state.warnings.length > 3 ? ` · ${state.warnings.length - 3} observaciones más; revisa las filas sin datos o imágenes.` : '');
  const progress = async (state: Lifecycle, nextPage: number, complete: boolean) => {
    if (!active(state)) return;
    await requestOnline(path + '/progress', { method: 'POST', token, signal: state.controller.signal, body: { nextPage, complete, partial: false } });
    if (active(state)) state.nextPage = Math.max(state.nextPage, nextPage);
    report(state, complete ? 'checking' : 'reading');
  };
  const append = async (state: Lifecycle, rows: ImportRow[], sourcePage: number, meta?: SupplierCatalogScanResult['scan']) => {
    // The server counts only new row UUIDs. A partially uploaded page must be
    // replayable even when its already-saved rows bring the draft near 2000.
    for (let offset = 0; offset < rows.length; offset += 20) {
      if (!active(state)) return;
      const data = rows.slice(offset, offset + 20).map((row, index) => ({ ...row,
        id: importRowId(local.id, sourcePage, offset + index + 1), position: 1 }));
      const response = await requestOnline<{ total: number }>(path + '/rows', { method: 'POST', token, signal: state.controller.signal, timeoutMs: 30000,
        body: { rows: data, ...(meta?.supplierName ? { supplierName: meta.supplierName } : {}),
          ...(meta?.currency ? { currency: meta.currency } : {}), ...(meta?.documentDate ? { receivedOn: meta.documentDate } : {}) } });
      if (!active(state)) return;
      state.total = response.data.total;
      report(state, 'uploading');
    }
  };
  const fail = (state: Lifecycle, problem: unknown) => {
    if (!active(state)) return;
    state.controller.abort(); setPdf(null); setPage(null);
    const message = problem instanceof Error ? problem.message : String(problem);
    if (callbacks.current.onInterrupted) callbacks.current.onInterrupted({ cause: problem, progress: snapshot(state, 'reading') });
    else callbacks.current.onError(message + (state.warnings.length ? ' ' + warningSummary(state) : ''));
  };
  const finished = async (state: Lifecycle, nextPage: number) => {
    if (!active(state) || state.finishing) return;
    state.finishing = true;
    try {
      report(state, 'checking');
      await progress(state, nextPage, true);
      if (!active(state)) return;
      if (state.warnings.length) callbacks.current.onProgress(warningSummary(state));
      else callbacks.current.onProgress(`Lectura completa · ${state.total} productos para revisar.`);
      report(state, 'complete');
      state.done = true;
      setPdf(null); setPage(null); callbacks.current.onFinished([...state.warnings]);
    } finally { state.finishing = false; }
  };
  const readImage = async (result: { page: number; base64: string; width: number; height: number }, state = lifecycle.current) => {
    const signal = state.controller.signal;
    if (!active(state) || state.busy || state.finishing || result.page !== state.nextPage) return;
    state.busy = true;
    let pageUri: string | undefined;
    try {
      if (++state.pagesRead > 500) throw Error('Se leyeron 500 páginas útiles en esta tanda. Puedes continuar la lectura o terminar con lo leído.');
      callbacks.current.onProgress(`Leyendo página ${result.page}${state.pageCount ? ' de ' + state.pageCount : ''}… · ${state.total} productos`);
      report(state, 'reading');
      const { data } = await requestOnline<SupplierCatalogScanResult>('/api/assistant/import-scan', {
        method: 'POST', token, signal, timeoutMs: 90000, body: { scanId: importRowId(local.id, result.page, 65535), base64: result.base64, catalogId: null },
      });
      if (!active(state)) return;
      const rows: ImportRow[] = [];
      if (data.scan.items.some(row => row.imageBox)) pageUri = await persistCatalogPage(result.base64, signal);
      for (const item of data.scan.items) {
        if (!active(state)) return;
        const { supplierPrice, imageBox, quantity, ...values } = item;
        let photoBase64: string | undefined;
        if (pageUri && imageBox) {
          try { photoBase64 = (await imageJpeg(pageUri, signal, true, { box: imageBox, width: result.width, height: result.height })).base64; }
          catch {
            if (!active(state)) return;
            warnings(state, ['No se pudo extraer la foto de «' + (item.name || 'Producto sin nombre') + '». Se conservó la fila sin imagen.']);
          }
        }
        rows.push({ ...values, cost: supplierPrice, quantity: quantity ?? null, ...(photoBase64 ? { photoBase64 } : {}) });
      }
      await append(state, rows, result.page, data.scan);
      if (!active(state)) return;
      warnings(state, data.scan.warnings);
      const next = result.page + 1;
      if (state.pageCount && next > state.pageCount) await finished(state, next);
      else { await progress(state, next, false); if (active(state)) setPage(next); }
    } catch (problem) { fail(state, problem); }
    finally { if (pageUri) removeCatalogMedia(pageUri); state.busy = false; }
  };
  // Immutable local file identity; each setup has its own generation so a
  // StrictMode cleanup or a late native callback cannot cancel a newer run.
  useEffect(() => {
    const state = createLifecycle(review), signal = state.controller.signal;
    lifecycle.current = state;
    const start = async () => {
      try {
        report(state, 'opening');
        if (/\.pdf$/i.test(local.asset.name)) {
          setPdf({ id: local.id, uri: local.asset.uri, name: local.asset.name }); return;
        }
        if (/\.(xlsx|csv)$/i.test(local.asset.name)) {
          const file = new File(local.asset.uri);
          if (!file.size || file.size > 5000000) throw Error('El Excel o CSV debe pesar entre 1 byte y 5 MB. Divídelo en archivos más pequeños.');
          const bytes = await file.bytes();
          if (!active(state)) return;
          const parsed = parseAssistantSpreadsheet(bytes, local.asset.name);
          state.pageCount = Math.ceil(parsed.rows.length / 20);
          report(state, 'reading');
          warnings(state, parsed.warnings);
          for (let offset = 0; offset < parsed.rows.length; offset += 20) {
            if (!active(state)) return;
            if (offset / 20 + 1 < state.nextPage) continue;
            callbacks.current.onProgress(`Preparando productos ${offset + 1}–${Math.min(offset + 20, parsed.rows.length)} de ${parsed.rows.length}…`);
            const rows: ImportRow[] = [];
            for (const { image, sheetName: _sheet, rowNumber: _number, ...row } of parsed.rows.slice(offset, offset + 20)) {
              let photoBase64: string | undefined;
              if (image) {
                try { photoBase64 = await bytesThumbnail(image.bytes, signal); }
                catch {
                  if (!active(state)) return;
                  warnings(state, ['No se pudo extraer la foto de «' + (row.name || 'Producto sin nombre') + '». Se conservó la fila sin imagen.']);
                }
              }
              rows.push({ ...row, ...(photoBase64 ? { photoBase64 } : {}) });
            }
            await append(state, rows, offset / 20 + 1);
            if (!active(state)) return;
            await progress(state, offset / 20 + 2, false);
          }
          if (active(state)) await finished(state, Math.ceil(parsed.rows.length / 20) + 1);
          return;
        }
        const images = local.assets ?? [local.asset];
        state.pageCount = images.length;
        for (let index=state.nextPage-1; index<images.length; index++) {
          const image = await imageJpeg(images[index].uri, signal);
          if (!active(state)) return;
          await readImage({ page:index+1,...image }, state);
        }
      } catch (problem) { fail(state, problem); }
    };
    void start();
    return () => { state.controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <SupplierCatalogPdfRenderer document={pdf} page={page} onDocument={count => {
    const state = lifecycle.current;
    if (!active(state) || state.busy || state.finishing) return;
    if (!Number.isInteger(count) || count < 1 || count > 20000) { fail(state, Error('El documento admite entre 1 y 20000 páginas.')); return; }
    state.pageCount = count;
    report(state, 'reading');
    if (state.nextPage > count) void finished(state, count + 1).catch(problem => fail(state, problem));
    else setPage(state.nextPage);
  }} onPage={result => { void readImage(result); }} onSkipped={({ from, through }) => {
    const state = lifecycle.current;
    if (!active(state) || state.busy || state.finishing || from !== state.nextPage || !Number.isInteger(through) || through < from || through > state.pageCount) return;
    state.busy = true;
    void (async () => {
      try {
        if (through >= state.pageCount) await finished(state, through + 1);
        else { await progress(state, through + 1, false); if (active(state)) setPage(through + 1); }
      } catch (problem) { fail(state, problem); }
      finally { state.busy = false; }
    })();
  }} onError={message => fail(lifecycle.current, Error(message))} />;
}
