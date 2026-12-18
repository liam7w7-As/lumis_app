import {
  ASSISTANT_IMPORT_ROWS,
  type AssistantImportReview,
} from "../../../api/src/contracts/assistantImport";
import { importRowId } from "../../../api/src/contracts/assistantImportIdentity";
import type {
  SupplierCatalogScanResult,
  SupplierCatalogScannedItem,
} from "../../../api/src/contracts/supplierCatalogScan";
import { assistantPath, type AssistantRequest } from "./assistant";
import { base64Blob, catalogJpeg } from "./catalogMedia";
import { preparePdf } from "./media";

export const importPath = (id: string) => assistantPath + "/imports/" + id;
export function attachmentKind(files: File[]) {
  const file = files[0];
  if (!file) return null;
  if (
    files.every(
      (item) =>
        /^image\/(jpeg|png|webp)$/.test(item.type) ||
        /\.(jpe?g|png|webp)$/i.test(item.name),
    )
  )
    return "photo";
  if (files.length === 1 && /\.pdf$/i.test(file.name)) return "pdf";
  if (files.length === 1 && /\.(xlsx|csv)$/i.test(file.name)) return "excel";
  throw Error(
    "Adjunta un PDF, Excel, CSV o hasta seis fotos JPEG, PNG o WebP.",
  );
}
export function importSourceName(files: File[]) {
  return (
    files.length === 1
      ? files[0].name
      : files.length + " fotos · " + files[0].name
  ).slice(0, 255);
}
type Imported = Pick<
  SupplierCatalogScannedItem,
  "name" | "sku" | "description" | "unit" | "brand" | "origin" | "salePrice"
> & { cost: number | null; quantity: number | null; photoBase64?: string };

async function cropPhoto(
  blob: Blob,
  box: NonNullable<SupplierCatalogScannedItem["imageBox"]>,
) {
  const image = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    const width = Math.max(
      1,
      Math.min(image.width * (1 - box.left), image.width * box.width),
    );
    const height = Math.max(
      1,
      Math.min(image.height * (1 - box.top), image.height * box.height),
    );
    const factor = Math.min(1, 360 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * factor));
    canvas.height = Math.max(1, Math.round(height * factor));
    const context = canvas.getContext("2d");
    if (!context) throw Error("El navegador no pudo preparar la imagen.");
    context.drawImage(
      image,
      box.left * image.width,
      box.top * image.height,
      width,
      height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    const value = canvas.toDataURL("image/jpeg", 0.78).split(",")[1];
    if (!value || value.length > 200000)
      throw Error("La imagen supera el tamaño permitido.");
    return value;
  } finally {
    image.close();
  }
}

export async function readAssistantImport(
  request: AssistantRequest,
  review: AssistantImportReview,
  files: File[],
  signal: AbortSignal,
  onProgress: (message: string) => void,
) {
  const kind = attachmentKind(files);
  if (!kind || importSourceName(files) !== review.sourceName)
    throw Error("Selecciona el archivo original para continuar la lectura.");
  const path = importPath(review.id),
    messages = new Set<string>();
  let total = review.total;
  const append = async (
    rows: Imported[],
    page: number,
    meta?: SupplierCatalogScanResult["scan"],
  ) => {
    for (let offset = 0; offset < rows.length; offset += 20) {
      signal.throwIfAborted();
      const data = rows.slice(offset, offset + 20).map((row, index) => ({
        ...row,
        id: importRowId(review.id, page, offset + index + 1),
        position: 1,
      }));
      const result = await request<{ total: number }>(path + "/rows", {
        method: "POST",
        signal,
        timeoutMs: 30000,
        body: {
          rows: data,
          supplierName: meta?.supplierName || undefined,
          currency: meta?.currency || undefined,
          receivedOn: meta?.documentDate || undefined,
        },
      });
      total = result.data.total;
    }
  };
  const progress = (nextPage: number, complete = false) =>
    request(path + "/progress", {
      method: "POST",
      signal,
      body: { nextPage, complete, partial: false },
    });
  const scan = async (image: Blob, page: number, count: number) => {
    onProgress(
      "Leyendo página " + page + " de " + count + " · " + total + " productos",
    );
    const base64 = await catalogJpeg(image, 2_000_000, 1900);
    const result = await request<SupplierCatalogScanResult>(
      assistantPath + "/import-scan",
      {
        method: "POST",
        signal,
        timeoutMs: 95000,
        body: {
          scanId: importRowId(review.id, page, 65535),
          base64,
          catalogId: null,
        },
      },
    );
    const { scan } = result.data;
    const rows: Imported[] = [];
    scan.warnings.forEach((warning) => messages.add(warning));
    for (const item of scan.items) {
      signal.throwIfAborted();
      const { imageBox, supplierPrice, quantity, ...values } = item;
      let photoBase64: string | undefined;
      if (imageBox) {
        try {
          photoBase64 = await cropPhoto(base64Blob(base64), imageBox);
        } catch {
          messages.add(
            "Algunas fotos no pudieron extraerse. Se conservaron los datos de los productos.",
          );
        }
      }
      rows.push({
        ...values,
        cost: supplierPrice,
        quantity: quantity ?? null,
        ...(photoBase64 ? { photoBase64 } : {}),
      });
    }
    await append(rows, page, scan);
  };
  let count: number;
  if (kind === "excel") {
    if (!files[0].size || files[0].size > 5_000_000)
      throw Error("El archivo Excel o CSV debe pesar hasta 5 MB.");
    const { parseAssistantSpreadsheet } = await import(
      "../../../mobile/src/lib/assistantImportFile"
    );
    const parsed = parseAssistantSpreadsheet(
      new Uint8Array(await files[0].arrayBuffer()),
      files[0].name,
    );
    parsed.warnings.forEach((warning) => messages.add(warning));
    count = Math.ceil(parsed.rows.length / 20);
    for (let page = review.nextPage; page <= count; page++) {
      signal.throwIfAborted();
      onProgress(
        "Preparando bloque " +
          page +
          " de " +
          count +
          " · " +
          total +
          " productos",
      );
      const batch: Imported[] = [];
      for (const {
        image,
        sheetName: _sheet,
        rowNumber: _row,
        ...row
      } of parsed.rows.slice((page - 1) * 20, page * 20)) {
        let photoBase64: string | undefined;
        if (image) {
          try {
            photoBase64 = await catalogJpeg(
              new Blob([image.bytes.slice().buffer]),
              145_000,
              420,
            );
          } catch {
            messages.add(
              "Algunas fotos de Excel no pudieron leerse. Se conservaron los datos de los productos.",
            );
          }
        }
        batch.push({ ...row, ...(photoBase64 ? { photoBase64 } : {}) });
      }
      await append(batch, page);
      await progress(page + 1);
    }
  } else {
    const reader = kind === "pdf" ? await preparePdf(files[0], signal) : null;
    try {
      count = reader?.pages ?? files.length;
      if (count > 20000)
        throw Error(
          "El archivo admite hasta 20.000 páginas. Divídelo para continuar.",
        );
      for (let page = review.nextPage; page <= count; page++) {
        signal.throwIfAborted();
        if (page - review.nextPage >= 500)
          throw Error(
            "Se leyeron 500 páginas en esta tanda. Puedes continuar o revisar lo leído.",
          );
        if (total >= ASSISTANT_IMPORT_ROWS && page > review.nextPage)
          throw Error(
            "Esta importación llegó al límite de 2000 artículos. Puedes revisar lo leído.",
          );
        await scan(
          reader ? base64Blob(await reader.render(page)) : files[page - 1],
          page,
          count,
        );
        await progress(page + 1);
      }
    } finally {
      reader?.close();
    }
  }
  await progress(count + 1, true);
  return [...messages].slice(0, 3);
}
