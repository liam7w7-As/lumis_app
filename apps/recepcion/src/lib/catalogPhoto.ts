import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchCameraAsync, launchImageLibraryAsync, requestCameraPermissionsAsync, type ImagePickerAsset } from 'expo-image-picker';
import { CATALOG_LIMITS } from './catalogTypes';

export async function pickCatalogPhoto(source: 'camera' | 'library'): Promise<string | null> {
  return (await pickCatalogPhotos(source, 1))[0] ?? null;
}

export async function pickCatalogPhotos(source: 'camera' | 'library', limit: number): Promise<string[]> {
  if (limit < 1) return [];
  if (source === 'camera') {
    const permission = await requestCameraPermissionsAsync();
    if (!permission.granted) throw new Error('Permite el acceso a la cámara o elige una foto de la galería.');
  }

  const result = source === 'camera' ? await launchCameraAsync({ mediaTypes: ['images'] })
    : await launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: limit > 1, selectionLimit: limit });
  if (result.canceled) return [];
  const photos: string[] = [];
  for (const photo of result.assets.slice(0, limit)) photos.push(await compressPhoto(photo));
  return photos;
}

async function compressPhoto(photo: ImagePickerAsset): Promise<string> {
  const context = ImageManipulator.manipulate(photo.uri);
  const longestSide = 1200;
  if (Math.max(photo.width, photo.height) > longestSide) {
    context.resize(photo.width >= photo.height ? { width: longestSide } : { height: longestSide });
  }
  try {
    const image = await context.renderAsync();
    try {
      for (const compress of [0.78, 0.55, 0.35]) {
        const { base64 } = await image.saveAsync({ compress, format: SaveFormat.JPEG, base64: true });
        if (!base64) break;
        const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
        if (base64.length * 3 / 4 - padding <= CATALOG_LIMITS.photoBytes) return base64;
      }
      throw new Error('La foto es demasiado grande. Elige una imagen más pequeña.');
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}
