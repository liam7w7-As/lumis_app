import { guides, type WebGuideKey } from './guides';

export type Progress = { guide: WebGuideKey; version: 1; status: 'in_progress' | 'completed' | 'skipped'; stepId: string | null; updatedAt: string };
export function createTutorialProgress(io: { read(signal: AbortSignal): Promise<Progress[]>; write(record: Progress, signal: AbortSignal): Promise<Progress> }) {
  let state = { ready: false, error: '', records: {} as Partial<Record<WebGuideKey, Progress>> };
  let revision = 0, active = true;
  let generation = 0;
  let controller = new AbortController();
  let queue = Promise.resolve();
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<typeof state>) => { if (active) { state = { ...state, ...patch }; listeners.forEach(listener => listener()); } };
  const valid = (record: Progress) => record && record.guide in guides && record.version === 1 && ['in_progress', 'completed', 'skipped'].includes(record.status);
  async function refresh() {
    const started = revision, epoch = generation, signal = controller.signal;
    try {
      await queue;
      const records = await io.read(signal);
      if (!active || epoch !== generation || signal.aborted) return;
      if (started !== revision) { publish({ ready: true }); return; }
      publish({ ready: true, error: '', records: Object.fromEntries(records.filter(valid).map(record => [record.guide, record])) });
    } catch { if (epoch === generation && !signal.aborted) publish({ ready: true, error: 'No se pudo consultar tu avance. Las guías siguen disponibles desde Ayuda.' }); }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh,
    save(guide: WebGuideKey, status: Progress['status'], stepId: string | null) {
      revision++;
      const record: Progress = { guide, status, stepId, version: 1, updatedAt: new Date().toISOString() };
      publish({ records: { ...state.records, [guide]: record } });
      queue = queue.catch(() => {}).then(async () => {
        if (!active) return;
        try { await io.write(record, controller.signal); publish({ error: '' }); }
        catch { publish({ error: 'No se pudo guardar el avance de esta guía. Puedes repetirla desde Ayuda.' }); }
      });
    },
    resume() { active = true; if (controller.signal.aborted) controller = new AbortController(); },
    dispose() { active = false; generation++; controller.abort(); },
  };
}
