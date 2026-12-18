import { PDFDocument, rgb, type PDFImage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { Business } from "./models";
import { mediaPath } from "./mediaPath";
import { catalogExportFileName } from "../../../mobile/src/supplierCatalog/export/model";
import {
  contrastText,
  forBackground,
} from "../../../mobile/src/lib/brandColors";

export type CatalogPdfRow = {
  title: string;
  details: string[];
  price?: string;
  photo?: string;
  code?: string;
  unit?: string;
  brand?: string;
  origin?: string;
};
export type CatalogEdition = { currency: string; revision: number };
export async function catalogPdf(
  title: string,
  rows: CatalogPdfRow[],
  business: Business,
  name?: string,
  edition?: CatalogEdition,
) {
  if (!rows.length) throw Error("Selecciona al menos un producto.");
  const read = async (path: string) => {
    const response = await fetch(path, { credentials: "same-origin" });
    if (!response.ok) throw Error("No se pudo cargar la marca del documento.");
    return new Uint8Array(await response.arrayBuffer());
  };
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [regular, bold] = await Promise.all(
    ["Regular", "Bold"].map(async (weight) =>
      pdf.embedFont(await read("/brand/Poppins-" + weight + ".ttf"), {
        subset: true,
      }),
    ),
  );
  const hex = forBackground(business.color_primario || "#5842f4");
  const color = (value: string) =>
    rgb(
      ...([1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255) as [
        number,
        number,
        number,
      ]),
    );
  const brand = color(hex),
    onBrand = color(contrastText(hex)),
    ink = rgb(0.1, 0.1, 0.17),
    muted = rgb(0.35, 0.37, 0.44);
  const logoPath = mediaPath(business.logo_url);
  let logo: PDFImage | null = null;
  if (logoPath) {
    const bytes = await read(logoPath);
    logo =
      bytes[0] === 137
        ? await pdf.embedPng(bytes)
        : bytes[0] === 255
          ? await pdf.embedJpg(bytes)
          : null;
    if (!logo) {
      const bitmap = await createImageBitmap(new Blob([bytes.slice().buffer]));
      try {
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
        logo = await pdf.embedPng(canvas.toDataURL());
      } finally {
        bitmap.close();
      }
    }
  }
  function wrap(value: string, width: number, size: number, font = regular) {
    const lines: string[] = [];
    for (const paragraph of value
      .replace(/[\u0000-\u0009\u000b-\u001f]/g, " ")
      .split("\n")) {
      let current = "";
      for (const word of paragraph.trim().split(/\s+/)) {
        const next = current ? current + " " + word : word;
        if (font.widthOfTextAtSize(next, size) <= width) {
          current = next;
          continue;
        }
        if (current) lines.push(current);
        current = "";
        for (const character of word) {
          if (
            current &&
            font.widthOfTextAtSize(current + character, size) > width
          ) {
            lines.push(current);
            current = "";
          }
          current += character;
        }
      }
      lines.push(current);
    }
    return lines;
  }
  const date = new Date();
  const leftEdge = 38,
    rightEdge = 574,
    bottomEdge = 58;
  const paperWidth = rightEdge - leftEdge;
  const photos = rows.some((row) => row.photo);
  const showBrand = rows.some((row) => row.brand?.trim());
  const showOrigin = rows.some((row) => row.origin?.trim());
  type Column = {
    label: string;
    width: number;
    key: "photo" | "code" | "title" | "brand" | "origin" | "unit" | "price";
  };
  const columns: Column[] = edition
    ? [
        ...(photos
          ? [{ key: "photo", label: "Foto", width: 52 } as const]
          : []),
        { key: "code", label: "Código", width: 65 },
        {
          key: "title",
          label: "Artículo",
          width:
            322 -
            (photos ? 52 : 0) -
            (showBrand ? 61 : 0) -
            (showOrigin ? 66 : 0),
        },
        ...(showBrand
          ? [{ key: "brand", label: "Marca", width: 61 } as const]
          : []),
        ...(showOrigin
          ? [{ key: "origin", label: "Procedencia", width: 66 } as const]
          : []),
        { key: "unit", label: "Unidad", width: 52 },
        { key: "price", label: "Precio de venta", width: 97 },
      ]
    : [];
  const right = (value: string, edge: number, size: number, font = regular) =>
    edge - font.widthOfTextAtSize(value, size);
  pdf.setTitle(title);
  pdf.setAuthor(business.nombre);
  pdf.setLanguage("es-BO");
  const newPage = () => {
    const page = pdf.addPage([612, 792]);
    if (logo) {
      const fit = logo.scaleToFit(145, 49);
      page.drawImage(logo, { x: 38, y: 752 - fit.height, ...fit });
    }
    if (!logo || edition)
      wrap(business.nombre, edition ? 224 : 365, edition ? 12 : 19, bold)
        .slice(0, 2)
        .forEach((line, index) => {
          page.drawText(line, {
            x: 38,
            y: (logo ? 688 : 735) - index * 15,
            size: edition ? 12 : 19,
            font: bold,
            color: ink,
          });
        });
    const displayDay = date.toLocaleDateString("es-BO");
    const footerDate = edition
      ? displayDay + " · Revisión " + edition.revision
      : displayDay;
    const titleLines = wrap(
      title,
      edition ? 277 : 515,
      edition ? 21 : 15,
      bold,
    );
    const height = 15 + titleLines.length * 18;
    let cursor = 668 - height;
    if (edition) {
      page.drawText("CATÁLOGO COMERCIAL", {
        x: right("CATÁLOGO COMERCIAL", rightEdge, 8),
        y: 743,
        size: 8,
        font: regular,
        color: muted,
      });
      titleLines.forEach((line, index) =>
        page.drawText(line, {
          x: right(line, rightEdge, 21, bold),
          y: 714 - index * 24,
          size: 21,
          font: bold,
          color: ink,
        }),
      );
      page.drawText(footerDate, {
        x: right(footerDate, rightEdge, 9),
        y: 689 - (titleLines.length - 1) * 24,
        size: 9,
        font: regular,
        color: muted,
      });
      cursor = Math.min(655, 670 - (titleLines.length - 1) * 24);
      page.drawRectangle({
        x: leftEdge,
        y: cursor,
        width: paperWidth,
        height: 3,
        color: brand,
      });
      page.drawText(
        rows.length + (rows.length === 1 ? " artículo" : " artículos"),
        { x: leftEdge, y: cursor - 16, size: 9, font: bold, color: ink },
      );
      const currency = "Precios en " + edition.currency;
      page.drawText(currency, {
        x: right(currency, rightEdge, 9),
        y: cursor - 16,
        size: 9,
        font: regular,
        color: muted,
      });
      cursor -= 27;
      page.drawRectangle({
        x: leftEdge,
        y: cursor - 23,
        width: paperWidth,
        height: 23,
        color: brand,
      });
      let x = leftEdge;
      for (const column of columns) {
        const textX =
          column.key === "price"
            ? right(column.label, x + column.width - 7, 8, bold)
            : x + 6;
        page.drawText(column.label, {
          x: textX,
          y: cursor - 15,
          size: 8,
          font: bold,
          color: onBrand,
        });
        x += column.width;
      }
      cursor -= 23;
    } else {
      page.drawText(displayDay, {
        x: right(displayDay, rightEdge, 10),
        y: 733,
        size: 10,
        font: regular,
        color: muted,
      });
      page.drawRectangle({
        x: leftEdge,
        y: 678 - height,
        width: paperWidth,
        height,
        color: brand,
      });
      titleLines.forEach((line, index) =>
        page.drawText(line, {
          x: 49,
          y: 657 - index * 18,
          size: 15,
          font: bold,
          color: onBrand,
        }),
      );
    }
    const footer = [
      business.telefono,
      business.email,
      business.mostrar_website !== false ? business.website : null,
    ]
      .filter(Boolean)
      .join("   ·   ");
    if (footer)
      wrap(footer, 536, 8)
        .slice(0, 3)
        .forEach((line, index) =>
          page.drawText(line, {
            x: 38,
            y: 38 - index * 10,
            size: 8,
            font: regular,
            color: muted,
          }),
        );
    page.drawRectangle({ x: 0, y: 0, width: 612, height: 3, color: brand });
    return { page, cursor };
  };
  let { page, cursor } = newPage();
  for (const [index, row] of rows.entries()) {
    const image = row.photo ? await pdf.embedJpg(row.photo) : null;
    const size = edition ? 8 : 11;
    const detailsSize = edition ? 7 : 9;
    const baseColumns = edition
      ? columns
      : [
          ...(image ? [{ key: "photo", label: "", width: 94 } as const] : []),
          {
            key: "title",
            label: "",
            width: paperWidth - (image ? 94 : 0),
          } as const,
        ];
    let x = leftEdge;
    const cells = baseColumns.map(({ key, width }) => {
      const left = x + 6;
      x += width;
      const usableWidth = width - 13;
      const heading = key === "title" || key === "price";
      const font = heading ? bold : regular;
      const formatted = (
        text: string,
        fontSize: number,
        lineFont = font,
        tint = heading ? ink : muted,
      ) =>
        wrap(text, usableWidth, fontSize, lineFont).map((line) => ({
          line,
          size: fontSize,
          font: lineFont,
          color: tint,
        }));
      const lines = key === "photo" ? [] : formatted(row[key] || "-", size);
      if (key === "title") {
        lines.push(
          ...row.details.flatMap((detail) =>
            formatted(detail, detailsSize, regular, muted),
          ),
        );
        if (!edition && row.price)
          lines.push(...formatted(row.price, 10, bold, brand));
      }
      return { key, left, edge: x - 7, lines };
    });
    const lineHeight = edition ? 12 : 15;
    const fit = image?.scaleToFit(edition ? 39 : 75, edition ? 39 : 75);
    const lineCount = Math.max(...cells.map((cell) => cell.lines.length));
    const imageLines = fit ? Math.ceil(fit.height / lineHeight) : 0;
    const rowLines = Math.max(lineCount, imageLines, 1);
    if (cursor - 13 - rowLines * lineHeight < bottomEdge && index > 0)
      ({ page, cursor } = newPage());
    let drawn = 0;
    while (drawn < rowLines) {
      const capacity = Math.floor((cursor - bottomEdge - 13) / lineHeight);
      if (capacity < 1)
        throw Error("El título es demasiado largo para el PDF.");
      const take = Math.min(rowLines - drawn, capacity);
      const height = 13 + take * lineHeight;
      if (index % 2 === 0)
        page.drawRectangle({
          x: leftEdge,
          y: cursor - height,
          width: paperWidth,
          height,
          color: rgb(0.966, 0.967, 0.984),
        });
      if (drawn === 0 && image && fit)
        page.drawImage(image, {
          x: leftEdge + 6,
          y: cursor - 6 - fit.height,
          ...fit,
        });
      for (const cell of cells) {
        cell.lines
          .slice(drawn, drawn + take)
          .forEach(({ line, size, font, color }, offset) =>
            page.drawText(line, {
              x:
                cell.key === "price"
                  ? right(line, cell.edge, size, font)
                  : cell.left,
              y: cursor - 13 - offset * lineHeight,
              size,
              font,
              color,
            }),
          );
      }
      drawn += take;
      cursor -= height;
      if (drawn < rowLines) ({ page, cursor } = newPage());
    }
  }
  return {
    bytes: await pdf.save(),
    name: name ?? catalogExportFileName(business.nombre, date),
  };
}
