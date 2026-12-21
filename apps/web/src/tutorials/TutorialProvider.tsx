import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { usePathname, useGlobalSearchParams } from 'expo-router';
import { useWorkspace } from '../context/WorkspaceContext';
import { Icon } from '../components/Icon';
import { guides, guideForPath, type Step, type WebGuideKey } from './guides';
import { createTutorialProgress, type Progress } from './progress';

type Surface = { id: string; guide?: WebGuideKey; ref: RefObject<HTMLDialogElement | null> };
const Context = createContext<{
  start(): void; current: WebGuideKey | null; register(surface: Surface): () => void;
  progress: ReturnType<ReturnType<typeof createTutorialProgress>['getSnapshot']>; refresh(): Promise<void>;
} | null>(null);
export const useTutorial = () => useContext(Context);
export function useTutorialSurface(id: string, guide: WebGuideKey | undefined, ref: RefObject<HTMLDialogElement | null>) {
  const register = useTutorial()?.register;
  useEffect(() => register?.({ id, guide, ref }), [register, id, guide, ref]);
}
export function TutorialProvider({ children }: { children: ReactNode }) {
  const { request, policy, loading } = useWorkspace();
  const path = usePathname();
  const { tutorial: requestedGuide } = useGlobalSearchParams<{ tutorial?: string }>();
  const [surfaces, setSurfaces] = useState<Surface[]>([]);
  const register = useCallback((surface: Surface) => {
    setSurfaces(items => [...items, surface]);
    return () => setSurfaces(items => items.filter(item => item.id !== surface.id));
  }, []);
  const store = useMemo(() => createTutorialProgress({
    read: signal => request<{ progress: Progress[] }>('/api/tutorials', { signal }).then(reply => reply.data.progress),
    write: (record, signal) => request<{ progress: Progress }>('/api/tutorials/' + record.guide, { method: 'PUT', signal, body: { version: 1, status: record.status, stepId: record.stepId } }).then(reply => reply.data.progress),
  }), [request]);
  const progress = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => {
    store.resume(); void store.refresh();
    const resume = () => { if (!document.hidden) void store.refresh(); };
    window.addEventListener('focus', resume);
    return () => { store.dispose(); window.removeEventListener('focus', resume); };
  }, [store]);
  const surface = surfaces.at(-1);
  const current = surface ? surface.guide ?? null : guideForPath(path);
  const owner = surface?.id ?? path;
  const root = () => surface?.ref.current ?? document.querySelector('main.app-page');
  const steps = (key: WebGuideKey) => guides[key].steps.filter(step => (!step.admin || policy.admin) && !!root()?.querySelector(step.selector));
  const [run, setRun] = useState<{ owner: string; guide: WebGuideKey; stepId: string | null } | null>(null);
  const [offer, setOffer] = useState<string | null>(null);
  const offered = useRef(new Set<string>());
  const start = () => {
    if (!current) return;
    const options = steps(current);
    if (!options.length) return;
    setOffer(null);
    const record = progress.records[current];
    const stepId = record?.status === 'in_progress' && options.some(step => step.id === record.stepId) ? record.stepId : options[0].id;
    store.save(current, 'in_progress', stepId);
    setRun({ owner, guide: current, stepId });
  };
  const requested = useRef('');
  useEffect(() => {
    if (requestedGuide !== current || !current || !progress.ready || loading) return;
    const key = owner + ':' + requestedGuide;
    if (requested.current === key) return;
    const timer = setTimeout(() => { requested.current = key; start(); }, 450);
    return () => clearTimeout(timer);
    // The request identifies an explicit replay, regardless of prior completion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedGuide, current, owner, progress.ready, loading]);
  useEffect(() => {
    if (!current || loading || !progress.ready || progress.error || requestedGuide || offered.current.has(current) || progress.records[current]) return;
    let timer: ReturnType<typeof setTimeout>;
    const present = () => {
      const dialog = document.querySelector('dialog[open]');
      if (!steps(current).length || (dialog && dialog !== surface?.ref.current)) { timer = setTimeout(present, 500); return; }
      offered.current.add(current); setOffer(owner);
    };
    timer = setTimeout(present, 650);
    return () => clearTimeout(timer);
    // Wait for the actual controls, including lists that load after the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, loading, progress.ready, progress.error, progress.records, owner, requestedGuide]);
  const running = run?.owner === owner && run.guide === current ? run : null;
  const currentSteps = running ? steps(running.guide) : [];
  const index = Math.max(0, currentSteps.findIndex(step => step.id === running?.stepId));
  const step = currentSteps[index];
  const close = () => { setRun(null); setOffer(null); };
  return <Context.Provider value={{ current, start, register, progress, refresh: store.refresh }}>{children}
    {offer === owner && current && !running && <GuideOffer title={guides[current].title} description={guides[current].description} onStart={start} onClose={() => { store.save(current, 'skipped', null); close(); }} />}
    {running && step && <GuideLayer root={root} step={step} index={index} total={currentSteps.length} onClose={close} onMove={direction => {
      const next = index + direction;
      if (next >= currentSteps.length) { store.save(running.guide, 'completed', step.id); close(); }
      else if (next >= 0) { const stepId = currentSteps[next].id; store.save(running.guide, 'in_progress', stepId); setRun({ ...running, stepId }); }
    }} />}
  </Context.Provider>;
}
function GuideOffer({ title, description, onStart, onClose }: { title: string; description: string; onStart(): void; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const element = ref.current; element?.showModal(); return () => element?.close(); }, []);
  return <dialog ref={ref} className="guide-offer" aria-label={'Guía de ' + title} onCancel={e => { e.preventDefault(); onClose(); }}><div><strong>Conoce {title}</strong><p>{description}</p></div><button className="button primary" onClick={onStart}>Ver guía</button><button className="icon-button" onClick={onClose} aria-label="Omitir esta guía"><Icon name="close" /></button></dialog>;
}
export function GuideHelpButton() {
  const guide = useTutorial();
  return guide?.current ? <button type="button" className="icon-button help-button" onClick={guide.start} aria-label="Ayuda de esta pantalla" title="Ver guía"><span>?</span></button> : null;
}
function GuideLayer({ root, step, index, total, onClose, onMove }: { root(): Element | null; step: Step; index: number; total: number; onClose(): void; onMove(direction: -1 | 1): void }) {
  const dialog = useRef<HTMLDialogElement>(null), card = useRef<HTMLElement>(null);
  const title = useId(), mask = useId().replace(/[^\w]/g, '');
  const [rect, setRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  useEffect(() => {
    const target = root()?.querySelector<HTMLElement>(step.selector);
    target?.scrollIntoView({ block: 'start', behavior: 'instant' });
    const measure = () => {
      const box = target?.getBoundingClientRect();
      const height = card.current?.offsetHeight ?? 250;
      const viewport = window.visualViewport?.height ?? window.innerHeight;
      if (!box) { setRect(null); setTop(Math.max(12, (viewport - height) / 2)); return; }
      const y = Math.max(8, box.top - 6);
      const visible = { x: Math.max(8, box.left - 6), y, width: Math.min(box.width + 12, window.innerWidth - 16), height: Math.max(0, Math.min(box.height + 12, viewport - y - 8, viewport * .48)) };
      setRect(visible);
      setTop(Math.max(12, Math.min(visible.y + visible.height + 14 + height < viewport ? visible.y + visible.height + 14 : visible.y - height - 14, viewport - height - 12)));
    };
    const frame = requestAnimationFrame(measure);
    window.addEventListener('resize', measure); window.addEventListener('scroll', measure, true);
    const observer = new ResizeObserver(measure); if (card.current) observer.observe(card.current); if (target) observer.observe(target);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true); };
    // Root is a current DOM lookup, not a source of guide identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);
  return <dialog ref={dialog} className="guide-dialog" aria-labelledby={title} onCancel={e => { e.preventDefault(); onClose(); }}>
    <svg className="guide-shade" aria-hidden="true" width="100%" height="100%"><defs><mask id={mask}><rect width="100%" height="100%" fill="white" />{rect && <rect {...rect} rx="16" fill="black" />}</mask></defs><rect width="100%" height="100%" fill="#0f0f1999" mask={'url(#' + mask + ')'} />{rect && <rect {...rect} fill="transparent" stroke="var(--primary)" strokeWidth="3" rx="16" />}</svg>
    <section className="guide-card" ref={card} style={{ top: top ?? 24 }} key={step.id}><div className="guide-card-heading"><span className="muted small">Paso {index + 1} de {total}</span><button className="icon-button" aria-label="Cerrar guía y continuar después" onClick={onClose}><Icon name="close" /></button></div><h2 id={title}>{step.title}</h2><p>{step.body}</p><div className="guide-dots" aria-hidden="true">{Array.from({ length: total }, (_, i) => <i className={i === index ? 'active' : ''} key={i} />)}</div><footer><button className="button secondary" disabled={index === 0} onClick={() => onMove(-1)}>Anterior</button><button className="button primary" onClick={() => onMove(1)}>{index + 1 === total ? 'Terminar' : 'Siguiente'}</button></footer></section>
  </dialog>;
}
