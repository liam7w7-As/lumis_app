import { useState, type ReactNode } from 'react';
import { router } from 'expo-router';
import { Icon } from './Icon';
import { useWorkspace } from '../context/WorkspaceContext';
import { GuideHelpButton } from '../tutorials/TutorialProvider';

export function Loading({ message = 'Cargando…' }: { message?: string }) { return <div className="loading-screen" role="status"><span className="spinner" />{message}</div>; }
export function ErrorCard({ message, onRetry }: { message: string; onRetry?(): void }) {
  return <div className="notice-card" role="alert"><Icon name="warning" /><p>{message}</p>{onRetry && <button className="button secondary" onClick={onRetry}>Reintentar</button>}</div>;
}
export function PageHeader({ title, onBack, children }: { title: string; onBack?: () => void; children?: ReactNode }) {
  return <header className="page-header"><button className="icon-button" aria-label="Volver" onClick={onBack ?? (() => router.push('/dashboard'))}><Icon name="back" /></button><h1>{title}</h1><div className="header-actions"><GuideHelpButton />{children}</div></header>;
}
export function CompanyLogo() {
  const { business } = useWorkspace();
  const path = business?.logo_url?.startsWith('/uploads/') ? business.logo_url : null;
  const [failed, setFailed] = useState<string | null>(null);
  return <img className={'company-logo' + (!path || failed === path ? ' default-logo' : '')}
    src={path && failed !== path ? path : '/brand/lumis-logo.png'} alt={business?.nombre || 'Lumis · Cotiza y vende'} onError={() => { if (path) setFailed(path); }} />;
}
export function SwitchRow({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange(value: boolean): void }) {
  return <label className="switch-row"><span>{label}</span><input className="switch" type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /></label>;
}
