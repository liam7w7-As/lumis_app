import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DocumentPickerAsset } from 'expo-document-picker';
import * as Network from 'expo-network';
import { File } from 'expo-file-system';
import type { SupplierCatalog, SupplierCatalogItem, SupplierCatalogItemInput } from '../../../../api/src/contracts/supplierCatalog';
import { useAuth } from '../../context/AuthContext';
import { useLicense } from '../../context/LicenseContext';
import { API_URL } from '../../lib/backend';
import { requestOnline } from '../../lib/api';
import { createSupplierCatalogId } from '../ids';
import { supplierCatalogScanDraftKey, supplierCatalogScope } from '../model';
import { openSupplierCatalogStore } from '../store';
import { useSupplierCatalog } from '../SupplierCatalogProvider';
import { validateImportRows } from '../import/model';
import { createCatalogPageReader } from './client';
import { createCatalogScanSession, type CatalogScanSessionState } from './session';
import { CATALOG_SCAN_MAX_PAGES, emptyCatalogScanDraft, type CatalogScanPage } from './types';
import { CatalogScanReview } from './CatalogScanReview';
import { SupplierCatalogPdfRenderer } from './SupplierCatalogPdfRenderer';
import { persistCatalogPage, removeCatalogMedia, selectCatalogImages, selectCatalogPdf } from './media';
import { isCatalogUpdateCancelled } from '../updates/coordinator';
import { FormModal } from '../../components/FormModal';
import { useTheme } from '../../theme/ThemeContext';
import { Text } from 'react-native';

export interface SupplierCatalogAiImportProps {
  visible: boolean;
  catalog: SupplierCatalog | null;
  existingItems?: readonly SupplierCatalogItem[];
  disabled?: boolean;
  suspended?: boolean;
  unassigned?: boolean;
  assistant?: boolean;
  inline?: boolean;
  autoReadPdf?: boolean;
  attachment?: DocumentPickerAsset;
  onClose(): void;
  onImport(items: SupplierCatalogItemInput[], source: { type: 'pdf' | 'images'; name: string }, draftKey?: string): Promise<void>;
}
export function SupplierCatalogAiImport(props: SupplierCatalogAiImportProps) {
  const { token, user } = useAuth();
  if (!props.visible || !props.catalog || !token || !user || user.role !== 'admin') return null;
  const scope = supplierCatalogScope(API_URL, user.businessId, user.id, user.role);
  return <ScanImportSession key={scope + token + props.catalog.id} {...props} catalog={props.catalog} token={token} scope={scope} />;
}

function ScanImportSession({ catalog, token, scope, disabled = false, suspended = false, unassigned = false, assistant = false, inline = false, autoReadPdf = false, attachment, onClose, onImport }: SupplierCatalogAiImportProps & {
  catalog: SupplierCatalog; token: string; scope: string;
}) {
  const catalogs = useSupplierCatalog();
  const { colors } = useTheme();
  const { license, refresh: refreshLicense } = useLicense();
  const network = Network.useNetworkState();
  const connected = network.isConnected !== false && network.isInternetReachable !== false;
  const key = supplierCatalogScanDraftKey(scope, catalog.id);
  const engine = useRef<ReturnType<typeof createCatalogScanSession> | null>(null);
  const alive = useRef(true), work = useRef(false), pageWork = useRef(false), saveLock = useRef(false);
  const automaticDocument = useRef<string | null>(null);
  const cancellation = useRef<AbortController | null>(null);
  const current = useRef({ token, disabled, connected, catalogs, onClose, onImport, refreshLicense });
  useLayoutEffect(() => { current.current = { token, disabled, connected, catalogs, onClose, onImport, refreshLicense }; },
    [token, disabled, connected, catalogs, onClose, onImport, refreshLicense]);
  const [state, setState] = useState<CatalogScanSessionState>({ draft: emptyCatalogScanDraft(), ready: false, reading: false, progress: null, error: null });
  const [working, setWorking] = useState(false), [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [pdfFailed, setPdfFailed] = useState(false);
  const [pdfAttempt, setPdfAttempt] = useState(0);
  const [autoReview, setAutoReview] = useState(false);
  const autoReviewed = useRef(false);
  const reader = useMemo(() => createCatalogPageReader(requestOnline, token, unassigned ? null : catalog.id, assistant), [token, catalog.id, unassigned, assistant]);
  useEffect(() => {
    alive.current = true;
    let owned: ReturnType<typeof createCatalogScanSession> | null = null;
    void openSupplierCatalogStore().then(store => {
      if (!alive.current) return;
      owned = createCatalogScanSession({ key, store, id: createSupplierCatalogId,
        changed: next => { if (alive.current) setState(next); },
        read: async (page, signal) => {
          if (!alive.current || current.current.disabled) throw new Error('Tu acceso ya no permite leer páginas.');
          if (!current.current.connected) throw new Error('Necesitas internet para leer las páginas. El borrador sigue guardado.');
          const file = new File(page.uri);
          if (!file.exists || file.size > 2_000_000) throw new Error('No se pudo abrir esta página guardada. Quítala y vuelve a añadirla.');
          const base64 = await file.base64();
          if (!alive.current || signal.aborted) throw new Error('La lectura se pausó.');
          return reader(page.id, base64, signal);
        },
        afterRead: () => { if (alive.current) void current.current.refreshLicense(); },
        accessChanged: () => { if (alive.current) { void current.current.refreshLicense(); void current.current.catalogs.refresh(); } },
      });
      engine.current = owned;
      return owned.initialize();
    }).catch(problem => { if (alive.current) setLocalError(problem instanceof Error ? problem.message : 'No se pudo abrir el borrador.'); });
    return () => { alive.current = false; cancellation.current?.abort(); owned?.stop(); if (engine.current === owned) engine.current = null; };
  }, [key, reader]);
  const report = (problem: unknown) => { if (alive.current && !isCatalogUpdateCancelled(problem) && (problem as { name?: string })?.name !== 'AbortError') setLocalError(problem instanceof Error ? problem.message : 'No se pudo completar la acción.'); };
  const allowed = () => alive.current && !current.current.disabled && !!engine.current && !work.current && !pageWork.current && !engine.current.snapshot().reading;
  const update = (operation: () => Promise<void>) => { if (allowed()) { setLocalError(null); void operation().catch(report); } };
  const preparation = state.draft.preparation;
  const preparing = !!preparation && !preparation.paused && !pdfFailed;
  const review = useMemo(() => validateImportRows(state.draft.rows, catalog.id, 'auto', [], { preserveEmptyUnit: true }), [state.draft.rows, catalog.id]);
  const unsupportedPages = state.draft.pages.some(page => page.status !== 'ready');
  const canRead = state.ready && !disabled && !working && !saving && (!preparation || preparation.paused === true) && !state.reading && unsupportedPages && connected;
  // A partially read document is never silently treated as a complete import.
  const canSave = state.ready && !disabled && !working && !saving && !preparation && !state.reading && !unsupportedPages && !!review.items.length && !review.issues.length;
  const close = async () => {
    if (!alive.current || saveLock.current) return;
    try {
      cancellation.current?.abort();
      // No review was loaded, so leaving must not retry a failing read or overwrite its SQL draft.
      if (engine.current?.snapshot().ready) { await engine.current.cancel(); if (engine.current.snapshot().draft.preparation) await engine.current.pausePdf(); await engine.current.flush(); }
      if (alive.current) current.current.onClose();
    } catch (problem) { report(problem); }
  };
  const recover = async () => {
    if (!allowed()) return;
    work.current = true; setWorking(true); setLocalError(null);
    try { await engine.current!.initialize(); }
    catch (problem) { report(problem); }
    finally { if (alive.current) { work.current = false; setWorking(false); } }
  };
  const choosePdf = async (selected?: DocumentPickerAsset) => {
    if (!allowed()) return;
    if (inline && selected && engine.current!.snapshot().draft.pages.length) {
      setLocalError('Hay una lectura pendiente. Continúala o descártala para importar otro PDF.');
      return;
    }
    if (selected && engine.current!.snapshot().draft.preparation) { setLocalError('Termina o descarta el PDF pendiente antes de añadir otro.'); return; }
    if (engine.current!.snapshot().draft.preparation) { setLocalError(null); setPdfFailed(false); setPdfAttempt(value => value + 1); return; }
    work.current = true; setWorking(true); setLocalError(null);
    const abort = new AbortController(); cancellation.current = abort;
    let picked: { uri: string; name: string; fingerprint?: string } | null = null;
    try {
      picked = await selectCatalogPdf(abort.signal, selected);
      if (!picked || !alive.current || abort.signal.aborted) return;
      if (engine.current!.snapshot().draft.pages.length >= CATALOG_SCAN_MAX_PAGES) throw new Error('La revisión llegó a 500 páginas con contenido. Guarda esta parte antes de continuar.');
      if (picked.fingerprint && engine.current!.snapshot().draft.pages.some(page => page.fingerprint?.startsWith(picked!.fingerprint + ':'))) {
        throw new Error('Este PDF ya está añadido a la revisión.');
      }
      const id = createSupplierCatalogId();
      await engine.current!.prepare({ document: { id, ...picked }, total: null, nextPage: 1 });
      automaticDocument.current = autoReadPdf ? id : null;
      picked = null; setPdfFailed(false);
    } catch (problem) { report(problem); }
    finally { if (picked) await removeCatalogMedia(picked.uri); if (alive.current) { work.current = false; setWorking(false); } }
  };
  const loadAttachment = useRef(choosePdf);
  const lastAttachment = useRef<DocumentPickerAsset | undefined>(undefined);
  useLayoutEffect(() => { loadAttachment.current = choosePdf; });
  useEffect(() => {
    if (!attachment || !state.ready || disabled || lastAttachment.current === attachment) return;
    const timer = setTimeout(() => {
      lastAttachment.current = attachment;
      void loadAttachment.current(attachment);
    }, 0);
    return () => clearTimeout(timer);
  }, [attachment, state.ready, disabled]);
  const chooseImages = async (source: 'camera' | 'library') => {
    if (!allowed() || preparation) return;
    work.current = true; setWorking(true); setLocalError(null);
    const abort = new AbortController(); cancellation.current = abort;
    let images: Awaited<ReturnType<typeof selectCatalogImages>> = [];
    try {
      images = await selectCatalogImages(source, abort.signal);
      if (!alive.current || abort.signal.aborted || !images.length) return;
      const previousPhotos = engine.current!.snapshot().draft.pages.filter(page => page.sourceType === 'images').reduce((highest, page) => Math.max(highest, page.pageNumber), 0);
      await engine.current!.addPages(images.map((image, index) => ({ ...image, id: createSupplierCatalogId(), sourceType: 'images', pageNumber: previousPhotos + index + 1, status: 'queued', error: null, warnings: [] })));
      images = [];
    } catch (problem) { report(problem); }
    finally { await Promise.all(images.map(image => removeCatalogMedia(image.uri))); if (alive.current) { work.current = false; setWorking(false); } }
  };
  const pdfDocument = async (total: number) => {
    if (!alive.current || !engine.current || pdfFailed) return;
    try { await engine.current.pdfTotal(total); }
    catch (problem) { setPdfFailed(true); report(problem); }
  };
  const pdfPage = async (value: { page: number; base64: string; width: number; height: number }) => {
    if (!alive.current || pageWork.current || pdfFailed || !engine.current) return;
    const before = engine.current.snapshot().draft.preparation;
    if (!before || value.page !== before.nextPage) return;
    pageWork.current = true;
    let uri: string | null = null;
    try {
      uri = await persistCatalogPage(value.base64);
      if (!alive.current) return;
      const page: CatalogScanPage = { id: createSupplierCatalogId(), uri, name: before.document.name, sourceType: 'pdf', pageNumber: value.page,
        width: value.width, height: value.height, status: 'queued', error: null, warnings: [],
        ...(before.document.fingerprint ? { fingerprint: before.document.fingerprint + ':' + value.page } : {}) };
      await engine.current.prepared(page); uri = null;
      const next = engine.current.snapshot().draft.preparation;
      if (!next || next.paused) {
        if (!next) await removeCatalogMedia(before.document.uri);
        if (automaticDocument.current === before.document.id) {
          pageWork.current = false;
          await read();
        }
      }
    } catch (problem) { if (alive.current) { setPdfFailed(true); report(problem); } }
    finally { if (uri) await removeCatalogMedia(uri); pageWork.current = false; }
  };
  const pdfSkipped = async ({ from, through }: { from: number; through: number }) => {
    if (!alive.current || pageWork.current || !engine.current || pdfFailed) return;
    const before = engine.current.snapshot().draft.preparation;
    if (!before || from !== before.nextPage) return;
    pageWork.current = true;
    try {
      await engine.current.skipped(from, through);
      if (!engine.current.snapshot().draft.preparation) {
        await removeCatalogMedia(before.document.uri);
        pageWork.current = false;
        if (!engine.current.snapshot().draft.pages.length) { automaticDocument.current = null; setLocalError('No se encontraron páginas con contenido para leer. El PDF original se conserva.'); }
        else if (automaticDocument.current === before.document.id) await read();
      }
    } catch (problem) { if (alive.current) { setPdfFailed(true); report(problem); } }
    finally { pageWork.current = false; }
  };
  const read = async (id?: string) => {
    const currentPdf = engine.current?.snapshot().draft.preparation;
    if (!allowed() || currentPdf && !currentPdf.paused) return;
    if (!current.current.connected) { setLocalError('Necesitas internet para leer las páginas. Puedes conservar este borrador y continuar después.'); return; }
    work.current = true;
    setLocalError(null);
    if (!id && currentPdf) automaticDocument.current = currentPdf.document.id;
    try {
      await current.current.catalogs.refresh();
      if (alive.current && !current.current.disabled) {
        await engine.current!.readPages(id);
        // Drain a quota request that may have started before the last page committed,
        // then request a fresh balance after the complete batch or pause.
        await current.current.refreshLicense();
        if (alive.current) await current.current.refreshLicense();
      }
    }
    catch (problem) { report(problem); }
    finally { work.current = false; }
    if (!alive.current || id || engine.current!.snapshot().error) return;
    const next = engine.current!.snapshot().draft;
    if (next.pages.some(page => page.status !== 'ready')) return;
    if (next.preparation?.paused && automaticDocument.current === next.preparation.document.id) {
      try { await engine.current!.resumePdf(); } catch (problem) { automaticDocument.current = null; report(problem); }
    } else if (!next.preparation) { automaticDocument.current = null; setAutoReview(true); }
  };
  const pause = async () => {
    automaticDocument.current = null;
    try { await engine.current?.cancel(); if (engine.current?.snapshot().draft.preparation) await engine.current.pausePdf(); }
    catch (problem) { report(problem); }
  };
  const continuePdf = async () => {
    if (!allowed()) return;
    automaticDocument.current = autoReadPdf ? preparation?.document.id ?? null : null;
    setPdfFailed(false); setLocalError(null);
    try { await engine.current!.resumePdf(); } catch (problem) { report(problem); }
  };
  const finishPdf = async () => {
    if (!allowed() || !preparation?.paused) return;
    const unread = engine.current!.snapshot().draft.pages.filter(page => page.status !== 'ready');
    try {
      await engine.current!.finishPdf();
      await Promise.all([preparation.document.uri, ...unread.map(page => page.uri)].map(removeCatalogMedia));
      automaticDocument.current = null; setLocalError(null); setAutoReview(true);
    }
    catch (problem) { report(problem); }
  };
  const remove = async (id: string) => {
    if (!allowed() || preparation) return;
    const page = engine.current!.snapshot().draft.pages.find(value => value.id === id);
    try { await engine.current!.removePage(id); if (page) await removeCatalogMedia(page.uri); } catch (problem) { report(problem); }
  };
  const discard = async () => {
    if (!allowed()) return;
    work.current = true; setWorking(true);
    const previous = engine.current!.snapshot().draft;
    try {
      await engine.current!.discard();
      await Promise.all([...previous.pages.map(page => page.uri), ...(previous.preparation ? [previous.preparation.document.uri] : [])].map(removeCatalogMedia));
      if (alive.current) { setPdfFailed(false); setLocalError(null); }
    } catch (problem) { report(problem); }
    finally { if (alive.current) { work.current = false; setWorking(false); } }
  };
  const save = async () => {
    if (!canSave || !allowed()) return;
    const session = engine.current!;
    work.current = true; saveLock.current = true; setSaving(true); setLocalError(null);
    try {
      await session.flush();
      if (!alive.current || current.current.disabled) return;
      const draft = session.snapshot().draft;
      const finalReview = validateImportRows(draft.rows, catalog.id, 'auto', [], { preserveEmptyUnit: true });
      if (draft.preparation || draft.pages.some(page => page.status !== 'ready') || !finalReview.items.length || finalReview.issues.length) {
        throw new Error('Revisa las páginas y corrige o excluye los artículos señalados antes de guardar.');
      }
      const sources = [...new Set(draft.pages.map(page => page.name))];
      const sourceName = (sources.length === 1 ? sources[0] : `${sources[0]} + ${sources.length - 1} ${sources.length === 2 ? 'archivo' : 'archivos'}`).slice(0, 180);
      await current.current.onImport(finalReview.items, { type: draft.pages.some(page => page.sourceType === 'pdf') ? 'pdf' : 'images', name: sourceName }, key);
      session.accepted();
      await Promise.all(draft.pages.map(page => removeCatalogMedia(page.uri)));
      if (alive.current) current.current.onClose();
    } catch (problem) { report(problem); }
    finally { saveLock.current = false; if (alive.current) { work.current = false; setSaving(false); } }
  };
  const autoSave = useRef(save);
  useLayoutEffect(() => { autoSave.current = save; });
  useEffect(() => {
    if (!inline || !autoReview || !canSave || autoReviewed.current || suspended) return;
    autoReviewed.current = true;
    void autoSave.current();
  }, [inline, autoReview, canSave, suspended]);
  const quota = license?.quotas.scans.remaining;
  const statusText = saving ? 'Guardando artículos…' : state.reading ? `Leyendo página ${state.progress?.current ?? 1} de ${state.progress?.total ?? 1} del bloque…`
    : preparing ? `Preparando PDF por bloques · página ${preparation.nextPage}${preparation.total ? ` de ${preparation.total}` : ''}`
    : preparation?.paused ? `Bloque preparado · siguiente página ${preparation.nextPage}${preparation.total ? ` de ${preparation.total}` : ''}`
    : working ? 'Preparando archivos…' : '';
  return <>
    {inline && !suspended && !localError && !state.error && !pdfFailed && (!autoReview || canSave) &&
      <FormModal inline visible title="Leyendo PDF" onClose={onClose}><Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>{statusText || 'Preparando la revisión del catálogo…'}</Text></FormModal>}
    <CatalogScanReview inline={inline} visible={!suspended && (!inline || !!preparation?.paused || !!localError || !!state.error || pdfFailed || (autoReview && !canSave && !saving))}
      pdfOnly={assistant} title={assistant ? 'Importar PDF del proveedor' : catalog.name} pages={state.draft.pages} rows={state.draft.rows} issues={review.issues} ready={state.ready}
      busy={working || saving || preparing} reading={state.reading} canRead={canRead} canSave={canSave} disabled={disabled}
      statusText={statusText} error={localError || state.error} hasDraft={!!preparation || !!state.draft.pages.length || !!state.draft.rows.length}
      recovery={!state.ready && !!state.error} onRecover={() => { void recover(); }}
      quotaText={(quota === null ? 'Escaneos sin límite en tu plan.' : quota === undefined ? 'Cada página con contenido utiliza un escaneo del plan.' : `${quota} ${quota === 1 ? 'escaneo disponible' : 'escaneos disponibles'} · Cada página con contenido utiliza un escaneo.`) + (state.draft.skippedPages ? ` ${state.draft.skippedPages} páginas sin contenido omitidas sin usar IA.` : '')}
      pdfProgress={preparation ? { current: preparation.nextPage, total: preparation.total, paused: !!preparation.paused, skipped: state.draft.skippedPages ?? 0 } : undefined}
      onContinuePdf={() => { void continuePdf(); }} onFinishPdf={() => { void finishPdf(); }}
      onPdf={() => { void choosePdf(); }} onImages={source => { void chooseImages(source); }} onRead={() => { void read(); }}
      onRetry={id => { void read(id); }} onRemove={remove} onToggle={id => update(() => engine.current!.toggle(id))}
      onEdit={async (id, values) => {
        if (!allowed()) throw new Error('Pausa la lectura o vuelve a abrir el catálogo para editar.');
        setLocalError(null);
        try { await engine.current!.edit(id, values); } catch (problem) { report(problem); throw problem; }
      }} onSave={() => { void save(); }} onClose={() => { void close(); }}
      onDiscard={discard} onCancel={() => { void pause(); }} />
    {!!preparation && !pdfFailed && <SupplierCatalogPdfRenderer key={preparation.document.id + ':' + pdfAttempt} document={preparation.document}
      page={preparation.total === null || preparation.paused ? null : preparation.nextPage} onDocument={total => { void pdfDocument(total); }} onPage={value => { void pdfPage(value); }} onSkipped={value => { void pdfSkipped(value); }}
      onError={text => { if (alive.current) { setPdfFailed(true); setLocalError(text + ' Pulsa PDF para reintentar o descarta esta revisión.'); } }} />}
  </>;
}
