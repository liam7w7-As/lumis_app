import { Link } from 'expo-router';
export default function NotFound() {
  return <main className="not-found"><p className="eyebrow">LUMIS</p><h1>No encontramos esta página</h1><p>La dirección puede haber cambiado o todavía no estar disponible.</p><Link className="button primary" href="/">Volver al inicio</Link></main>;
}
