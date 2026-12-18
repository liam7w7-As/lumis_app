import { PDFDocument, rgb, type PDFFont, type PDFImage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { getDocumentClient } from "../../../mobile/src/lib/documentClient";
import { documentColumns } from "../../../mobile/src/lib/documentColumns";
import { documentFileName } from "../../../mobile/src/lib/documentFileName";
import { PDF_FOOTER_NETWORKS } from "../../../mobile/src/lib/documentFooter";
import { canShowSalePaymentSummary } from "../../../mobile/src/lib/salePaymentSummary";
import { monto } from "../../../mobile/src/lib/numeroALetras";
import {
  forBackground,
  contrastText,
} from "../../../mobile/src/lib/brandColors";
import type {
  Business,
  QuoteDetail,
  SaleDetail,
} from "../../../mobile/src/lib/api";
import { mediaPath } from "./mediaPath";
export { mediaPath } from "./mediaPath";

export type PdfKind = "quote" | "sale" | "delivery";
export type PdfInput = {
  kind: PdfKind;
  document: QuoteDetail | SaleDetail;
  business: Business;
  showPaymentSummary?: boolean;
  deliverySignature?: { mode: "asesor" | "otro" | "sin_nombre"; name: string };
};
export type PdfAssets = {
  regular: Uint8Array;
  bold: Uint8Array;
  footer: Uint8Array;
  semibold?: Uint8Array;
  logo?: Uint8Array;
  seal?: Uint8Array;
  icons: Record<string, Uint8Array>;
};
const MM = 72 / 25.4,
  LEFT = 14 * MM,
  RIGHT = 612 - 12.5 * MM,
  WIDTH = RIGHT - LEFT,
  META = RIGHT - WIDTH * 0.424;
const clean = (s: unknown) =>
  String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
const money = (n: number) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const gray = rgb(0.53, 0.53, 0.53),
  black = rgb(0.06, 0.06, 0.06),
  white = rgb(1, 1, 1);
function pdfColor(hex: string) {
  const c = hex.replace("#", "");
  return rgb(
    parseInt(c.slice(0, 2), 16) / 255,
    parseInt(c.slice(2, 4), 16) / 255,
    parseInt(c.slice(4, 6), 16) / 255,
  );
}
export async function loadPdfAssets(
  input: PdfInput,
  signal: AbortSignal,
): Promise<PdfAssets> {
  const read = async (path: string) => {
    const res = await fetch(path, {
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
    if (!res.ok)
      throw Error("No se pudo cargar un recurso del PDF. Vuelve a intentarlo.");
    return new Uint8Array(await res.arrayBuffer());
  };
  const [regular, bold, footer, semibold, ...icons] = await Promise.all(
    [
      "Poppins-Regular.ttf",
      "Poppins-Bold.ttf",
      "Prompt-Regular.ttf",
      "Poppins-SemiBold.ttf",
      "facebook.png",
      "instagram.png",
      "tiktok.png",
      "linkedin.png",
      "web.png",
      "map.png",
    ].map((name) => read("/brand/" + name)),
  );
  const { document: doc, business } = input;
  const seal =
    input.kind === "quote"
      ? (doc as QuoteDetail).includeSeal
      : (doc as SaleDetail).includeSello;
  const image = async (url: string | null) => {
    if (!url) return undefined;
    const path = mediaPath(url);
    if (!path)
      throw Error(
        "La imagen de tu empresa no tiene una dirección válida. Revisa Configuración.",
      );
    const bytes = await read(path);
    if (bytes[0] === 137 || bytes[0] === 255) return bytes;
    const bitmap = await createImageBitmap(new Blob([bytes.slice().buffer]));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      throw Error("No se pudo preparar la imagen de tu empresa.");
    }
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) =>
          blob
            ? resolve(blob)
            : reject(Error("No se pudo preparar la imagen.")),
        "image/png",
      ),
    );
    return new Uint8Array(await blob.arrayBuffer());
  };
  const [logo, sealImage] = await Promise.all([
    image(business.logo_url),
    seal ? image(business.sello_url) : undefined,
  ]);
  return {
    regular,
    bold,
    footer,
    semibold,
    logo,
    seal: sealImage,
    icons: Object.fromEntries(
      ["facebook", "instagram", "tiktok", "linkedin", "web", "map"].map(
        (key, index) => [key, icons[index]],
      ),
    ),
  };
}
/** Browser adapter of the mobile Letter template. Rules, client snapshots, columns, names and amounts remain shared. */
export async function buildCommercialPdf(input: PdfInput, assets: PdfAssets) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [regular, bold, footer] = await Promise.all([
    pdf.embedFont(assets.regular, { subset: true }),
    pdf.embedFont(assets.bold, { subset: true }),
    pdf.embedFont(assets.footer, { subset: true }),
  ]);
  const semibold = assets.semibold
    ? await pdf.embedFont(assets.semibold, { subset: true })
    : bold;
  const image = async (bytes?: Uint8Array) => {
    if (!bytes) return null;
    try {
      return bytes[0] === 137
        ? await pdf.embedPng(bytes)
        : await pdf.embedJpg(bytes);
    } catch {
      throw Error(
        "No se pudo leer el logo o sello. Vuelve a subir una imagen PNG o JPG desde Configuración.",
      );
    }
  };
  const [logo, seal] = await Promise.all([
    image(assets.logo),
    image(assets.seal),
  ]);
  const icons = Object.fromEntries(
    await Promise.all(
      Object.entries(assets.icons).map(async ([key, bytes]) => [
        key,
        await image(bytes),
      ]),
    ),
  );
  const { kind, document: doc, business } = input,
    quote = kind === "quote" ? (doc as QuoteDetail) : null,
    sale = kind !== "quote" ? (doc as SaleDetail) : null,
    delivery = kind === "delivery";
  const title =
    kind === "quote"
      ? "COTIZACIÓN"
      : delivery
        ? "NOTA DE ENTREGA"
        : "NOTA DE VENTA";
  const currency = business.moneda || "Bs.",
    color = pdfColor(forBackground(business.color_primario || "#5842F4")),
    onColor = pdfColor(
      contrastText(forBackground(business.color_primario || "#5842F4")),
    );
  const client = getDocumentClient(doc),
    columns = documentColumns(business, doc.items);
  const address = [business.direccion, business.ciudad]
    .filter(Boolean)
    .join(", ");
  pdf.setTitle(documentFileName(kind, doc));
  pdf.setAuthor(business.nombre);
  pdf.setCreator("Lumis");
  pdf.setLanguage("es-BO");
  let page = pdf.addPage([612, 792]),
    y = 752;
  const text = (
    value: unknown,
    x: number,
    baseline: number,
    size = 7.4,
    font: PDFFont = regular,
    tone = black,
  ) => page.drawText(clean(value), { x, y: baseline, size, font, color: tone });
  const right = (
    value: string,
    x: number,
    baseline: number,
    size = 7.4,
    font: PDFFont = regular,
    tone = black,
  ) =>
    text(
      value,
      x - font.widthOfTextAtSize(clean(value), size),
      baseline,
      size,
      font,
      tone,
    );
  function wrap(
    value: string,
    width: number,
    size = 7.4,
    font = regular,
  ): string[] {
    const result: string[] = [];
    for (const paragraph of clean(value).split("\n")) {
      let line = "";
      for (const word of paragraph.split(/\s+/)) {
        if (
          font.widthOfTextAtSize((line ? line + " " : "") + word, size) <= width
        ) {
          line += (line ? " " : "") + word;
          continue;
        }
        if (line) {
          result.push(line);
          line = "";
        }
        let part = "";
        for (const char of word) {
          if (part && font.widthOfTextAtSize(part + char, size) > width) {
            result.push(part);
            part = "";
          }
          part += char;
        }
        line = part;
      }
      result.push(line);
    }
    return result;
  }
  const line = (
    x: number,
    end: number,
    at: number,
    tone = rgb(0.78, 0.78, 0.78),
  ) =>
    page.drawLine({
      start: { x, y: at },
      end: { x: end, y: at },
      thickness: 0.45,
      color: tone,
    });
  function fitImage(
    img: PDFImage,
    x: number,
    bottom: number,
    maxW: number,
    maxH: number,
  ) {
    const scale = Math.min(maxW / img.width, maxH / img.height);
    page.drawImage(img, {
      x,
      y: bottom,
      width: img.width * scale,
      height: img.height * scale,
    });
  }
  function footerPage() {
    const blocks: { content: string; keys: string[]; weight: number }[] = [];
    const networks = PDF_FOOTER_NETWORKS.filter(
      (n) => business[n.key] !== false,
    );
    if (networks.length && business.redes_sociales?.trim())
      blocks.push({
        content: business.redes_sociales,
        keys: networks.map((n) => n.image),
        weight: 30,
      });
    if (business.mostrar_website !== false && business.website?.trim())
      blocks.push({ content: business.website, keys: ["web"], weight: 30 });
    if (business.mostrar_direccion !== false && address)
      blocks.push({ content: address, keys: ["map"], weight: 40 });
    if (blocks.length) {
      line(LEFT, RIGHT, 58);
      let x = LEFT;
      const total = blocks.reduce((s, b) => s + b.weight, 0);
      for (const block of blocks) {
        const width = (WIDTH * block.weight) / total,
          iw = block.keys.length * 3.6 * MM;
        let size = 9.5,
          lines = wrap(
            block.content,
            Math.max(25, width - iw - 8),
            size,
            footer,
          );
        while (lines.length > 6 && size > 4) {
          size -= 0.25;
          lines = wrap(
            block.content,
            Math.max(25, width - iw - 8),
            size,
            footer,
          );
        }
        const top = lines.length > 1 ? 45 : 40,
          leading = Math.min(12, 37 / Math.max(1, lines.length - 1));
        const groupX = block.keys[0] === 'web' || block.keys[0] === 'map'
          ? x + Math.max(0, width - iw - Math.max(...lines.map(value => footer.widthOfTextAtSize(value, size))))
          : x;
        block.keys.forEach((key, i) => {
          const img = icons[key];
          if (img)
            fitImage(
              img,
              groupX + i * 3.6 * MM,
              top - ((lines.length - 1) * leading) / 2 - 1.7,
              2.8 * MM,
              2.8 * MM,
            );
        });
        lines.forEach((value, i) =>
          text(value, groupX + iw, top - i * leading, size, footer, rgb(.608,.608,.608)),
        );
        x += width;
      }
    }
    page.drawRectangle({ x: 0, y: 0, width: 612, height: 2, color });
  }
  function nextPage() {
    footerPage();
    page = pdf.addPage([612, 792]);
    y = 752;
  }
  function room(height: number) {
    if (y - height < 82) nextPage();
  }
  if (logo) fitImage(logo, LEFT, y - 48, 52 * MM, 52);
  else
    wrap(business.nombre, WIDTH * 0.52, 24, bold)
      .slice(0, 3)
      .forEach((v, i) => text(v, LEFT, y - 19 - i * 27, 24, bold));
  const titleSize = kind === "quote" ? 26 : delivery ? 20 : 22,
    natural = bold.widthOfTextAtSize(title, titleSize),
    tracking = (RIGHT - META - natural) / (title.length - 1);
  let tx = META;
  for (const char of title) {
    text(char, tx, y - 20, titleSize, bold);
    tx += bold.widthOfTextAtSize(char, titleSize) + tracking;
  }
  const date = delivery
    ? sale?.deliveryDate ||
      (sale?.deliveryDate === undefined ? sale?.entregadaAt : null) ||
      doc.createdAt
    : doc.createdAt;
  const when = /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? date.split("-").reverse().join("/")
    : new Date(date).toLocaleDateString("en-GB");
  const time = delivery
    ? ""
    : " " +
      new Date(doc.createdAt).toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
      });
  const meta = [
    [
      quote ? "Cotización No:" : delivery ? "Nota:" : "Nota No:",
      String(doc.number ?? doc.id) +
        (quote ? "  Versión " + quote.versionNumero : ""),
    ],
    ["Fecha:", when + time],
    ["Sucursal:", doc.branchName || "-"],
    ...(!delivery
      ? [
          ...(quote || business.nit ? [["NIT:", business.nit || "-"]] : []),
          ...(quote || business.email
            ? [["Correo:", business.email || "-"]]
            : []),
          ...(!quote && business.telefono ? [["Cel:", business.telefono]] : []),
        ]
      : []),
  ];
  let my = y - 48;
  for (const [label, value] of meta) {
    text(label, META, my, 7.4, regular, gray);
    const rows = wrap(value, RIGHT - META - 68);
    rows.forEach((v, i) => text(v, META + 68, my - i * 10));
    my -= Math.max(10, rows.length * 10);
  }
  y = Math.min(y - 90, my - 14);
  text(
    quote ? "COTIZACIÓN PARA:" : delivery ? "PARA:" : "VENTA PARA:",
    LEFT,
    y,
    7.4,
    bold,
    gray,
  );
  text("Asesor:", META, y, 7.4, regular, gray);
  wrap(doc.sellerName, RIGHT - META - 38).forEach((v, i) =>
    text(v, META + 38, y - i * 10),
  );
  y -= 14;
  for (const row of wrap(
    client.name || "Sin Cliente",
    WIDTH * 0.52,
    11,
    bold,
  )) {
    text(row, LEFT, y, 11, bold);
    y -= 13;
  }
  for (const row of [
    client.nit && "NIT / CI: " + client.nit,
    client.phone && "Tel: " + client.phone,
    client.email,
    client.address,
  ].filter(Boolean) as string[]) {
    for (const value of wrap(row, WIDTH * 0.52, 7.2)) {
      text(value, LEFT, y, 7.2, regular, gray);
      y -= 10;
    }
  }
  y -= 12;
  const cols: {
    label: string;
    width: number;
    key: string;
    center?: boolean;
  }[] = [
    { label: "N°", width: 4, key: "number", center: true },
    ...(!delivery
      ? [{ label: "Código", width: quote ? 11.5 : 12, key: "codigoInterno" }]
      : []),
    {
      label: "Artículo",
      width: delivery
        ? 44
        : quote
          ? 30 + (!columns.showBrand ? 8.5 : 0) + (!columns.showOrigin ? 10 : 0)
          : 39,
      key: "description",
    },
    ...(quote && columns.showBrand
      ? [{ label: "Marca", width: 8.5, key: "marca", center: true }]
      : []),
    ...(quote && columns.showOrigin
      ? [{ label: "Procedencia", width: 10, key: "procedencia", center: true }]
      : []),
    {
      label: "Cant.",
      width: delivery ? 10 : quote ? 5.5 : 7,
      key: "quantity",
      center: true,
    },
    { label: "Unidad", width: quote ? 7.5 : 10, key: "unit", center: true },
    {
      label: "Precio unitario",
      width: delivery ? 16 : quote ? 11.5 : 14,
      key: "unitPrice",
      center: true,
    },
    {
      label: "Subtotal",
      width: delivery ? 16 : quote ? 11.5 : 14,
      key: "subtotal",
      center: true,
    },
  ];
  const ratio = WIDTH / cols.reduce((sum, c) => sum + c.width, 0);
  cols.forEach((c) => (c.width *= ratio));
  function tableHeader() {
    page.drawRectangle({ x: LEFT, y: y - 21, width: WIDTH, height: 21, color });
    let x = LEFT;
    cols.forEach((c) => {
      const size = 6.6;
      text(
        c.label,
        x + (c.width - bold.widthOfTextAtSize(c.label, size)) / 2,
        y - 13,
        size,
        bold,
        onColor,
      );
      x += c.width;
    });
    y -= 21;
  }
  tableHeader();
  doc.items.forEach((item, index) => {
    const values: Record<string, string> = {
      number: String(index + 1),
      codigoInterno: item.codigoInterno || "-",
      description: item.description,
      marca: item.marca || "-",
      procedencia: item.procedencia || "-",
      quantity:
        quote && "fromScan" in item && item.fromScan && item.quantity === 0
          ? ""
          : item.quantity.toLocaleString("en-US", { maximumFractionDigits: 2 }),
      unit: item.unit,
      unitPrice: currency + " " + money(item.unitPrice),
      subtotal: currency + " " + money(item.subtotal),
    };
    if (!quote) {
      const metadata = [
        business.pdf_mostrar_marca !== false && item.marca
          ? "Marca: " + item.marca
          : "",
        business.pdf_mostrar_procedencia !== false && item.procedencia
          ? "Procedencia: " + item.procedencia
          : "",
      ]
        .filter(Boolean)
        .join(" · ");
      if (metadata) values.description += "\n" + metadata;
    }
    const padding = (quote ? 2.4 : 1.6) * MM,
      rows = cols.map((c) => wrap(values[c.key], c.width - 6.2, 7.4));
    const height = Math.max(...rows.map((a) => a.length * 9 + padding * 2));
    if (y - height < 82) {
      nextPage();
      tableHeader();
    }
    page.drawRectangle({
      x: LEFT,
      y: y - height,
      width: WIDTH,
      height,
      color: index % 2 ? rgb(0.898, 0.898, 0.898) : white,
    });
    let x = LEFT;
    cols.forEach((c, ci) => {
      rows[ci].forEach((v, li) =>
        text(
          v,
          c.center
            ? x + (c.width - regular.widthOfTextAtSize(v, 7.4)) / 2
            : x + 3.1,
          y - padding - 7.4 - li * 9,
          7.4,
        ),
      );
      x += c.width;
      if (ci < cols.length - 1)
        page.drawLine({
          start: { x, y },
          end: { x, y: y - height },
          thickness: 0.8,
          color: white,
        });
    });
    line(LEFT, RIGHT, y - height, white);
    y -= height;
  });
  y -= 17;
  room(90);
  const subtotal =
    Math.round(doc.items.reduce((s, i) => s + i.subtotal, 0) * 100) / 100;
  const summaryY = y;
  text("Sub total:", META, y, 7.4, semibold);
  right(currency + " " + money(subtotal), RIGHT, y, 7.4, semibold);
  y -= 14;
  if (!delivery && subtotal - doc.total > 0.009) {
    text("Descuento:", META, y, 8);
    right("- " + currency + " " + money(subtotal - doc.total), RIGHT, y, 8);
    y -= 15;
  }
  page.drawRectangle({
    x: META,
    y: y - 25,
    width: RIGHT - META,
    height: 25,
    color,
  });
  text("TOTAL", META + 7, y - 17, 10, semibold, onColor);
  right(
    currency + " " + money(doc.total),
    RIGHT - 7,
    y - 17,
    10,
    semibold,
    onColor,
  );
  y -= 37;
  if (!delivery) {
    wrap("Son: " + monto(doc.total) + " " + currency, RIGHT - META, 7).forEach(
      (v) => {
        right(v, RIGHT, y, 7, regular, gray);
        y -= 10;
      },
    );
  }
  if (
    sale &&
    !delivery &&
    input.showPaymentSummary &&
    canShowSalePaymentSummary(sale)
  ) {
    const initial = sale.initialPayment ?? sale.totalPagado,
      status =
        sale.estado === "anulada"
          ? "ANULADO"
          : initial >= doc.total - 0.009
            ? "PAGADO"
            : initial > 0
              ? "ABONO PARCIAL"
              : "POR COBRAR";
    text("Abono:", LEFT, summaryY, 7.4, regular, gray);
    text(currency + " " + money(initial), LEFT, summaryY - 14, 9, bold);
    text("Saldo pendiente:", LEFT + 125, summaryY, 7.4, regular, gray);
    text(
      currency + " " + money(Math.max(0, doc.total - initial)),
      LEFT + 125,
      summaryY - 14,
      9,
      bold,
    );
    text("Estado de pago: " + status, LEFT, summaryY - 33, 7.4, regular, gray);
  }
  if (delivery || doc.includeSignature || seal) {
    room(105);
    y -= 58;
    const lineWidth = 40 * MM,
      x1 = delivery
        ? LEFT + WIDTH * 0.25 - lineWidth / 2
        : LEFT + WIDTH * 0.5 - lineWidth / 2,
      x2 = LEFT + WIDTH * 0.75 - lineWidth / 2;
    if (seal) fitImage(seal, x1 + (lineWidth - 90) / 2, y + 8, 90, 48);
    if (delivery) {
      line(x1, x1 + lineWidth, y);
      line(x2, x2 + lineWidth, y);
      text(
        "Entregué conforme",
        x1 +
          (lineWidth - regular.widthOfTextAtSize("Entregué conforme", 7.4)) / 2,
        y - 12,
      );
      text(
        "Recibí conforme",
        x2 +
          (lineWidth - regular.widthOfTextAtSize("Recibí conforme", 7.4)) / 2,
        y - 12,
      );
      const signature = input.deliverySignature;
      const name =
        signature?.mode === "sin_nombre"
          ? ""
          : signature?.mode === "otro"
            ? signature.name
            : doc.sellerName;
      wrap(name, lineWidth, 7).forEach((v, i) =>
        text(
          v,
          x1 + (lineWidth - regular.widthOfTextAtSize(v, 7)) / 2,
          y - 24 - i * 10,
          7,
        ),
      );
    } else if (doc.includeSignature) {
      line(x1, x1 + lineWidth, y);
      wrap(business.nombre, lineWidth).forEach((v, i) =>
        text(
          v,
          x1 + (lineWidth - regular.widthOfTextAtSize(v, 7.4)) / 2,
          y - 14 - i * 10,
        ),
      );
    }
    y -= 45;
  }
  const terms = quote?.fechaVencimiento
    ? quote.terminos || ""
    : quote?.terminos || business.terminos_default || "";
  const notes = doc.showNotes
    ? [
        doc.notes,
        terms,
        quote?.fechaVencimiento
          ? "Cotización válida hasta el " +
            quote.fechaVencimiento.split("-").reverse().join("/") +
            "."
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  if (notes) {
    const noteRows = wrap(notes, WIDTH, 8),
      dock =
        notes.length <= 500 &&
        doc.items.length <= 8 &&
        doc.items.every((i) => i.description.length <= 120);
    room(30);
    y = dock ? Math.min(y - 12, 86 + noteRows.length * 12 + 14) : y - 12;
    text("Notas adicionales", LEFT, y, 8, regular, gray);
    y -= 14;
    for (const row of noteRows) {
      room(12);
      text(row, LEFT, y, 8, regular, gray);
      y -= 12;
    }
  }
  footerPage();
  return { bytes: await pdf.save(), name: documentFileName(kind, doc) };
}
