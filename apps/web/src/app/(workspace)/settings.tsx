import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { router } from 'expo-router';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useSession, broadcastSession } from '../../context/SessionContext';
import { ErrorCard, Loading, PageHeader, SwitchRow } from '../../components/AppElements';
import { useFeedback, errorMessage } from '../../components/Feedback';
import { TeamSettings } from '../../components/TeamSettings';
import { businessFields, createSettingsForm, infoFields, type SettingKey } from '../../lib/settingsForm';
import { generatePalette } from '../../../../mobile/src/lib/brandColors';
import type { Business } from '../../lib/models';

export default function Settings() {
  const { business, loading, error, refresh } = useWorkspace();
  if (loading && !business) return <Loading message="Cargando configuración…" />;
  if (!business) return <main className="app-page"><PageHeader title="Configuración" /><ErrorCard message={error || 'No se pudo cargar tu empresa.'} onRetry={() => void refresh()} /></main>;
  return <SettingsContent business={business} />;
}
function SettingsContent({ business }: { business: Business }) {
  const { user, policy, license, saveBusiness, changeTheme } = useWorkspace();
  const session = useSession(), feedback = useFeedback();
  const [tab, setTab] = useState<'info' | 'color'>('info'), [busy, setBusy] = useState(false), [switchBusy, setSwitchBusy] = useState(false);
  const [form] = useState(() => createSettingsForm(businessFields(business)));
  const model = useSyncExternalStore(form.subscribe, form.getSnapshot, form.getSnapshot);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useLayoutEffect(() => { form.setWriter(async (key, value) => { const saved = await saveBusiness({ [key]: value }); return String(saved[key] ?? ''); }); }, [form, saveBusiness]);
  useEffect(() => { form.reset(businessFields(business)); }, [business, form]);
  const save = async (key: SettingKey) => {
    const ok = await form.save(key);
    if (!ok && alive.current) feedback.show({ title: 'No se pudo guardar', message: form.getSnapshot().states[key]?.message || 'Revisa el dato e intenta nuevamente.', tone: 'error' });
    return ok;
  };
  const leave = async (logout = false) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    await form.flush();
    if (Object.values(form.getSnapshot().states).some(state => state.status === 'error' || state.status === 'dirty')) {
      feedback.show({ title: 'Hay cambios sin guardar', message: 'Corrige los datos señalados antes de salir.', tone: 'error' }); return;
    }
    if (!logout) { router.push('/dashboard'); return; }
    setBusy(true); try { await session.logout(); broadcastSession(); } catch (cause) { feedback.show({ title: 'No se pudo cerrar sesión', message: errorMessage(cause), tone: 'error' }); } finally { setBusy(false); }
  };
  const toggle = (key: keyof Business, value: boolean) => {
    setSwitchBusy(true); void saveBusiness({ [key]: value }).catch(cause => feedback.show({ title: 'No se pudo guardar', message: errorMessage(cause), tone: 'error' })).finally(() => setSwitchBusy(false));
  };
  return <main className="app-page settings-page page-enter"><PageHeader title="Configuración" onBack={() => void leave()} />
    <div className="segmented settings-tabs">{([['info', 'Información'], ['color', 'Color de marca']] as const).map(([key, label]) => <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}{key === 'color' && !license?.features.brandColors ? ' · Pro' : ''}</button>)}</div>
    {tab === 'info' ? <div className="settings-stack">
      <AssetCard kind="logo" business={business} />
      <section className="settings-card"><h2>Información</h2><div className="form-grid information-grid">{infoFields.map(field => <label className="inline-field" key={field.key} data-state={model.states[field.key]?.status ?? 'idle'}><span>{field.label}<span className="save-dot" aria-label={model.states[field.key]?.status === 'saving' ? 'Guardando' : model.states[field.key]?.status === 'saved' ? 'Guardado' : undefined} /></span><input aria-label={field.label} maxLength={field.max} disabled={!policy.company} value={model.values[field.key]} onChange={event => form.change(field.key, event.target.value)} onBlur={() => { if (policy.company) void save(field.key); }} />{model.states[field.key]?.message && <small className="field-error">{model.states[field.key]?.message}</small>}</label>)}</div></section>
      {policy.admin ? <TeamSettings /> : <p className="muted">La configuración de empresa la administra el administrador.</p>}
      <AssetCard kind="sello" business={business} />
      <section className="settings-card"><h2>Pie del PDF</h2>{([
        ['mostrar_facebook', 'Facebook'], ['mostrar_instagram', 'Instagram'], ['mostrar_tiktok', 'TikTok'], ['mostrar_linkedin', 'LinkedIn'], ['mostrar_website', 'Sitio web'], ['mostrar_direccion', 'Dirección'],
      ] as const).map(([key, label]) => <SwitchRow key={key} label={label} checked={!!business[key]} disabled={!policy.company || switchBusy} onChange={value => toggle(key, value)} />)}</section>
      <section className="settings-card"><h2>Documentos PDF</h2><SwitchRow label="Mostrar marca" checked={business.pdf_mostrar_marca ?? true} disabled={!policy.company || switchBusy} onChange={value => toggle('pdf_mostrar_marca', value)} /><SwitchRow label="Mostrar procedencia" checked={business.pdf_mostrar_procedencia ?? true} disabled={!policy.company || switchBusy} onChange={value => toggle('pdf_mostrar_procedencia', value)} /></section>
      <h2 className="section-label">Apariencia de mi cuenta</h2><div className="segmented appearance">{([['system', 'Sistema'], ['light', 'Claro'], ['dark', 'Oscuro']] as const).map(([value, label]) => <button key={value} disabled={busy} aria-pressed={user.themeMode === value} onClick={() => { setBusy(true); void changeTheme(value).catch(cause => feedback.show({ title: 'Apariencia', message: errorMessage(cause), tone: 'error' })).finally(() => setBusy(false)); }}>{label}</button>)}</div>
      <h2 className="section-label">Cuenta</h2><section className="settings-card"><strong>{user.name}</strong><span className="muted">@{user.username} · {user.role === 'admin' ? 'Administrador' : 'Vendedor'}</span>{user.email && <span className="muted">{user.email}</span>}</section>
      <button className="help-guide settings-help" data-guide-target="help" onClick={() => router.push("/help")}><span className="help-button">?</span><span><strong>Centro de ayuda</strong><small className="muted">Retoma o repite los tutoriales de Lumis</small></span></button>
      <button className="button logout" disabled={busy} onClick={() => void leave(true)}>{busy ? 'Espera un momento…' : 'Cerrar sesión'}</button>
    </div> : <div className="settings-stack"><section className="settings-card"><h2>Color de marca</h2>{!policy.color && <p className="muted">{!license?.features.brandColors ? 'La paleta de colores está disponible en Pro y Plus.' : 'Solo el administrador con un plan activo puede cambiar el color.'}</p>}
      <label className="color-picker-label">Seleccionar color<input aria-label="Seleccionar color" type="color" value={/^#[a-fA-F0-9]{6}$/.test(model.values.color_primario) ? model.values.color_primario : '#5b3df5'} disabled={!policy.color} onChange={event => form.change('color_primario', event.target.value)} onBlur={() => { if (policy.color) void save('color_primario'); }} /></label>
      <label className="inline-field">Color hexadecimal<input aria-label="Color hexadecimal" maxLength={7} value={model.values.color_primario} disabled={!policy.color} onChange={event => form.change('color_primario', event.target.value)} onBlur={() => { if (policy.color) void save('color_primario'); }} /></label>
      <h3>Paleta seleccionada</h3><div className="palette">{Object.entries(generatePalette(model.values.color_primario)).filter(([key]) => ['brand-300', 'brand-400', 'brand-500', 'brand-600', 'brand-700'].includes(key)).map(([key, color]) => <span key={key} title={key} style={{ background: color }} />)}</div>
      <h3>Paletas sugeridas</h3><div className="preset-grid">{[['Morado', '#5F5BF2'], ['Océano', '#0EA5E9'], ['Esmeralda', '#10B981'], ['Atardecer', '#F97316'], ['Rosa', '#EC4899'], ['Grafito', '#64748B']].map(([label, color]) => <button className="preset" disabled={!policy.color} key={color} onClick={() => form.change('color_primario', color)}><span style={{ background: color }} />{label}</button>)}</div>
      <button className="button primary" disabled={!policy.color || model.states.color_primario?.status === 'saving'} onClick={() => { void save('color_primario').then(ok => { if (ok) feedback.show({ title: 'Color guardado', message: 'El color de marca se actualizó para tu empresa.', tone: 'success' }); }); }}>Guardar color</button>
    </section></div>}
    {policy.admin && !policy.writable && <p className="read-only-message">{license ? 'Tu empresa está en modo consulta. Puedes cambiar tus preferencias personales y gestionar el acceso a Recepción.' : 'Verificando tu plan antes de habilitar cambios.'}</p>}
  </main>;
}

function AssetCard({ kind, business }: { kind: 'logo' | 'sello'; business: Business }) {
  const { request, refresh, policy } = useWorkspace(), feedback = useFeedback();
  const [busy, setBusy] = useState(false);
  const path = kind === 'logo' ? business.logo_url : business.sello_url;
  const src = path?.startsWith('/uploads/') ? path : null;
  return <section className="settings-card"><h2>{kind === 'logo' ? 'Logo' : 'Sello'}</h2>{src && <img className="asset-preview" src={src} alt={kind === 'logo' ? 'Logo de la empresa' : 'Sello de la empresa'} />}
    <label className={'button secondary file-button' + (!policy.company || busy ? ' disabled' : '')}>{busy ? 'Subiendo imagen…' : src ? 'Cambiar imagen' : kind === 'logo' ? 'Subir logo' : 'Subir sello'}<input type="file" aria-label={kind === 'logo' ? 'Subir logo' : 'Subir sello'} accept="image/png,image/jpeg,image/webp" disabled={!policy.company || busy} onChange={event => {
      const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
      if (file.size > 8 * 1024 * 1024) { feedback.show({ title: 'La imagen es muy grande', message: 'Elige una imagen de hasta 8 MB.', tone: 'error' }); return; }
      setBusy(true);
      void new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = () => reject(Error('No se pudo leer la imagen.')); reader.readAsDataURL(file); })
        .then(base64 => request('/api/business/assets', { method: 'POST', body: { tipo: kind, base64 } })).then(async () => { await refresh(); feedback.show({ title: 'Imagen guardada', message: 'La imagen de tu empresa se actualizó.', tone: 'success' }); })
        .catch(cause => feedback.show({ title: 'No se pudo subir la imagen', message: errorMessage(cause), tone: 'error' })).finally(() => setBusy(false));
    }} /></label>{kind === 'sello' && <p className="muted small">Aparece en los documentos cuando «Incluir sello» está activo.</p>}
  </section>;
}
