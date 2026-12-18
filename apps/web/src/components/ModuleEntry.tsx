import { useEffect, useState } from 'react';
import { PageHeader, ErrorCard } from './AppElements';
import { useWorkspace } from '../context/WorkspaceContext';
import { errorMessage } from './Feedback';
import type { ReceptionModuleSession } from '../lib/models';
export function ModuleEntry({ title, reception = false }: { title: string; reception?: boolean }) {
  const { request } = useWorkspace();
  const [error, setError] = useState(''), [ready, setReady] = useState(!reception), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!reception) return;
    const controller = new AbortController();
    void request<{ session: ReceptionModuleSession }>('/api/modules/recepcion/session', { signal: controller.signal }).then(() => { if (!controller.signal.aborted) setReady(true); })
      .catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [request, reception, attempt]);
  return <main className="app-page page-enter"><PageHeader title={title} />{error ? <ErrorCard message={error} onRetry={() => { setError(''); setAttempt(value => value + 1); }} /> : <section className="settings-card"><h2>{ready ? 'Próximamente en Lumis web' : 'Comprobando tu acceso…'}</h2><p className="muted">{ready ? 'Estamos preparando este módulo para que puedas usarlo igual que en tu aplicación. Tus datos siguen disponibles en la app de Lumis.' : 'Verificando los permisos de tu cuenta.'}</p></section>}</main>;
}
