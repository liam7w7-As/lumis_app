import { useEffect, useRef, useState } from 'react';
import { setStringAsync } from 'expo-clipboard';
import { Platform } from 'react-native';
import { saveCatalogFile, writeCatalogExport } from '../lib/catalogFiles';
import { buildCatalogTechnicalSheet, catalogFileStem } from '../lib/catalogTechnicalSheet';
import type { CatalogProduct } from '../lib/catalogTypes';
import { Card, CatalogDialog, Heading, Muted } from './catalogUi';
import { Button, describeError, Notice } from './ReceptionScreens';
import { useReceptionHost } from './ReceptionHost';

export function CatalogArtwork({ artDone, admin, scale, onChange }: {
  artDone: boolean;
  admin: boolean;
  scale: number;
  onChange?: (done: boolean) => Promise<void>;
}) {
  const host = useReceptionHost();
  const canChange = host.allows('markArt');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);
  const action = admin ? 'Volver a arte pendiente' : 'Marcar arte como hecho';

  async function change() {
    if (!onChange || sending.current || !canChange) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onChange(!admin);
      setConfirm(false);
    } catch (cause) {
      setError(describeError(cause, 'No se pudo guardar el estado del arte.'));
      setConfirm(false);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <Card>
    <Heading scale={scale}>{artDone ? 'Arte hecho' : 'Arte pendiente'}</Heading>
    {canChange && onChange && artDone === admin && <Button label={action} onPress={() => setConfirm(true)} scale={scale} tone="secondary" />}
    {error && <Notice message={error} scale={scale} />}
    {canChange && confirm && <CatalogDialog title={admin ? '¿Volver a arte pendiente?' : '¿El arte ya está listo?'} scale={scale}
      onClose={() => { if (!sending.current) setConfirm(false); }}>
      <Muted scale={scale}>El equipo verá el nuevo estado del producto al sincronizar.</Muted>
      <Button label={action} onPress={() => void change()} busy={busy} scale={scale} />
      <Button label="Cancelar" onPress={() => setConfirm(false)} disabled={busy} scale={scale} tone="secondary" />
    </CatalogDialog>}
  </Card>;
}

type ExportAction = 'photo' | 'copy' | 'sheet';

export function CatalogDesignerDownloads({ product, category, scale, loadPhoto }: {
  product: CatalogProduct;
  category?: string;
  scale: number;
  loadPhoto?: (productId: string, version: string) => Promise<string | null>;
}) {
  const [job, setJob] = useState<ExportAction | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const running = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function run(action: ExportAction) {
    if (running.current) return;
    running.current = true;
    setJob(action);
    setMessage(null);
    try {
      if (action === 'copy') {
        if (!(await setStringAsync(buildCatalogTechnicalSheet(product, category)))) {
          throw new Error('No se pudo copiar la ficha técnica.');
        }
        if (mounted.current) setMessage({ text: 'Ficha técnica copiada.', tone: 'success' });
        return;
      }

      const stem = catalogFileStem(product.name);
      let saved: boolean;
      if (action === 'photo') {
        const base64 = await loadPhoto?.(product.id, product.photoVersion);
        if (!mounted.current) return;
        if (!base64) throw new Error('La foto aún no está disponible en este dispositivo. Vuelve a intentarlo con conexión.');
        saved = await saveCatalogFile(writeCatalogExport(`${stem}.jpg`, base64, 'base64'), 'image/jpeg');
      } else {
        saved = await saveCatalogFile(writeCatalogExport(`ficha-${stem}.txt`, buildCatalogTechnicalSheet(product, category)), 'text/plain');
      }
      if (saved && mounted.current && Platform.OS === 'android') {
        setMessage({ text: action === 'photo' ? 'Imagen guardada.' : 'Ficha técnica guardada.', tone: 'success' });
      }
    } catch (cause) {
      if (mounted.current) setMessage({ text: describeError(cause, 'No se pudo preparar el archivo. Inténtalo de nuevo.'), tone: 'error' });
    } finally {
      running.current = false;
      if (mounted.current) setJob(null);
    }
  }

  return <Card>
    <Heading scale={scale}>Material para diseño</Heading>
    <Button label="Descargar imagen" icon="image-outline" scale={scale} tone="secondary" busy={job === 'photo'} disabled={job !== null || !loadPhoto}
      onPress={() => void run('photo')} />
    <Button label="Copiar ficha técnica" icon="copy-outline" scale={scale} tone="secondary" busy={job === 'copy'} disabled={job !== null}
      onPress={() => void run('copy')} />
    <Button label="Descargar ficha técnica" icon="document-text-outline" scale={scale} tone="secondary" busy={job === 'sheet'} disabled={job !== null}
      onPress={() => void run('sheet')} />
    {message && <Notice message={message.text} tone={message.tone} scale={scale} />}
  </Card>;
}
