import { Slot } from 'expo-router';
import Head from 'expo-router/head';
import '../styles.css';
import '../motion.css';
import { SessionProvider } from '../context/SessionContext';

export default function WebLayout() {
  return <SessionProvider><Head><title>Lumis · Cotiza y vende</title><meta name="description" content="El espacio de trabajo de Lumis para tu negocio." /><meta name="robots" content="noindex, nofollow" /><meta name="theme-color" content="#5842f4" /></Head><Slot /></SessionProvider>;
}
