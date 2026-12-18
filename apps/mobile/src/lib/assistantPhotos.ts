import { Directory, File, Paths } from 'expo-file-system';
import { createSupplierCatalogId } from '../supplierCatalog/ids';

export type AssistantLocalPhoto = { id: string; uri: string };
export type AssistantPhotoGroup = { scanId: string; base64: string; photos?: { id: string; uri: string; base64: string }[] };
export type AssistantStoredPhotos = { scanId: string; photos: AssistantLocalPhoto[]; used?: boolean };
export const assistantPhotoList = (group: AssistantPhotoGroup) => group.photos ?? [{ id:group.scanId,uri:'data:image/jpeg;base64,'+group.base64,base64:group.base64 }];
export async function storeAssistantPhotos(values: string[]): Promise<AssistantPhotoGroup> {
  const folder = new Directory(Paths.document, 'assistant-photos');
  folder.create({ intermediates:true,idempotent:true });
  const photos = values.map(base64 => {
    const id = createSupplierCatalogId(), file = new File(folder, id+'.jpg');
    file.write(base64, { encoding:'base64' });
    return { id,uri:file.uri,base64 };
  });
  return { scanId:createSupplierCatalogId(),base64:photos[0].base64,photos };
}
export const storedAssistantPhotos = (group: AssistantPhotoGroup): AssistantStoredPhotos => ({ scanId:group.scanId,
  photos:assistantPhotoList(group).map(({id,uri})=>({id,uri})) });
export async function restoreAssistantPhotos(group: AssistantStoredPhotos): Promise<AssistantPhotoGroup> {
  const photos = await Promise.all(group.photos.map(async photo => {
    const file = new File(photo.uri);
    if (!file.exists) throw Error('Una foto de esta conversación ya no está disponible. Vuelve a adjuntarla para continuar.');
    return { ...photo,base64:await file.base64() };
  }));
  if (!photos.length) throw Error('Vuelve a adjuntar las fotos para continuar.');
  return { scanId:group.scanId,base64:photos[0].base64,photos };
}
