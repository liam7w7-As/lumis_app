import { useCallback, useEffect, useState } from 'react';
import { router } from 'expo-router';
import { CompanyLogo, ErrorCard } from '../../components/AppElements';
import { Icon } from '../../components/Icon';
import { LicenseCard } from '../../components/LicenseCard';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useFeedback, errorMessage } from '../../components/Feedback';
import type { DashboardPeriod, DashboardStats } from '../../lib/models';

export default function Dashboard() {
  const { user, request, changeTheme, dark } = useWorkspace();
  const feedback = useFeedback();
  const [period, setPeriod] = useState<DashboardPeriod>('semana'), [data, setData] = useState<DashboardStats | null>(null);
  const [error, setError] = useState(''), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [retry, setRetry] = useState(0);
  const load = useCallback((signal: AbortSignal) => request<{ dashboard: DashboardStats }>('/api/dashboard?period=' + period, { signal })
    .then(reply => { if (!signal.aborted) { setData(reply.data.dashboard); setError(''); } })
    .catch(cause => { if (!signal.aborted) setError(errorMessage(cause)); })
    .finally(() => { if (!signal.aborted) setLoading(false); }), [request, period]);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load, retry]);
  const stats = data?.period === period ? data : null;
  return <main className="app-page dashboard page-enter"><header className="dashboard-header"><CompanyLogo /><nav aria-label="Acciones de inicio"><button className="icon-button" aria-label="Ayuda de esta pantalla" onClick={() => feedback.show({ title: 'Inicio', message: 'Elige Cotizaciones, Ventas, Recepción o Mi catálogo. En Configuración puedes gestionar tu empresa, usuarios y preferencias.', tone: 'info' })}><Icon name="info" /></button><button className="icon-button" disabled={busy} aria-label={dark ? 'Activar modo claro' : 'Activar modo oscuro'} onClick={() => { setBusy(true); void changeTheme(dark ? 'light' : 'dark').catch(cause => feedback.show({ title: 'Apariencia', message: errorMessage(cause), tone: 'error' })).finally(() => setBusy(false)); }}><Icon name={dark ? 'sun' : 'moon'} /></button><button className="icon-button" aria-label="Configuración" onClick={() => router.push('/settings')}><Icon name="settings" /></button></nav></header>
    <h1 className="greeting">Hola, {user.name.split(' ')[0] || user.username}!</h1><LicenseCard />
    <section className="action-grid" aria-label="Módulos de Lumis">{[
      { label: 'Cotizaciones', icon: 'quote', path: '/quotes' }, { label: 'Ventas', icon: 'sale', path: '/pos' },
      { label: 'Recepción', icon: 'reception', path: '/recepcion' }, { label: 'Mi catálogo', icon: 'catalog', path: '/mi-catalogo' },
    ].map(module => <button key={module.path} className="action-card" onClick={() => router.push(module.path)}><Icon name={module.icon as 'quote' | 'sale' | 'reception' | 'catalog'} /><span>{module.label}</span></button>)}</section>
    <section className="statistics"><div className="statistics-heading"><h2>Estadísticas</h2><div className="segmented" aria-label="Periodo">{([['hoy', 'Hoy'], ['semana', 'Semana'], ['mes', 'Mes']] as const).map(([value, label]) => <button aria-pressed={period === value} key={value} onClick={() => { setPeriod(value); setLoading(true); }}>{label}</button>)}</div></div>
      <p className="muted small">{stats?.comparison ?? 'Comparación con el periodo anterior'}</p>
      {error && <ErrorCard message={error} onRetry={() => { setLoading(true); setRetry(value => value + 1); }} />}
      {loading && !stats ? <p role="status">Cargando estadísticas…</p> : stats && <><div className="stats-grid">{([
        ['quotes', 'Cotizaciones', 'quote'], ['approved', 'Aprobadas', 'check'], ['sales', 'Ventas', 'sale'], ['receivable', 'Por cobrar', 'sale'],
      ] as const).map(([key, label, icon]) => <article className="stat-card" key={key}><Icon name={icon} /><strong>{stats[key].value}</strong><span>{label}</span><small>{stats[key].changePercent === null ? 'Sin base previa' : stats[key].changePercent === 0 ? 'Sin cambio' : `${stats[key].changePercent! > 0 ? '↑' : '↓'} ${Math.abs(stats[key].changePercent!)}%`}</small></article>)}</div><div className="chart" aria-label="Ventas por periodo"><h3>Ventas · cantidad</h3><div className="chart-bars">{stats.chart.map((bar, i) => <div key={i} className="chart-column"><span>{bar.value}</span><div className="bar-track"><div style={{ height: Math.max(2, bar.value / Math.max(1, ...stats.chart.map(item => item.value)) * 100) + '%' }} /></div><small>{bar.label}</small></div>)}</div></div></>}
    </section>
  </main>;
}
