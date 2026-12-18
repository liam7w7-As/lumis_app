import type {
  ProductSheetProposal,
  ProductSheetResponse,
} from "../../../api/src/contracts/assistantProductSheet";
import { productSheetPath } from "../../../mobile/src/lib/assistantProductSheet";
import { productSheetFileName } from "../../../mobile/src/lib/productSheetDocument";
import type { Business } from "./models";
import { money } from "./commerce";
import { base64Blob, catalogJpeg } from "./catalogMedia";
import type { AssistantRequest } from "./assistant";
import type { CatalogPdfRow } from "./catalogPdf";

export async function assistantSheet(
  request: AssistantRequest,
  sheet: ProductSheetProposal,
  business: Business,
  signal: AbortSignal,
  attached?: string,
) {
  const { product } = sheet;
  const verify = async () => {
    const { data } = await request<ProductSheetResponse>(
      productSheetPath(product.source, product.id),
      { signal },
    );
    if (data.version !== sheet.version)
      throw Error(
        "El producto cambió desde la revisión. Pide preparar la ficha con los datos actuales.",
      );
  };
  await verify();
  const photos: string[] = [];
  if (sheet.photo === "attached") {
    if (!attached)
      throw Error("Vuelve a adjuntar la foto que quieres incluir.");
    photos.push(attached);
  } else if (sheet.photo === "stored") {
    for (let index = 0; index < Math.min(6, product.photoCount); index++) {
      const path =
        product.source === "products"
          ? "/api/product-media/articles/" + product.id
          : "/api/modules/recepcion/catalog/products/" +
            product.id +
            "/photo?index=" +
            index;
      const { data } = await request<{ base64: string; version: string }>(
        path,
        { signal },
      );
      if (data.version !== product.photoVersion)
        throw Error(
          "Las fotos cambiaron. Pide preparar la ficha con las fotos actuales.",
        );
      photos.push(await catalogJpeg(base64Blob(data.base64), 450_000));
    }
  }
  const info: CatalogPdfRow = {
    title: product.name,
    details: [
      product.subtitle,
      product.description,
      product.unit && "Unidad: " + product.unit,
      ...product.attributes.map(({ label, value }) => label + ": " + value),
      ...product.finishes.map(
        ({ name, color }) =>
          "Acabado: " + [name, color].filter(Boolean).join(" · "),
      ),
      product.tones.length ? "Tonos: " + product.tones.join(", ") : "",
      sheet.note,
    ].filter(Boolean),
    price:
      sheet.includePrice && sheet.price != null
        ? money(sheet.price, business.moneda)
        : undefined,
    photo: photos[0],
  };
  const { catalogPdf } = await import("./catalogPdf");
  const output = await catalogPdf(
    "Ficha técnica",
    [
      info,
      ...photos.slice(1).map((photo, index) => ({
        title: "Foto " + (index + 2),
        details: [],
        photo,
      })),
    ],
    business,
    productSheetFileName(product.name),
  );
  await verify();
  return output;
}
