import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { GuideHelpButton, useTutorialSurface } from '../tutorials/TutorialProvider';
import type { WebGuideKey } from '../tutorials/guides';
import { VoiceModalSurface, ReceptionVoiceDock } from './voice/ReceptionVoice';
type Notice = { title: string; message: string; tone?: 'error' | 'success' | 'info'; action?: () => Promise<void>; actionLabel?: string; onClose?: () => void };
const Context = createContext<{ show(notice: Notice): void } | null>(null);
export function Modal({ title, children, onClose, busy = false, footer, guide }: { title: string; children: ReactNode; onClose(): void; busy?: boolean; footer?: ReactNode; guide?: WebGuideKey }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useTutorialSurface(id, guide, ref);
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return <dialog ref={ref} className="modal" aria-labelledby={id} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="modal-head"><h2 id={id}>{title}</h2><div className="header-actions">{guide && <GuideHelpButton />}<button type="button" className="icon-button" aria-label="Cerrar ventana" disabled={busy} onClick={onClose}><Icon name="close" /></button></div></header>
    <VoiceModalSurface id={id} /><div className="modal-body">{children}</div><ReceptionVoiceDock surface={id} />{footer && <footer className="modal-actions">{footer}</footer>}
  </dialog>;
}
export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notice[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const notice = notices[0] ?? null;
  const show = useCallback((next: Notice) => { setNotices(previous => [...previous, next]); }, []);
  const close = () => { const callback = notice?.onClose; setNotices(previous => previous.slice(1)); setError(''); callback?.(); };
  return <Context.Provider value={{ show }}>{children}{notice && <Modal title={notice.title} busy={busy} onClose={close}
    footer={<><button className={'button ' + (notice.action ? 'secondary' : 'primary')} disabled={busy} onClick={close}>{notice.action ? 'Cancelar' : 'Entendido'}</button>{notice.action && <button className="button primary" disabled={busy} onClick={() => {
      setBusy(true); void notice.action!().then(close).catch(cause => setError(errorMessage(cause))).finally(() => setBusy(false));
    }}>{busy ? 'Guardando…' : notice.actionLabel ?? 'Confirmar'}</button>}</>}>
    <div className={'feedback-symbol ' + (notice.tone ?? 'info')}><Icon name={notice.tone === 'success' ? 'check' : notice.tone === 'error' ? 'warning' : 'info'} /></div>
    <p className="modal-message">{notice.message}</p>{error && <p role="alert" className="field-error">{error}</p>}
  </Modal>}</Context.Provider>;
}
export function useFeedback() { const value = useContext(Context); if (!value) throw Error('FeedbackProvider is required'); return value; }
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'No se pudo completar la operación. Intenta nuevamente.';
