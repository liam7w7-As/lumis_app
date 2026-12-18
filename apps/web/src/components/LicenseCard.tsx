import { useEffect, useSyncExternalStore } from 'react';
import { Link } from 'expo-router';
import { useWorkspace } from '../context/WorkspaceContext';
import { useFeedback } from './Feedback';
import { Icon } from './Icon';
import { ErrorCard } from './AppElements';
import { formatLicenseExpiry, licenseExpiryMessage, licenseStatusLabel } from '../../../mobile/src/lib/licensePresentation';

export function LicenseNotice() {
  const { licenseStore } = useWorkspace();
  const { change } = useSyncExternalStore(licenseStore.subscribe, licenseStore.getSnapshot, licenseStore.getSnapshot);
  const { show } = useFeedback();
  useEffect(() => {
    if (!change) return;
    const license = change.current;
    show({ title: license.readOnly ? 'Revisa tu plan' : 'Tu plan se actualizó', tone: 'info',
      message: `Tu empresa tiene el plan ${license.planName}. Estado: ${licenseStatusLabel(license)}. ${license.expiresOn ? 'Vencimiento: ' + formatLicenseExpiry(license.expiresOn) + '.' : 'Sin fecha de vencimiento.'} ${license.readOnly ? 'Puedes consultar y exportar tus documentos.' : 'Los cambios ya están disponibles, sin cerrar sesión.'}`,
      onClose: () => { void licenseStore.acknowledge(change.key); },
    });
  }, [change, licenseStore, show]);
  return null;
}
export function LicenseCard({ expanded = false }: { expanded?: boolean }) {
  const { license, licenseError, licenseStore } = useWorkspace();
  if (!license) return <div className="plan-card">{licenseError ? <ErrorCard message={licenseError} onRetry={() => void licenseStore.refresh()} /> : <p role="status">Comprobando tu plan…</p>}</div>;
  const restricted = license.readOnly || !license.hasSeat || license.state !== 'active';
  return <details className="plan-card" open={expanded || undefined}><summary><span className="plan-icon"><Icon name="shield" /></span><span className="plan-summary"><span><strong>Plan {license.planName}</strong><span className={'plan-status' + (restricted ? ' restricted' : '')}>{licenseStatusLabel(license)}</span></span><small>{license.plan === 'free' ? 'Cupos totales, por única vez' : 'Vence el ' + formatLicenseExpiry(license.expiresOn)}</small></span><Icon name="chevron" /></summary>
    <div className="plan-details"><div className="plan-metrics"><div><span>VENCIMIENTO</span><strong>{license.plan === 'free' ? 'Sin vencimiento' : formatLicenseExpiry(license.expiresOn)}</strong><small>{licenseExpiryMessage(license)}</small></div><div><span>USUARIOS HABILITADOS</span><strong>{license.users.enabled}{license.users.limit === null ? '' : ' / ' + license.users.limit}</strong><small>{license.users.limit === null ? 'Sin límite de usuarios' : 'Cupos de tu empresa'}</small></div></div>
      <div className="quota-grid">{(['quotes', 'sales', 'deliveries', 'scans'] as const).filter(key => key !== 'scans' || license.scannerAvailable).map(key => <div key={key}><strong>{license.quotas[key].used} / {license.quotas[key].limit ?? '∞'}</strong><small>{{ quotes: 'Cotizaciones', sales: 'Ventas', deliveries: 'Entregas', scans: 'Escaneos' }[key]}</small></div>)}</div>
      {restricted && <p className="field-error">Puedes consultar y exportar. Revisa tu plan para volver a crear y editar.</p>}
      {licenseError && <ErrorCard message={licenseError} onRetry={() => void licenseStore.refresh()} />}
      {!expanded && <Link className="text-button" href="/license">Ver mi plan y cupos <Icon name="chevron" /></Link>}
    </div>
  </details>;
}
