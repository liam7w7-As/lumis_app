import { preparePdf } from "./media";

export async function catalogJpeg(
  file: Blob,
  limit: number,
  dimension = 1500,
): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const context = canvas.getContext("2d");
    if (!context) throw Error("No se pudo preparar la imagen.");
    const scale = Math.min(
      1,
      dimension / Math.max(bitmap.width, bitmap.height),
    );
    for (const shrink of [1, 0.8, 0.6, 0.45]) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale * shrink));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale * shrink));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.88, 0.72, 0.55]) {
        const base64 = canvas.toDataURL("image/jpeg", quality).split(",")[1];
        if (base64 && Math.floor(base64.length * 0.75) <= limit) return base64;
      }
    }
    throw Error("La imagen sigue superando el tamaño permitido.");
  } finally {
    bitmap.close();
  }
}
export const jpegUrl = (base64: string) => "data:image/jpeg;base64," + base64;
export function base64Blob(base64: string) {
  return new Blob(
    [Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))],
    { type: "image/jpeg" },
  );
}
export type CatalogPdfReader = Awaited<ReturnType<typeof preparePdf>>;
