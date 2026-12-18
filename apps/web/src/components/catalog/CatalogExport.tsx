import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "../../context/WorkspaceContext";
import type { CatalogEdition, CatalogPdfRow } from "../../lib/catalogPdf";
import { Modal, useFeedback } from "../Feedback";
import { Field, JobError, useJob } from "./Fields";

export function CatalogExport({
  title,
  count,
  makeRows,
  fileName,
  edition,
  reception,
  onClose,
}: {
  title: string;
  count: number;
  makeRows(options: {
    photos: boolean;
    unpriced: boolean;
    prices: string;
  }): Promise<CatalogPdfRow[]>;
  reception?: boolean;
  fileName?: string;
  edition?: CatalogEdition;
  onClose(): void;
}) {
  const { business } = useWorkspace(),
    job = useJob(),
    feedback = useFeedback();
  const [name, setName] = useState(title),
    [photos, setPhotos] = useState(true),
    [unpriced, setUnpriced] = useState(false);
  const [prices, setPrices] = useState(reception ? "none" : "sale");
  const [output, setOutput] = useState<{
    bytes: Uint8Array;
    name: string;
  } | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const preview = () =>
    void job.run(async () => {
      if (!business || !name.trim())
        throw Error("Escribe el título del catálogo.");
      const rows = await makeRows({ photos, unpriced, prices });
      const { catalogPdf } = await import("../../lib/catalogPdf");
      const result = await catalogPdf(
        name.trim(),
        rows,
        business,
        fileName,
        edition,
      );
      if (alive.current) setOutput(result);
    });
  const download = () => {
    if (!output) return;
    const url = URL.createObjectURL(
      new Blob([output.bytes.slice().buffer], { type: "application/pdf" }),
    );
    const link = document.createElement("a");
    link.download = output.name;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  const share = async () => {
    if (!output) return;
    const file = new File([output.bytes.slice().buffer], output.name, {
      type: "application/pdf",
    });
    try {
      if (navigator.canShare?.({ files: [file] }))
        await navigator.share({ files: [file], title: output.name });
      else download();
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError"))
        feedback.show({
          title: "No se pudo compartir",
          message: "Puedes descargar el PDF y adjuntarlo desde tu aplicación.",
          tone: "error",
        });
    }
  };
  return (
    <Modal
      title={output ? "Vista previa" : "Exportar PDF"}
      onClose={onClose}
      busy={job.busy}
      footer={
        output ? (
          <>
            <button className="button secondary" onClick={download}>
              Descargar PDF
            </button>
            <button className="button primary" onClick={() => void share()}>
              Compartir
            </button>
          </>
        ) : (
          <button
            className="button primary"
            disabled={job.busy || !count}
            onClick={preview}
          >
            {job.busy ? "Generando PDF…" : "Generar vista previa"}
          </button>
        )
      }
    >
      {output ? (
        <>
          <p className="muted small">{output.name}</p>
          <iframe
            className="catalog-pdf-frame"
            ref={frame}
            title="PDF del catálogo"
            src="/pdf/viewer.html"
            onLoad={() => {
              const bytes = output.bytes.slice().buffer;
              frame.current?.contentWindow?.postMessage(
                { type: "lumis-pdf", bytes },
                location.origin,
                [bytes],
              );
            }}
          />
        </>
      ) : (
        <>
          <Field
            label="Título del PDF"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <p className="muted small">{count} productos seleccionados</p>
          <label className="check-row">
            Incluir fotos
            <input
              type="checkbox"
              checked={photos}
              onChange={(e) => setPhotos(e.target.checked)}
            />
          </label>
          {reception ? (
            <label className="inline-field catalog-field">
              Precios
              <select
                value={prices}
                onChange={(e) => setPrices(e.target.value)}
              >
                <option value="none">Sin precios</option>
                <option value="sale">Precio de venta</option>
                <option value="purchase">Costo promedio</option>
                <option value="both">Venta y costo promedio</option>
              </select>
            </label>
          ) : (
            <label className="check-row">
              Incluir artículos sin precio
              <input
                type="checkbox"
                checked={unpriced}
                onChange={(e) => setUnpriced(e.target.checked)}
              />
            </label>
          )}
          <JobError message={job.error} />
        </>
      )}
    </Modal>
  );
}
