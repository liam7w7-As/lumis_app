import type {
  Quote,
  QuoteDetail,
  Sale,
  SaleDetail,
  QuoteItemInput,
  Product,
  DocumentClientDetails,
  SaleMetodoPago,
} from "../../../mobile/src/lib/api";
export type {
  Quote,
  QuoteDetail,
  Sale,
  SaleDetail,
  QuoteItemInput,
  Product,
  DocumentClientDetails,
  Client,
  Agent,
  Branch,
  SaleMetodoPago,
} from "../../../mobile/src/lib/api";
export type Kind = "quote" | "sale";
export type Detail = QuoteDetail | SaleDetail;
export type Line = QuoteItemInput & {
  key: string;
  id?: number;
  subtotal: number;
};
export const basePath = (kind: Kind) =>
  kind === "quote" ? "/api/quotes" : "/api/sales";
export const screenPath = (kind: Kind) =>
  kind === "quote" ? "/quotes" : "/pos";
export const roundMoney = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;
export const money = (value: number, currency = "Bs.") =>
  `${currency} ${value.toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const dateInput = (value: string) => {
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const dateLabel = (value: string) =>
  new Date(value).toLocaleDateString("es-BO");
export function documentDate(day: string, previous = new Date().toISOString()) {
  const date = new Date(previous),
    [y, m, d] = day.split("-").map(Number);
  date.setFullYear(y, m - 1, d);
  if (!Number.isFinite(date.getTime()) || dateInput(date.toISOString()) !== day)
    throw Error("Selecciona una fecha válida.");
  return date.toISOString();
}
export const itemFromProduct = (product: Product): Line => ({
  key: crypto.randomUUID(),
  productId: product.id,
  description: product.name,
  quantity: 1,
  unit: product.unit,
  unitPrice: product.price,
  codigoInterno: product.codigoInterno,
  marca: product.marca,
  procedencia: product.procedencia,
  subtotal: product.price,
});
export function itemPayload(line: Line): QuoteItemInput {
  const {
    description,
    quantity,
    unit,
    unitPrice,
    productId,
    codigoInterno,
    marca,
    procedencia,
    fromScan,
    createProduct,
  } = line;
  if (
    ![quantity, unitPrice].every(Number.isFinite) ||
    quantity < 0 ||
    unitPrice < 0 ||
    (!fromScan && (!description.trim() || !unit.trim() || quantity <= 0))
  )
    throw Error(
      "Completa el nombre, la cantidad y la unidad del artículo. El precio puede ser 0.",
    );
  return {
    description: description.trim(),
    quantity,
    unit: unit.trim(),
    unitPrice,
    productId: productId ?? null,
    codigoInterno: codigoInterno || null,
    marca: marca?.trim() || null,
    procedencia: procedencia?.trim() || null,
    ...(fromScan ? { fromScan: true } : {}),
    ...(createProduct ? { createProduct: true } : {}),
  };
}
export function detailsPayload(
  value: DocumentClientDetails,
): DocumentClientDetails {
  if (!value.name.trim()) throw Error("Escribe el nombre del cliente.");
  return {
    name: value.name.trim(),
    phone: value.phone?.trim() || null,
    email: value.email?.trim() || null,
    address: value.address?.trim() || null,
    nit: value.nit?.trim() || null,
  };
}
export const emptyClient = (): DocumentClientDetails => ({
  name: "",
  phone: null,
  email: null,
  address: null,
  nit: null,
});
export const quoteStatuses: Record<Quote["status"], string> = {
  borrador: "Borrador",
  aprobada: "Aprobada",
  rechazada: "Rechazada",
  convertida: "Convertida",
};
export const paymentLabels: Record<SaleMetodoPago, string> = {
  efectivo: "Efectivo",
  qr: "QR",
  transferencia: "Transferencia",
  por_pagar: "Por pagar",
};
export function documentMatches(document: Quote | Sale, query: string) {
  const key = (value: string) =>
    value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
  return key(
    [
      document.clientName,
      document.sellerName,
      document.number ?? document.id,
    ].join(" "),
  ).includes(key(query.trim()));
}
export function versionOf(headers: Headers) {
  return (
    headers.get("x-lumis-document-version") ||
    headers.get("x-lumis-offline-version") ||
    undefined
  );
}
/** Reuse a write key after an uncertain network result; an acknowledged write starts a new operation. */
export function createMutationKeys() {
  const keys = new Map<string, string>();
  return {
    get(path: string, body: unknown) {
      const fingerprint = JSON.stringify([path, body]);
      let id = keys.get(fingerprint);
      if (!id) {
        id = crypto.randomUUID();
        keys.set(fingerprint, id);
      }
      return id;
    },
    done(path: string, body: unknown) {
      keys.delete(JSON.stringify([path, body]));
    },
  };
}
