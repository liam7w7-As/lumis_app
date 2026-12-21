import { useState, type CSSProperties } from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useSession, broadcastSession } from '../context/SessionContext';
import { FeedbackProvider, useFeedback, errorMessage } from '../components/Feedback';
import { ErrorCard, Loading } from '../components/AppElements';
import { Icon } from '../components/Icon';
import { safeReturnPath } from '../lib/returnPath';
import { loginColors } from '../lib/loginAppearance';

function LoginContent() {
  const session = useSession(), { state } = session;
  const { next } = useLocalSearchParams<{ next?: string }>();
  const feedback = useFeedback();
  const [mode, setMode] = useState<'login' | 'register'>('login'), [name, setName] = useState(''), [username, setUsername] = useState('');
  const [password, setPassword] = useState(''), [visible, setVisible] = useState(false), [remember, setRemember] = useState(true);
  if (state.status === 'loading') return <Loading message="Comprobando tu sesión…" />;
  if (state.user) return <Redirect href={safeReturnPath(next)} />;
  if (state.status === 'unavailable') return <main className="auth-screen"><ErrorCard message={state.error || 'No se pudo comprobar tu sesión.'} onRetry={() => void session.refresh()} /><button className="button secondary" disabled={state.busy} onClick={() => void session.logout().then(broadcastSession).catch(error => feedback.show({ title: 'No se pudo cerrar sesión', message: errorMessage(error), tone: 'error' }))}>Cerrar la sesión guardada</button></main>;
  return <main className="auth-screen"><form key={mode} className="auth-form page-enter" onSubmit={event => {
    event.preventDefault(); if (state.busy) return;
    void (mode === 'login' ? session.login(username, password, remember) : session.register(name, username, password)).then(broadcastSession)
      .catch(error => feedback.show({ title: mode === 'login' ? 'No se pudo iniciar sesión' : 'No se pudo crear la cuenta', message: errorMessage(error), tone: 'error' }));
  }}>
    <header className="auth-heading"><div><h1>{mode === 'login' ? 'Bienvenido!' : 'Crear cuenta'}</h1><p>{mode === 'login' ? 'Inicia sesión para continuar' : 'Regístrate para continuar'}</p></div><div className="auth-lock"><Icon name="lock" /></div></header>
    <label className="auth-input"><Icon name="user" /><span className="sr-only">Usuario</span><input aria-label="Usuario" autoComplete="username" autoCapitalize="none" required maxLength={60} placeholder="Usuario" value={username} disabled={state.busy} onChange={event => setUsername(event.target.value)} /></label>
    {mode === 'register' && <label className="auth-input"><Icon name="user" /><span className="sr-only">Nombre</span><input aria-label="Nombre" autoComplete="name" placeholder="Nombre" required minLength={2} maxLength={120} value={name} disabled={state.busy} onChange={event => setName(event.target.value)} /></label>}
    <label className="auth-input"><Icon name="lock" /><span className="sr-only">Contraseña</span><input aria-label="Contraseña" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} type={visible ? 'text' : 'password'} placeholder="Contraseña" required minLength={mode === 'register' ? 8 : 1} maxLength={72} value={password} disabled={state.busy} onChange={event => setPassword(event.target.value)} /><button type="button" className="icon-button" aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'} onClick={() => setVisible(value => !value)}><Icon name="eye" /></button></label>
    {mode === 'login' && <label className="remember"><input type="checkbox" checked={remember} disabled={state.busy} onChange={event => setRemember(event.target.checked)} />Recordar sesión</label>}
    {state.error && <p className="field-error" role="alert">{state.error}</p>}
    <button className="button primary large" disabled={state.busy}>{state.busy ? <><span className="spinner" />{mode === 'login' ? 'Iniciando sesión…' : 'Creando cuenta…'}</> : mode === 'login' ? 'Iniciar sesión' : 'Crear cuenta'}</button>
    <button type="button" className="text-button auth-switch" disabled={state.busy} onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setPassword(''); }}>{mode === 'login' ? '¿No tienes cuenta? Regístrate' : '¿Ya tienes cuenta? Inicia sesión'}</button>
  </form><footer className="auth-footer"><img src="/brand/lumis-logo.png" alt="Lumis · Cotiza y vende" /><span>Lumis web</span></footer></main>;
}
export default function Login() { const [colors] = useState(loginColors); return <div className="lumis-app" style={colors as CSSProperties}><FeedbackProvider><LoginContent /></FeedbackProvider></div>; }
