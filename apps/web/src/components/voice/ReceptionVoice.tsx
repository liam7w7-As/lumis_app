import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useVoice } from '../assistant/useVoice';
import { spokenNumber } from '../../../../recepcion/src/lib/spanishVoice';
import { Icon } from '../Icon';

type Target = { id: string; label: string; read(): { value: string; disabled: boolean; numeric: boolean; maxLength?: number; apply(text: string): void } | null };
type ContextValue = {
  enabled: boolean; supported: boolean; allowed: boolean; error: string; target: string | null;
  stage: 'idle' | 'opening' | 'listening' | 'processing'; surface: string | null;
  setEnabled(value: boolean): void; select(target: Target): void; forget(id: string): void;
  registerSurface(id: string): () => void; start(): void; stop(): void; cancel(): void;
};
const Context = createContext<ContextValue | null>(null);
export const useReceptionVoice = () => useContext(Context);
export function ReceptionVoiceProvider({ children, allowed }: { children: ReactNode; allowed: boolean }) {
  const { request, user } = useWorkspace();
  const key = `lumis.web.reception.voice.${user.businessId}.${user.id}`;
  const [enabled, setEnabledState] = useState(() => { try { return localStorage.getItem(key) === 'on'; } catch { return false; } });
  const [error, setError] = useState(''), [targetLabel, setTargetLabel] = useState<string | null>(null), [surfaces, setSurfaces] = useState<string[]>([]);
  const target = useRef<Target | null>(null);
  const started = useRef<{ id: string; value: string } | null>(null);
  const voice = useVoice(request, text => {
    const field = target.current?.read();
    const recording = started.current;
    if (!field || field.disabled || !recording || target.current?.id !== recording.id) return;
    if (field.value !== recording.value) { setError('El campo cambió mientras dictabas. Vuelve a seleccionarlo para intentarlo de nuevo.'); return; }
    const result = field.numeric ? spokenNumber(text) : text.trim();
    if (!result) { setError(field.numeric ? 'No se identificó un número claro. Dicta solo la cantidad o el precio.' : 'No se reconoció texto. Acércate al micrófono e inténtalo de nuevo.'); return; }
    field.apply(field.maxLength ? result.slice(0, field.maxLength) : result);
  }, cause => setError(cause instanceof Error ? cause.message : 'No se pudo completar el dictado.'), 'reception');
  const cancelRef = useRef(voice.cancel);
  useLayoutEffect(() => { cancelRef.current = voice.cancel; }, [voice.cancel]);
  const clear = useCallback(() => { cancelRef.current(); target.current = null; started.current = null; setTargetLabel(null); setError(''); }, []);
  const registerSurface = useCallback((id: string) => {
    clear(); setSurfaces(previous => [...previous, id]);
    return () => { clear(); setSurfaces(previous => previous.filter(item => item !== id)); };
  }, [clear]);
  const forget = useCallback((id: string) => { if (target.current?.id === id) clear(); }, [clear]);
  useEffect(() => { if (!allowed) { const frame = requestAnimationFrame(clear); return () => cancelAnimationFrame(frame); } }, [allowed, clear]);
  const setEnabled = (value: boolean) => {
    clear(); setEnabledState(value);
    try { localStorage.setItem(key, value ? 'on' : 'off'); }
    catch { setError('La preferencia de voz se aplicó, pero no se pudo conservar en este navegador.'); }
  };
  return <Context.Provider value={{ enabled, allowed, supported: voice.supported, error, target: targetLabel, stage: voice.stage, surface: surfaces.at(-1) ?? null,
    setEnabled, registerSurface, cancel: voice.cancel, stop: voice.stop,
    select(field) { if (target.current?.id !== field.id) voice.cancel(); target.current = field; setTargetLabel(field.label); setError(''); },
    forget,
    start() { const field = target.current?.read(); if (!allowed || !enabled) return; if (!field || field.disabled) { setError('Selecciona primero el campo que quieres rellenar.'); return; } started.current = { id: target.current!.id, value: field.value }; setError(''); void voice.start(); },
  }}><div className="reception-voice-scope" onFocusCapture={event => {
    const element = event.target as HTMLElement;
    if (element.matches('input,select,textarea') && !element.dataset.voiceId) clear();
  }}>{children}</div></Context.Provider>;
}
export function useVoiceField<T extends HTMLInputElement | HTMLTextAreaElement>(label: string, props: ComponentProps<'input'> | ComponentProps<'textarea'>, ref: RefObject<T | null>) {
  const voice = useReceptionVoice(), id = useId();
  const forget = voice?.forget;
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; }, [props]);
  useEffect(() => () => forget?.(id), [forget, id]);
  const type = 'type' in props ? props.type : 'textarea';
  const eligible = !!voice && !props.disabled && !props.readOnly && (!type || ['text', 'email', 'tel', 'url', 'search', 'number', 'textarea'].includes(type));
  return eligible ? {
    'data-voice-id': id,
    onFocus() { voice.select({ id, label, read() {
      const element = ref.current, p = latest.current;
      if (!element?.isConnected || element.disabled || element.readOnly) return null;
      return { value: element.value, disabled: !!p.disabled || !!p.readOnly, numeric: element instanceof HTMLInputElement && element.type === 'number', maxLength: p.maxLength,
        apply(text) { const change = { target: { ...element, value: text }, currentTarget: { ...element, value: text } }; (p.onChange as ((event: ChangeEvent<T>) => void) | undefined)?.(change as ChangeEvent<T>); element.focus(); },
      };
    } }); },
  } : {};
}
export function VoiceModalSurface({ id }: { id: string }) {
  const register = useReceptionVoice()?.registerSurface;
  useEffect(() => register?.(id), [register, id]);
  return null;
}
export function ReceptionVoiceSettings() {
  const voice = useReceptionVoice();
  if (!voice) return null;
  return <section className="voice-settings"><h3>Dictado por voz</h3><label className="switch-row"><span>Activar dictado por voz</span><input className="switch" role="switch" type="checkbox" checked={voice.enabled} disabled={!voice.allowed} onChange={e => voice.setEnabled(e.target.checked)} /></label><p className="muted small">Selecciona el campo y usa el micrófono de la pantalla. Revisa lo dictado antes de guardar.</p>{!voice.allowed && <p className="muted small">El dictado requiere permiso para editar en Recepción.</p>}{!voice.supported && <p className="field-error">Este navegador no permite grabar audio. Prueba con un navegador actualizado.</p>}</section>;
}
export function ReceptionVoiceDock({ surface = null }: { surface?: string | null }) {
  const voice = useReceptionVoice();
  if (!voice?.enabled || !voice.allowed || voice.surface !== surface) return null;
  const active = voice.stage !== 'idle', recording = voice.stage === 'listening';
  return <div className={'voice-dock' + (recording ? ' is-recording' : '')} role="region" aria-label="Dictado de Recepción">
    <div className="voice-status" role="status"><span className="voice-indicator" />{recording ? 'Escuchando…' : voice.stage === 'opening' ? 'Abriendo micrófono…' : voice.stage === 'processing' ? 'Transcribiendo…' : 'Dictado activado'}<small>{voice.target ?? 'Selecciona un campo'}</small></div>
    {recording && <span className="assistant-wave" aria-hidden="true"><i /><i /><i /><i /></span>}
    <button type="button" className="icon-button" disabled={!voice.supported || voice.stage === 'opening' || voice.stage === 'processing' || !voice.target} aria-label={recording ? 'Terminar dictado' : 'Dictar en el campo seleccionado'} onClick={() => recording ? voice.stop() : voice.start()}>{voice.stage === 'opening' || voice.stage === 'processing' ? <span className="spinner" /> : <Icon name={recording ? 'stop' : 'mic'} />}</button>
    {active && <button className="icon-button" type="button" aria-label="Cancelar dictado" onClick={voice.cancel}><Icon name="close" /></button>}
    {voice.error && <p className="field-error" role="alert">{voice.error}</p>}
  </div>;
}
