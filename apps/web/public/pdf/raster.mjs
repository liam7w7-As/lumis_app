import { getDocument, GlobalWorkerOptions } from "./pdf.mjs";
GlobalWorkerOptions.workerSrc = "/pdf/pdf.worker.mjs";
let pdf = null;
const reply = (payload) => parent.postMessage(payload, location.origin);
addEventListener("message", async (event) => {
  if (event.origin !== location.origin || event.source !== parent) return;
  const data = event.data;
  try {
    if (
      data?.type === "lumis-raster-open" &&
      data.bytes instanceof ArrayBuffer
    ) {
      pdf = await getDocument({
        data: new Uint8Array(data.bytes),
        useWasm: false,
        wasmUrl: "/pdf/wasm/",
        cMapUrl: "/pdf/cmaps/",
        cMapPacked: true,
        standardFontDataUrl: "/pdf/standard_fonts/",
      }).promise;
      reply({ type: "lumis-raster-info", pages: pdf.numPages });
    }
    if (
      data?.type === "lumis-raster-page" &&
      pdf &&
      Number.isInteger(data.page) &&
      data.page >= 1 &&
      data.page <= pdf.numPages
    ) {
      const page = await pdf.getPage(data.page),
        original = page.getViewport({ scale: 1 }),
        viewport = page.getViewport({
          scale: Math.min(2, 1600 / Math.max(original.width, original.height)),
        }),
        canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d");
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({
        canvas,
        canvasContext: context,
        viewport,
        background: "white",
      }).promise;
      reply({
        type: "lumis-raster-image",
        page: data.page,
        image: canvas.toDataURL("image/jpeg", 0.88).split(",")[1],
      });
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }
  } catch {
    reply({
      type: "lumis-raster-error",
      message:
        "No se pudo leer esta página del PDF. Comprueba que el archivo no esté dañado ni protegido con contraseña.",
    });
  }
});
