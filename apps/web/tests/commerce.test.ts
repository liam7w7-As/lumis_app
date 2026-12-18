import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  buildCommercialPdf,
  mediaPath,
  type PdfAssets,
} from "../src/lib/commercialPdf";
import {
  itemPayload,
  documentDate,
  dateInput,
  createMutationKeys,
  detailsPayload,
} from "../src/lib/commerce";
import type {
  Business,
  QuoteDetail,
  SaleDetail,
} from "../../mobile/src/lib/api";
const business: Business = {
  id: 1,
  nombre: "Empresa de prueba",
  color_primario: "#5842F4",
  moneda: "Bs.",
  logo_url: null,
  sello_url: null,
  terminos_default: null,
  redes_sociales: "@miempresa",
  website: "www.miempresa.com",
  direccion: "Av. Principal",
  ciudad: "La Paz",
  nit: "123456",
  email: "empresa@example.com",
  telefono: "70000000",
};
const item = {
  id: 1,
  productId: 1,
  description: "Lámpara de prueba",
  quantity: 2,
  unit: "Unidad",
  unitPrice: 50,
  subtotal: 100,
  codigoInterno: "LED-1",
  marca: null,
  procedencia: null,
};
const quote: QuoteDetail = {
  id: 58,
  clientId: 2,
  client: { id: 2, name: "Cliente anterior", phone: null, email: null },
  clientDetails: {
    name: "David",
    phone: "70000001",
    email: null,
    address: null,
    nit: null,
  },
  branchId: null,
  branchName: "Sucursal Central",
  status: "borrador",
  notes: null,
  includeSeal: false,
  showNotes: false,
  includeSignature: false,
  versionNumero: 1,
  fechaVencimiento: null,
  terminos: null,
  total: 100,
  createdAt: "2026-12-18T16:00:00Z",
  sellerName: "Agente de prueba",
  items: [item],
};
const sale: SaleDetail = {
  id: 60,
  clientId: 2,
  clientName: quote.clientDetails!.name,
  client: quote.client,
  clientDetails: quote.clientDetails,
  branchId: null,
  branchName: "Sucursal Central",
  total: 100,
  estadoPago: "por_cobrar",
  metodoPago: "por_pagar",
  estado: "activa",
  anuladoAt: null,
  entregadaAt: "2026-12-18T18:00:00Z",
  createdAt: quote.createdAt,
  sellerName: quote.sellerName,
  agentId: null,
  comprobanteUrl: null,
  notaPago: null,
  transferenciaNumero: null,
  includeSello: false,
  notes: null,
  showNotes: false,
  includeSignature: false,
  totalPagado: 20,
  initialPayment: 20,
  payments: [{ id: 1, monto: 20, nota: null, createdAt: quote.createdAt }],
  items: [item],
};
let assets: Promise<PdfAssets>;
function fonts() {
  return (assets ??= Promise.all(
    ["Poppins-Regular.ttf", "Poppins-Bold.ttf", "Prompt-Regular.ttf"].map(
      (name) => fs.readFile(path.resolve("../mobile/assets/fonts", name)),
    ),
  ).then(([regular, bold, footer]) => ({ regular, bold, footer, icons: {} })));
}
async function read(bytes: Uint8Array) {
  const task = getDocument({
    data: bytes.slice(),
    useSystemFonts: false,
    disableFontFace: true,
  });
  const doc = await task.promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    pages.push(
      content.items.filter(
        (
          item,
        ): item is (typeof content.items)[number] & {
          str: string;
          transform: number[];
        } => "str" in item,
      ),
    );
  }
  await task.destroy();
  return pages;
}
test("editar una línea conserva el artículo asociado sin modificar su catálogo; los escaneos aceptan campos vacíos", () => {
  const line = { ...item, key: "line" };
  const payload = itemPayload({
    ...line,
    description: "Nombre solo del documento",
    unitPrice: 70,
  });
  assert.equal(payload.productId, 1);
  assert.equal(payload.description, "Nombre solo del documento");
  assert.equal(payload.createProduct, undefined);
  assert.equal(item.description, "Lámpara de prueba");
  assert.throws(() => itemPayload({ ...line, quantity: 0 }));
  assert.equal(
    itemPayload({
      ...line,
      fromScan: true,
      description: "",
      quantity: 0,
      unit: "",
      unitPrice: 0,
    }).unitPrice,
    0,
  );
  assert.throws(() => itemPayload({ ...line, unitPrice: NaN }));
  assert.throws(() =>
    detailsPayload({
      name: " ",
      phone: null,
      email: null,
      address: null,
      nit: null,
    }),
  );
});
test("las fechas conservan la hora y los reintentos inciertos conservan la clave de operación", () => {
  const saved = documentDate("2026-12-20", quote.createdAt);
  assert.equal(dateInput(saved), "2026-12-20");
  assert.equal(
    new Date(saved).getHours(),
    new Date(quote.createdAt).getHours(),
  );
  assert.equal(saved, documentDate("2026-12-20", quote.createdAt));
  assert.throws(() => documentDate("2026-02-31"));
  const keys = createMutationKeys();
  const first = keys.get("/api/sales", { items: [1] });
  assert.equal(first, keys.get("/api/sales", { items: [1] }));
  assert.notEqual(first, keys.get("/api/sales", { items: [2] }));
  keys.done("/api/sales", { items: [1] });
  assert.notEqual(first, keys.get("/api/sales", { items: [1] }));
});
test("solo se incorporan imágenes del origen de Lumis y se conserva el nombre del PDF de la app", async () => {
  assert.equal(mediaPath("https://otro.example/uploads/logo.png"), null);
  assert.equal(mediaPath("javascript:alert(1)"), null);
  assert.equal(
    mediaPath("https://lumis.novaledbolivia.com/uploads/1/logo.png"),
    "/uploads/1/logo.png",
  );
  const output = await buildCommercialPdf(
    { kind: "quote", document: quote, business },
    await fonts(),
  );
  assert.equal(output.name, "Cotizacion-David-58.pdf");
  assert.equal(Buffer.from(output.bytes.subarray(0, 5)).toString(), "%PDF-");
  const pages = await read(output.bytes),
    all = pages
      .flat()
      .map((t) => t.str)
      .join(" ");
  assert.match(all, /David/);
  assert.doesNotMatch(all, /Cliente anterior/);
  assert.doesNotMatch(all, /Procedencia/);
  assert.doesNotMatch(all, /Marca/);
  const subtotal = pages[0].find((t) => t.str === "Sub total:");
  assert.ok(subtotal);
  assert.ok(
    Math.abs(
      subtotal.transform[4] -
        (612 - (12.5 * 72) / 25.4 - (612 - ((14 + 12.5) * 72) / 25.4) * 0.424),
    ) < 0.1,
  );
});
test("la entrega lleva unidad, precio, subtotal y firmas; no incluye estados de pago ni saldo", async () => {
  const output = await buildCommercialPdf(
    {
      kind: "delivery",
      document: sale,
      business,
      showPaymentSummary: true,
      deliverySignature: { mode: "otro", name: "María Entrega" },
    },
    await fonts(),
  );
  assert.equal(output.name, "NE-DAVID-60.pdf");
  const all = (await read(output.bytes))
    .flat()
    .map((t) => t.str)
    .join(" ");
  assert.match(all, /Precio unitario/);
  assert.match(all, /Subtotal/);
  assert.match(all, /Unidad/);
  assert.match(all, /Entregué conforme/);
  assert.match(all, /Recibí conforme/);
  assert.match(all, /María Entrega/);
  assert.doesNotMatch(all, /Estado de pago|POR COBRAR|Saldo pendiente/);
});
test("los abonos son opcionales y una venta pagada completamente no muestra resumen de pago", async () => {
  const defaultPdf = await buildCommercialPdf(
    { kind: "sale", document: sale, business },
    await fonts(),
  );
  assert.doesNotMatch(
    (await read(defaultPdf.bytes))
      .flat()
      .map((t) => t.str)
      .join(" "),
    /Estado de pago/,
  );
  const credit = await buildCommercialPdf(
    { kind: "sale", document: sale, business, showPaymentSummary: true },
    await fonts(),
  );
  const text = (await read(credit.bytes))
    .flat()
    .map((t) => t.str)
    .join(" ");
  assert.match(text, /ABONO PARCIAL/);
  assert.match(text, /Saldo pendiente/);
  const paid = await buildCommercialPdf(
    {
      kind: "sale",
      document: {
        ...sale,
        metodoPago: "efectivo",
        estadoPago: "pagado",
        initialPayment: 100,
        totalPagado: 100,
        payments: [],
      },
      business,
      showPaymentSummary: true,
    },
    await fonts(),
  );
  assert.doesNotMatch(
    (await read(paid.bytes))
      .flat()
      .map((t) => t.str)
      .join(" "),
    /Estado de pago/,
  );
});
test("página múltiple conserva todos los artículos y notas largas, con la cabecera de columnas repetida", async () => {
  const items = Array.from({ length: 100 }, (_, i) => ({
    ...item,
    id: i + 1,
    description:
      `ARTICULO-${String(i + 1).padStart(3, "0")} ` +
      "Descripción larga ".repeat(4),
    marca: "Marca Prueba",
    procedencia: "Bolivia",
  }));
  const notes = Array.from(
    { length: 30 },
    (_, i) => "Nota adicional " + (i + 1),
  ).join("\n");
  const output = await buildCommercialPdf(
    {
      kind: "quote",
      document: { ...quote, items, total: 10000, showNotes: true, notes },
      business,
    },
    await fonts(),
  );
  const pages = await read(output.bytes),
    text = pages
      .flat()
      .map((t) => t.str)
      .join(" ");
  assert.ok(pages.length >= 3);
  for (let i = 1; i <= 100; i++)
    assert.ok(text.includes(`ARTICULO-${String(i).padStart(3, "0")}`));
  assert.match(text, /Nota adicional 30/);
  assert.ok(
    pages.filter((page) => page.some((t) => t.str === "Procedencia")).length >=
      2,
  );
});
