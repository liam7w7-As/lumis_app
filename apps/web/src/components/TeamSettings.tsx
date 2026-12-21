import { useCallback, useEffect, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import type { Agent, Branch, ReceptionModuleMember, User } from '../lib/models';
import { Modal, useFeedback, errorMessage } from './Feedback';
import { ErrorCard } from './AppElements';
import { Icon } from './Icon';

export function TeamSettings() {
  const { request, policy, licenseStore } = useWorkspace();
  const feedback = useFeedback();
  const [data, setData] = useState<{ users: ReceptionModuleMember[]; agents: Agent[]; branches: Branch[] }>({ users: [], agents: [], branches: [] });
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState<{ kind: 'user' | 'agent' | 'branch'; id?: number; name?: string } | null>(null);
  const load = useCallback((signal?: AbortSignal) => Promise.all([
    request<{ users: ReceptionModuleMember[] }>('/api/modules/recepcion/access', { signal }),
    request<{ agents: Agent[] }>('/api/agents', { signal }), request<{ branches: Branch[] }>('/api/branches', { signal }),
  ]).then(([team, agents, branches]) => { if (!signal?.aborted) { setData({ users: team.data.users, agents: agents.data.agents, branches: branches.data.branches }); setError(''); } })
    .catch(cause => { if (!signal?.aborted) setError(errorMessage(cause)); }).finally(() => { if (!signal?.aborted) setLoading(false); }), [request]);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);
  const remove = (kind: 'agent' | 'branch', id: number) => feedback.show({ title: kind === 'agent' ? 'Eliminar agente' : 'Eliminar sucursal',
    message: '¿Quieres eliminar este registro de tu empresa?', actionLabel: 'Eliminar',
    action: async () => { await request('/api/' + (kind === 'agent' ? 'agents' : 'branches') + '/' + id, { method: 'DELETE' }); await load(); },
  });
  return <>{error && <ErrorCard message={error} onRetry={() => void load()} />}
    <section className="settings-card" data-guide-target="users"><div className="card-heading"><h2>Usuarios de la empresa</h2><button className="icon-button accent" aria-label="Añadir usuario" disabled={!policy.users || busy} onClick={() => setEditor({ kind: 'user' })}><Icon name="plus" /></button></div>
      {loading && <p role="status" className="muted small">Cargando equipo…</p>}
      {data.users.map(member => <div className="team-row" key={member.accountId}><div><strong>{member.name}</strong><small>@{member.username} · {member.role === 'admin' ? 'Administrador' : 'Vendedor'}{member.enabled ? '' : ' · Deshabilitado'}</small></div>
        {member.role !== 'admin' && <label className="permission-select"><span>Recepción</span><select aria-label={'Acceso a Recepción de ' + member.name} value={member.access} disabled={busy || !member.enabled} onChange={event => {
          setBusy(true); void request<{ users: ReceptionModuleMember[] }>('/api/modules/recepcion/access/' + member.accountId, { method: 'PUT', body: { access: event.target.value } })
            .then(reply => setData(previous => ({ ...previous, users: reply.data.users }))).catch(cause => feedback.show({ title: 'No se pudo cambiar el acceso', message: errorMessage(cause), tone: 'error' })).finally(() => setBusy(false));
        }}><option value="none">Sin acceso</option><option value="view">Solo consulta</option><option value="design">Diseño y registro</option></select></label>}
      </div>)}
      {!policy.users && <p className="muted small">Revisa los cupos y el estado de tu plan para añadir usuarios.</p>}
    </section>
    {(['agent', 'branch'] as const).map(kind => <section className="settings-card" key={kind}><div className="card-heading"><h2>{kind === 'agent' ? 'Agentes de venta' : 'Sucursal'}</h2><button className="icon-button accent" aria-label={kind === 'agent' ? 'Añadir agente' : 'Añadir sucursal'} disabled={!policy.company} onClick={() => setEditor({ kind })}><Icon name="plus" /></button></div>
      <div className="chips">{(kind === 'agent' ? data.agents : data.branches).map(item => <div className="name-chip" key={item.id}><span>{item.name}</span><button className="icon-button" aria-label={'Editar ' + item.name} disabled={!policy.company} onClick={() => setEditor({ kind, id: item.id, name: item.name })}><Icon name="edit" /></button><button className="icon-button danger" aria-label={'Eliminar ' + item.name} disabled={!policy.company} onClick={() => remove(kind, item.id)}><Icon name="trash" /></button></div>)}</div>
      {!(kind === 'agent' ? data.agents : data.branches).length && <p className="muted small">Todavía no hay {kind === 'agent' ? 'agentes de venta' : 'sucursales'} registrados.</p>}
    </section>)}
    {editor && <TeamEditor key={[editor.kind, editor.id].join(':')} editor={editor} onClose={() => setEditor(null)} onSaved={async () => { await load(); await licenseStore.refresh(); }} />}
  </>;
}

function TeamEditor({ editor, onClose, onSaved }: { editor: { kind: 'user' | 'agent' | 'branch'; id?: number; name?: string }; onClose(): void; onSaved(): Promise<void> }) {
  const { request, policy } = useWorkspace();
  const feedback = useFeedback();
  const [name, setName] = useState(editor.name ?? ''), [username, setUsername] = useState(''), [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const permitted = editor.kind === 'user' ? policy.users : policy.company;
  const title = editor.kind === 'user' ? 'Añadir usuario' : (editor.id ? 'Editar ' : 'Añadir ') + (editor.kind === 'agent' ? 'agente' : 'sucursal');
  const submit = async () => {
    if (!permitted || busy) return;
    setBusy(true); setError('');
    try {
      if (editor.kind === 'user') await request<{ user: User }>('/api/auth/users', { method: 'POST', body: { name: name.trim(), username: username.trim(), password, ...(email.trim() ? { email: email.trim() } : {}) } });
      else await request('/api/' + (editor.kind === 'agent' ? 'agents' : 'branches') + (editor.id ? '/' + editor.id : ''), { method: editor.id ? 'PATCH' : 'POST', body: { name: name.trim() } });
      await onSaved(); onClose(); feedback.show({ title: editor.kind === 'user' ? 'Usuario creado' : 'Cambios guardados',
        message: editor.kind === 'user' ? 'El usuario ya puede iniciar sesión. También se agregó su agente de venta.' : 'La información se actualizó para tu empresa.', tone: 'success' });
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  };
  return <Modal title={title} busy={busy} onClose={onClose} footer={<><button className="button secondary" disabled={busy} onClick={onClose}>Cancelar</button><button form="team-editor" className="button primary" disabled={busy || !permitted}>{busy ? 'Guardando…' : 'Guardar'}</button></>}>
    <form id="team-editor" className="form-grid" onSubmit={event => { event.preventDefault(); void submit(); }}><label>Nombre<input autoFocus autoComplete="off" required minLength={2} maxLength={editor.kind === 'user' ? 120 : 150} value={name} onChange={event => setName(event.target.value)} disabled={busy} /></label>
      {editor.kind === 'user' && <><label>Usuario<input autoComplete="off" required minLength={3} maxLength={60} value={username} onChange={event => setUsername(event.target.value)} disabled={busy} /></label><label>Correo (opcional)<input type="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} disabled={busy} /></label><label>Contraseña<input type="password" autoComplete="new-password" required minLength={8} maxLength={72} value={password} onChange={event => setPassword(event.target.value)} disabled={busy} /></label></>}
      {error && <p className="field-error" role="alert">{error}</p>}{!permitted && <p className="field-error">Tu cuenta o plan no permite guardar este cambio.</p>}
    </form>
  </Modal>;
}
