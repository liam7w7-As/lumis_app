import { useEffect, useRef, useState } from "react";
import { router } from "expo-router";
import { useWorkspace } from "../context/WorkspaceContext";
import { usePreviewOptions } from "../context/PreviewContext";
import { useResource } from "../lib/useResource";
import {
  basePath,
  screenPath,
  type Kind,
  type QuoteDetail,
  type SaleDetail,
} from "../lib/commerce";
import { type PdfKind } from "../lib/commercialPdf";
import { PageHeader, Loading, ErrorCard } from "./AppElements";
import { useFeedback, errorMessage } from "./Feedback";

export function DocumentPreview({
  kind,
  id,
  delivery = false,
}: {
  kind: Kind;
  id: number;
  delivery?: boolean;
}) {
  const { request, business } = useWorkspace(),
    feedback = useFeedback(),
    prefs = usePreviewOptions();
  const frame = useRef<HTMLIFrameElement>(null),
    [frameLoaded, setFrameLoaded] = useState(false),
    [ready, setReady] = useState(false),
    [viewerError, setViewerError] = useState(""),
    [printing, setPrinting] = useState(false);
  const [output, setOutput] = useState<{
      bytes: Uint8Array;
      name: string;
      url: string;
    } | null>(null),
    [generating, setGenerating] = useState(true),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const resource = useResource(async (signal) => {
    const { data } = await request<{ quote?: QuoteDetail; sale?: SaleDetail }>(
      basePath(kind) + "/" + id,
      { signal },
    );
    const document = data.quote ?? data.sale;
    if (!document || document.id !== id)
      throw Error("No se pudo verificar el documento.");
    return document;
  });
  const document = resource.data,
    pdfKind: PdfKind =
      kind === "quote" ? "quote" : delivery ? "delivery" : "sale";
  useEffect(() => {
    if (!document || !business) return;
    let active = true,
      url = "";
    const controller = new AbortController();
    void (async () => {
      const { loadPdfAssets, buildCommercialPdf } =
        await import("../lib/commercialPdf");
      if (!active) return;
      setGenerating(true);
      setError("");
      setOutput(null);
      setReady(false);
      setViewerError("");
      const input = {
        kind: pdfKind,
        document,
        business,
        ...prefs.get(`${pdfKind}:${id}`),
      };
      const assets = await loadPdfAssets(input, controller.signal);
      const result = await buildCommercialPdf(input, assets);
      if (!active) return;
      url = URL.createObjectURL(
        new Blob([result.bytes.slice().buffer], { type: "application/pdf" }),
      );
      setOutput({ ...result, url });
    })()
      .catch((cause) => {
        if (active) {
          const message = errorMessage(cause);
          setError(
            /^(No se pudo|La imagen|Tu navegador)/.test(message)
              ? message
              : "No se pudo generar el PDF. Recarga la página y vuelve a intentarlo. El documento ya está guardado.",
          );
        }
      })
      .finally(() => {
        if (active) setGenerating(false);
      });
    return () => {
      active = false;
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [document, business, pdfKind, id, prefs, attempt]);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        event.origin !== location.origin ||
        event.source !== frame.current?.contentWindow
      )
        return;
      if (event.data?.type === "lumis-pdf-ready") {
        setReady(true);
        setViewerError("");
      }
      if (event.data?.type === "lumis-pdf-error")
        setViewerError(
          "No se pudo mostrar el PDF. Puedes descargarlo o volver a generarlo.",
        );
      if (event.data?.type === "lumis-pdf-print-finished") setPrinting(false);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
  useEffect(() => {
    if (!output || !frameLoaded) return;
    const bytes = output.bytes.slice().buffer;
    frame.current?.contentWindow?.postMessage(
      { type: "lumis-pdf", bytes },
      location.origin,
      [bytes],
    );
  }, [output, frameLoaded]);
  const download = () => {
    if (!output) return;
    const anchor = window.document.createElement("a");
    anchor.href = output.url;
    anchor.download = output.name;
    anchor.click();
  };
  const share = async () => {
    if (!output) return;
    try {
      const file = new File([output.bytes.slice().buffer], output.name, {
        type: "application/pdf",
      });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: output.name });
      } else {
        download();
        feedback.show({
          title: "PDF descargado",
          message:
            "Tu navegador no permite compartir archivos directamente. Puedes adjuntar el PDF descargado en WhatsApp o en la aplicación que prefieras.",
          tone: "info",
        });
      }
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError"))
        feedback.show({
          title: "No se pudo compartir",
          message: errorMessage(cause),
          tone: "error",
        });
    }
  };
  return (
    <main className="app-page page-enter pdf-page">
      <PageHeader
        title="Vista previa"
        onBack={() =>
          router.push(
            `${screenPath(kind)}/${id}${delivery ? "?tab=delivery" : ""}`,
          )
        }
      />
      <div className="pdf-actions">
        <button
          className="button secondary"
          disabled={!output}
          onClick={download}
        >
          Descargar PDF
        </button>
        <button
          className="button primary"
          disabled={!output}
          onClick={() => void share()}
        >
          Compartir
        </button>
        <button
          className="button outline"
          disabled={!ready || printing}
          onClick={() => {
            setPrinting(true);
            frame.current?.contentWindow?.postMessage(
              { type: "lumis-pdf-print" },
              location.origin,
            );
          }}
        >
          Imprimir
        </button>
      </div>
      {output && <p className="pdf-filename muted small">{output.name}</p>}
      {resource.error ? (
        <ErrorCard
          message={resource.error}
          onRetry={() => void resource.refresh()}
        />
      ) : error ? (
        <ErrorCard message={error} onRetry={() => setAttempt((v) => v + 1)} />
      ) : generating ? (
        <Loading message="Generando el PDF…" />
      ) : null}
      {viewerError && (
        <ErrorCard
          message={viewerError}
          onRetry={() => {
            setReady(false);
            setViewerError("");
            setAttempt((v) => v + 1);
          }}
        />
      )}
      {output && (
        <iframe
          ref={frame}
          title={
            pdfKind === "quote"
              ? "PDF de la cotización"
              : delivery
                ? "PDF de la nota de entrega"
                : "PDF de la nota de venta"
          }
          className="pdf-viewer"
          src="/pdf/viewer.html"
          onLoad={() => setFrameLoaded(true)}
        />
      )}
      {output && !ready && !viewerError && (
        <p className="muted small" role="status">
          Preparando la vista previa…
        </p>
      )}
    </main>
  );
}
