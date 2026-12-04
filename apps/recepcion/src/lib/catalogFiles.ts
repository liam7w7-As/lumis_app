import { Directory, File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { Platform } from 'react-native';
import { createCatalogId } from './catalogId';

export function writeCatalogExport(name: string, content: string, encoding: 'utf8' | 'base64' = 'utf8'): File {
  const root = new Directory(Paths.cache, 'recepcion-exports');
  root.create({ idempotent: true, intermediates: true });
  try {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const entry of root.list()) {
      if (entry instanceof Directory && /^[0-9a-f-]{36}$/.test(entry.name) &&
          (entry.info().modificationTime ?? Date.now()) < cutoff) entry.delete();
    }
  } catch { /* El sistema puede haber liberado los temporales. */ }
  const folder = new Directory(root, createCatalogId());
  folder.create();
  const file = new File(folder, name);
  file.create();
  file.write(content, { encoding });
  return file;
}

export async function saveCatalogFile(file: File, mimeType: string): Promise<boolean> {
  if (Platform.OS === 'android') {
    let folder: Directory;
    try {
      folder = await Directory.pickDirectoryAsync();
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === 'ERR_PICKER_CANCELLED') return false;
      throw error;
    }
    const bytes = await file.bytes();
    const destination = folder.createFile(file.name, mimeType);
    try {
      destination.write(bytes);
    } catch (error) {
      try { destination.delete(); } catch { /* El proveedor de archivos puede bloquear la limpieza. */ }
      throw error;
    }
    return true;
  }

  if (!(await isAvailableAsync())) throw new Error('Este dispositivo no tiene un selector para guardar archivos.');
  await shareAsync(file.uri, { mimeType, dialogTitle: 'Guardar archivo' });
  return true;
}
