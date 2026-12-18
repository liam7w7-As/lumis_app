import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "../context/WorkspaceContext";
import { Modal, errorMessage, useFeedback } from "./Feedback";
import { imageData, preparePdf } from "../lib/media";
import {
  reviewScanLines,
  scannedQuoteItems,
  selectScanProduct,
  newScanProduct,
  type ScanReviewRow,
} from "../../../mobile/src/lib/quoteScan";
import type { QuoteScan as QuoteScanResult } from "../../../mobile/src/lib/api";
import type { Line } from "../lib/commerce";
type Page = {
  id: string;
  name: string;
  image?: string;
  pdf?: Awaited<ReturnType<typeof preparePdf>>;
  page?: number;
};
export function QuoteScan({
  onClose,
  onAdd,
  capacity,
}: {
  onClose(): void;
  onAdd(lines: Line[]): void;
  capacity: number;
}) {
  const { request, license, licenseStore } = useWorkspace(),
    feedback = useFeedback(),
    [pages, setPages] = useState<Page[]>([]),
    [rows, setRows] = useState<ScanReviewRow[]>([]),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(""),
    [error, setError] = useState(""),
    [done, setDone] = useState(0),
    [pdf, setPdf] = useState<{
      file: string;
      reader: Awaited<ReturnType<typeof preparePdf>>;
    } | null>(null),
    [range, setRange] = useState({ from: 1, to: 1 });
  const controller = useRef(new AbortController()),
    readers = useRef<Awaited<ReturnType<typeof preparePdf>>[]>([]),
    bottom = useRef<HTMLDivElement>(null);
  useEffect(
    () => () => {
      controller.current.abort();
      readers.current.forEach((reader) => reader.close());
    },
    [],
  );
  const attach = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setError("");
    try {
      for (const file of Array.from(files)) {
        if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
          setProgress("Abriendo " + file.name + "…");
          const reader = await preparePdf(file, controller.current.signal);
          readers.current.push(reader);
          setPdf({ file: file.name, reader });
          setRange({ from: 1, to: reader.pages });
        } else if (file.type.startsWith("image/")) {
          const image = await imageData(file);
          setPages((p) => [
            ...p,
            { id: crypto.randomUUID(), name: file.name, image },
          ]);
        } else throw Error("Elige una foto o un archivo PDF.");
      }
    } catch (cause) {
      if (!controller.current.signal.aborted) setError(errorMessage(cause));
    } finally {
      setBusy(false);
      setProgress("");
    }
  };
  const addPdf = () => {
    if (!pdf) return;
    if (
      !Number.isInteger(range.from) ||
      !Number.isInteger(range.to) ||
      range.from < 1 ||
      range.to > pdf.reader.pages ||
      range.from > range.to
    ) {
      setError("Elige un rango de páginas válido.");
      return;
    }
    setPages((prev) => [
      ...prev,
      ...Array.from({ length: range.to - range.from + 1 }, (_, i) => ({
        id: crypto.randomUUID(),
        name: pdf.file + " · página " + (range.from + i),
        pdf: pdf.reader,
        page: range.from + i,
      })),
    ]);
    setPdf(null);
    setError("");
  };
  const analyze = async () => {
    setBusy(true);
    setError("");
    try {
      for (let index = done; index < pages.length; index++) {
        setProgress(`Leyendo página ${index + 1} de ${pages.length}…`);
        const entry = pages[index],
          base64 = entry.image ?? (await entry.pdf!.render(entry.page!));
        const { data } = await request<{ scan: QuoteScanResult }>(
          "/api/quotes/scan",
          {
            method: "POST",
            body: { scanId: entry.id, base64 },
            timeoutMs: 120000,
            signal: controller.current.signal,
          },
        );
        setRows((prev) => [
          ...prev,
          ...reviewScanLines(data.scan.lines).map((row) => ({
            ...row,
            key: entry.id + ":" + row.key,
          })),
        ]);
        setDone(index + 1);
        void licenseStore.refresh();
      }
      setProgress("Lectura completada");
      feedback.show({
        title: "Lectura completada",
        message:
          "Revisa los artículos y confirma cuáles quieres añadir a la cotización.",
        tone: "success",
      });
    } catch (cause) {
      if (!controller.current.signal.aborted) setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  const update = (key: string, patch: Partial<ScanReviewRow>) =>
    setRows((prev) =>
      prev.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  const add = () => {
    try {
      const items = scannedQuoteItems(rows);
      if (items.length > capacity)
        throw Error(
          `Puedes añadir ${capacity} artículos más a esta cotización.`,
        );
      onAdd(
        items.map((item) => ({
          key: crypto.randomUUID(),
          productId: item.productId,
          description: item.name,
          quantity: item.quantity,
          unit: item.unit,
          unitPrice: item.unitPrice,
          marca: item.marca,
          procedencia: item.procedencia,
          codigoInterno: item.codigoInterno,
          fromScan: true,
          createProduct: item.createProduct,
          subtotal: Math.round(item.quantity * item.unitPrice * 100) / 100,
        })),
      );
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };
  const remaining = license?.quotas.scans.remaining;
  return (
    <Modal
      title="Escaneo mágico"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button
            className="text-button"
            onClick={() =>
              bottom.current?.scrollIntoView({ behavior: "smooth" })
            }
          >
            Ir al final ↓
          </button>
          <button
            className="button primary"
            disabled={busy || !rows.some((r) => r.included)}
            onClick={add}
          >
            Añadir a la cotización
          </button>
        </>
      }
    >
      <p className="muted small">
        La lectura necesita internet. Cada foto o página utiliza un escaneo.{" "}
        {remaining == null ? "" : `${remaining} disponibles.`}
      </p>
      <div className="scan-file-actions">
        <label className="button secondary">
          Añadir fotos
          <input
            type="file"
            accept="image/*"
            multiple
            disabled={busy}
            onChange={(e) => {
              void attach(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
        <label className="button secondary">
          Leer PDF
          <input
            type="file"
            accept="application/pdf"
            disabled={busy}
            onChange={(e) => {
              void attach(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {pdf && (
        <section className="notice-card">
          <strong>
            {pdf.file} · {pdf.reader.pages} páginas
          </strong>
          <div className="item-number-grid">
            <label className="inline-field">
              Desde la página
              <input
                type="number"
                min={1}
                max={pdf.reader.pages}
                value={range.from}
                onChange={(e) =>
                  setRange((p) => ({ ...p, from: Number(e.target.value) }))
                }
              />
            </label>
            <label className="inline-field">
              Hasta la página
              <input
                type="number"
                min={1}
                max={pdf.reader.pages}
                value={range.to}
                onChange={(e) =>
                  setRange((p) => ({ ...p, to: Number(e.target.value) }))
                }
              />
            </label>
          </div>
          <button className="button secondary" onClick={addPdf}>
            Añadir páginas
          </button>
        </section>
      )}
      {pages.length > 0 && (
        <>
          <p className="muted small">
            {done} de {pages.length} páginas leídas · {rows.length} artículos
            encontrados
          </p>
          <button
            className="button primary large"
            disabled={busy || done === pages.length || remaining === 0}
            onClick={() => void analyze()}
          >
            {busy ? (
              <>
                <span className="spinner" />
                {progress}
              </>
            ) : done ? (
              "Continuar lectura"
            ) : (
              "Analizar páginas"
            )}
          </button>
        </>
      )}
      {busy && (
        <p role="status" className="muted">
          {progress || "Preparando archivo…"}
        </p>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      <div className="scan-review">
        {rows.map((row, index) => (
          <details className="settings-card" key={row.key}>
            <summary>
              <label onClick={(event) => event.stopPropagation()}>
                <input
                  type="checkbox"
                  checked={row.included}
                  onChange={(e) =>
                    update(row.key, { included: e.target.checked })
                  }
                />
              </label>{" "}
              {index + 1}. {row.name || "Sin nombre"} · {row.quantity || "—"} ×{" "}
              {row.unitPrice || "0"}
            </summary>
            <fieldset disabled={busy}>
              <label className="inline-field">
                Artículo guardado
                <select
                  value={row.productId ?? ""}
                  onChange={(e) => {
                    const product = row.source.candidates.find(
                      (p) => p.id === Number(e.target.value),
                    );
                    setRows((prev) =>
                      prev.map((r) =>
                        r.key === row.key
                          ? product
                            ? selectScanProduct(r, product)
                            : newScanProduct(r)
                          : r,
                      ),
                    );
                  }}
                >
                  <option value="">Artículo nuevo</option>
                  {row.source.candidates.map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {(
                [
                  ["name", "Nombre"],
                  ["quantity", "Cantidad"],
                  ["unit", "Unidad"],
                  ["unitPrice", "Precio unitario"],
                ] as const
              ).map(([key, label]) => (
                <label className="inline-field" key={key}>
                  {label}
                  <input
                    value={row[key]}
                    inputMode={
                      key === "quantity" || key === "unitPrice"
                        ? "decimal"
                        : "text"
                    }
                    onChange={(e) => update(row.key, { [key]: e.target.value })}
                  />
                </label>
              ))}
            </fieldset>
          </details>
        ))}
      </div>
      <div ref={bottom} />
    </Modal>
  );
}
