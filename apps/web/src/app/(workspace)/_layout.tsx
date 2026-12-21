import { Redirect, Slot, usePathname, useGlobalSearchParams } from 'expo-router';
import { useSession } from '../../context/SessionContext';
import { WorkspaceProvider } from '../../context/WorkspaceContext';
import { FeedbackProvider } from '../../components/Feedback';
import { Loading } from '../../components/AppElements';
import { LicenseNotice } from '../../components/LicenseCard';
import { PreviewProvider } from '../../context/PreviewContext';
import { AssistantHost } from '../../components/assistant/AssistantHost';
import { TutorialProvider } from '../../tutorials/TutorialProvider';
export default function AuthenticatedLayout() {
  const { state } = useSession(); const path = usePathname();
  const {type,tab}=useGlobalSearchParams<{type?:string;tab?:string}>();
  if (state.status === 'loading') return <Loading message="Abriendo tu cuenta…" />;
  if (!state.user) return <Redirect href={{ pathname: '/login', params: { next: /^\/pos\/\d+\/preview$/.test(path)&&type==='delivery'?path+'?type=delivery':/^\/pos\/\d+$/.test(path)&&tab==='delivery'?path+'?tab=delivery':path } }} />;
  return <WorkspaceProvider key={[state.user.id, state.user.businessId, state.user.role].join(':')} user={state.user}>
    <TutorialProvider><FeedbackProvider><PreviewProvider><LicenseNotice /><Slot /><AssistantHost /></PreviewProvider></FeedbackProvider></TutorialProvider>
  </WorkspaceProvider>;
}
