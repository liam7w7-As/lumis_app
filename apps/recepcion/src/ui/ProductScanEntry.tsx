import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Image, StyleSheet } from 'react-native';
import type { ReceptionSheet } from '../lib/catalogSheet';
import { createCatalogId } from '../lib/catalogId';
import { Card, ProductPhotoBox } from './catalogUi';
import { Button, describeError, Notice, Page, Title } from './ReceptionScreens';
import { useReceptionHost } from './ReceptionHost';

export interface SheetReaderProps {
  online: boolean;
  onReadSheet(photo: string, id: string, signal: AbortSignal): Promise<ReceptionSheet>;
}

export function ProductScanEntry({ scale, online, onPickPhoto, onReadSheet, onRead, onManual, onBack }: SheetReaderProps & {
  scale: number;
  onPickPhoto(source: 'camera' | 'library'): Promise<string | null>;
  onRead(sheet: ReceptionSheet, photo: string): void;
  onManual(photo?: string): void;
  onBack(): void;
}) {
  const host = useReceptionHost();
  const canScan = host.allows('scan');
  const [photo, setPhoto] = useState<string>();
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const image = useRef<{ photo: string; id: string; attempted: boolean } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const active = useRef(true);
  const running = useRef(false);
  const canRecover = attempted && !host.readOnly && host.allows('writeCatalog');

  useEffect(() => {
    if (!canScan && !canRecover) { controller.current?.abort(); running.current = false; }
  }, [canScan, canRecover]);

  useFocusEffect(useCallback(() => {
    active.current = true;
    if (controller.current?.signal.aborted) {
      running.current = false;
      setBusy(false);
      if (image.current) setError('La lectura se interrumpió. Puedes reintentar o continuar escribiendo.');
    }
    return () => { active.current = false; controller.current?.abort(); };
  }, []));

  async function read(source?: 'camera' | 'library') {
    const recovering = !source && !!image.current?.attempted && !host.readOnly && host.allows('writeCatalog');
    if (running.current || !online || (!canScan && !recovering)) return;
    running.current = true;
    setBusy(true);
    setError(undefined);
    const request = new AbortController();
    controller.current = request;
    try {
      if (source) {
        const selected = await onPickPhoto(source);
        if (!active.current || request.signal.aborted || !selected) return;
        image.current = { photo: selected, id: createCatalogId(), attempted: false };
        setAttempted(false);
        setPhoto(selected);
      }
      const current = image.current;
      if (!current) return;
      current.attempted = true;
      setAttempted(true);
      const sheet = await (host.readSheet ?? onReadSheet)(current.photo, current.id, request.signal);
      if (active.current && !request.signal.aborted) onRead(sheet, current.photo);
    } catch (cause) {
      if (active.current && !request.signal.aborted) setError(describeError(cause, 'No se pudo leer la ficha. Puedes continuar escribiendo.'));
    } finally {
      if (controller.current === request) {
        running.current = false;
        if (active.current) setBusy(false);
      }
    }
  }

  const manual = () => { controller.current?.abort(); onManual(image.current?.photo); };
  return <Page>
    <Title title="Registrar producto" scale={scale} onBack={() => { controller.current?.abort(); onBack(); }}
      description="Elige cómo empezar. Podrás revisar y editar todos los datos." />
    <Card>
      {photo && <ProductPhotoBox variant="detail"><Image source={{ uri: `data:image/jpeg;base64,${photo}` }} style={styles.photo}
        resizeMode="contain" accessibilityLabel="Ficha elegida para la lectura" /></ProductPhotoBox>}
      {busy && <Notice message="Leyendo la ficha, un momento…" scale={scale} tone="warning" />}
      {!!error && <Notice message={error} scale={scale} />}
      {!online && <Notice message="El escaneo necesita internet. Puedes registrar el producto escribiendo." tone="warning" scale={scale} />}
      {!canScan && <Notice message={canRecover
        ? 'No hay nuevas lecturas disponibles. Puedes reintentar esta ficha o continuar escribiendo.'
        : 'La lectura de fichas no está disponible con tu acceso actual. Puedes continuar escribiendo.'} tone="warning" scale={scale} />}
      <Button label="Escanear ficha con la cámara" icon="camera-outline" onPress={() => void read('camera')} disabled={busy || !online || !canScan} scale={scale} />
      <Button label="Escanear ficha de la galería" icon="images-outline" onPress={() => void read('library')} disabled={busy || !online || !canScan} scale={scale} tone="secondary" />
      {!!photo && !!error && <Button label="Reintentar lectura" icon="refresh-outline" disabled={!online || busy || (!canScan && !canRecover)} onPress={() => void read()} scale={scale} tone="secondary" />}
      <Button label={photo ? 'Continuar escribiendo' : 'Escribir a mano'} icon="create-outline" onPress={manual} scale={scale} tone="secondary" />
    </Card>
  </Page>;
}

const styles = StyleSheet.create({ photo: { flex: 1, width: '100%' } });
