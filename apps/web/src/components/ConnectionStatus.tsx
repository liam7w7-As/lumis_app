import { useEffect, useState } from 'react';
import { webApi, WebApiError } from '../lib/api';
import { Icon } from './Icon';

export function ConnectionStatus() {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ status: 'checking' | 'ready' | 'unavailable'; message?: string }>({ status: 'checking' });
  useEffect(() => {
    const controller = new AbortController();
    void webApi.health(controller.signal).then(() => {
      if (!controller.signal.aborted) setState({ status: 'ready' });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ status: 'unavailable', message: error instanceof WebApiError ? error.message : 'No se pudo comprobar la conexión. Intenta nuevamente.' });
    });
    return () => controller.abort();
  }, [attempt]);
  const retry = () => { setState({ status: 'checking' }); setAttempt(value => value + 1); };
  const checking = state.status === 'checking';
  return <section className="connection-card" aria-labelledby="connection-title">
    <div className="connection-heading"><div className="icon-badge"><Icon name="globe" /></div><div><p className="eyebrow">CONEXIÓN</p><h2 id="connection-title">Tu servicio de Lumis</h2></div></div>
    <div className={'connection-result ' + state.status} role="status" aria-live="polite" aria-busy={checking}>
      <span className={'status-dot' + (checking ? ' pulse' : '')} aria-hidden="true" />
      <strong>{checking ? 'Comprobando conexión…' : state.status === 'ready' ? 'Servicio disponible' : 'No se pudo conectar'}</strong>
    </div>
    <p className="connection-detail">{state.status === 'ready' ? 'La web puede comunicarse con el mismo servicio que utiliza tu aplicación de Lumis.' : state.message ?? 'Estamos verificando la conexión con Lumis.'}</p>
    <button className="button secondary" type="button" onClick={retry} disabled={checking}><Icon name="retry" />{checking ? 'Comprobando…' : 'Comprobar otra vez'}</button>
  </section>;
}
