import { PageHeader } from '../../components/AppElements';
import { LicenseCard } from '../../components/LicenseCard';
import { useWorkspace } from '../../context/WorkspaceContext';
export default function License() {
  const { license } = useWorkspace();
  const support = license?.supportUrl?.startsWith('https://') ? license.supportUrl : null;
  return <main className="app-page page-enter"><PageHeader title="Mi plan" /><LicenseCard expanded />{support && <a className="button primary large support-button" target="_blank" rel="noopener noreferrer" href={support}>Consultar sobre mi plan</a>}</main>;
}
