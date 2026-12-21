import { router } from 'expo-router';
import { PageHeader, ErrorCard } from '../../components/AppElements';
import { Icon } from '../../components/Icon';
import { useTutorial } from '../../tutorials/TutorialProvider';
import { guides } from '../../tutorials/guides';

export default function Help() {
  const tutorial = useTutorial();
  return <main className="app-page page-enter help-page"><PageHeader title="Centro de ayuda" onBack={() => router.push('/settings')} /><p className="muted">Retoma una guía o repítela desde el botón ? de cada pantalla.</p>{tutorial?.progress.error && <ErrorCard message={tutorial.progress.error} onRetry={() => void tutorial.refresh()} />}<div className="help-guides">{Object.entries(guides).map(([key, guide]) => {
    const status = tutorial?.progress.records[key as keyof typeof guides]?.status;
    return <button key={key} className="help-guide" onClick={() => router.push({ pathname: guide.route, params: { tutorial: key } })}><span className="feedback-symbol"><Icon name={status === 'completed' ? 'check' : 'info'} /></span><span><strong>{guide.title}</strong><small className="muted">{guide.description}</small><small className="guide-status">{status === 'completed' ? 'Completada' : status === 'in_progress' ? 'En curso' : status === 'skipped' ? 'Puedes repetirla' : 'Por descubrir'}</small></span><Icon name="chevron" /></button>;
  })}</div></main>;
}
