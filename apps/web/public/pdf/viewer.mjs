import { getDocument, GlobalWorkerOptions } from "./pdf.mjs";
GlobalWorkerOptions.workerSrc = "/pdf/pdf.worker.mjs";
const pages = document.getElementById("pages"),
  status = document.getElementById("status"),
  count = document.getElementById("count");
let pdf = null,
  scale = 1,
  index = 1,
  generation = 0,
  task = null;
function showCount() {
  count.textContent = `Página ${index} de ${pdf?.numPages ?? 0}`;
}
async function render() {
  if (!pdf) return;
  const current = ++generation;
  pages.replaceChildren();
  status.textContent = "Preparando páginas…";
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      if (current !== generation) return;
      const page = await pdf.getPage(n),
        viewport = page.getViewport({ scale }),
        ratio = Math.min(devicePixelRatio || 1, 2),
        canvas = document.createElement("canvas"),
        section = document.createElement("section");
      section.dataset.page = String(n);
      section.setAttribute("aria-label", "Página " + n);
      canvas.width = Math.ceil(viewport.width * ratio);
      canvas.height = Math.ceil(viewport.height * ratio);
      canvas.style.width = viewport.width + "px";
      canvas.style.height = viewport.height + "px";
      section.append(canvas);
      pages.append(section);
      await page.render({
        canvasContext: canvas.getContext("2d"),
        canvas,
        viewport,
        transform: [ratio, 0, 0, ratio, 0, 0],
      }).promise;
    }
    if (current !== generation) return;
    status.textContent = "";
    showCount();
    parent.postMessage(
      { type: "lumis-pdf-ready", pages: pdf.numPages },
      location.origin,
    );
  } catch {
    status.textContent =
      "No se pudo mostrar el PDF. Puedes descargarlo e intentar de nuevo.";
    parent.postMessage({ type: "lumis-pdf-error" }, location.origin);
  }
}
addEventListener("message", async (event) => {
  if (
    event.origin !== location.origin ||
    event.source !== parent ||
    event.data?.type !== "lumis-pdf" ||
    !(event.data.bytes instanceof ArrayBuffer)
  )
    return;
  try {
    await task?.destroy();
    task = getDocument({
      data: new Uint8Array(event.data.bytes),
      useWasm: false,
      wasmUrl: "/pdf/wasm/",
      cMapUrl: "/pdf/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/pdf/standard_fonts/",
    });
    pdf = await task.promise;
    index = 1;
    scale = Math.min(1.3, Math.max(0.2, (innerWidth - 40) / 612));
    await render();
  } catch {
    status.textContent = "No se pudo abrir este PDF. Vuelve a generarlo.";
    parent.postMessage({ type: "lumis-pdf-error" }, location.origin);
  }
});
document.getElementById("previous").onclick = () => {
  if (!pdf) return;
  index = Math.max(1, index - 1);
  pages.children[index - 1]?.scrollIntoView({
    behavior: "smooth",
    block: "start",
  });
  showCount();
};
document.getElementById("next").onclick = () => {
  if (!pdf) return;
  index = Math.min(pdf.numPages, index + 1);
  pages.children[index - 1]?.scrollIntoView({
    behavior: "smooth",
    block: "start",
  });
  showCount();
};
document.getElementById("minus").onclick = () => {
  scale = Math.max(0.2, scale - 0.15);
  void render();
};
document.getElementById("plus").onclick = () => {
  scale = Math.min(2, scale + 0.15);
  void render();
};
document.getElementById("fit").onclick = () => {
  scale = Math.max(0.2, (innerWidth - 40) / 612);
  void render();
};
addEventListener("message", (event) => {
  if (
    event.origin === location.origin &&
    event.source === parent &&
    event.data?.type === "lumis-pdf-print" &&
    pdf
  ) {
    window.print();
    parent.postMessage({ type: "lumis-pdf-print-finished" }, location.origin);
  }
});
parent.postMessage({ type: "lumis-pdf-viewer-loaded" }, location.origin);
