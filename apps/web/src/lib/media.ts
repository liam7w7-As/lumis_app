export async function imageData(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height)),
    canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw Error("Tu navegador no pudo preparar la imagen.");
  }
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.88).split(",")[1];
}
export async function preparePdf(
  file: File,
  signal: AbortSignal,
): Promise<{
  pages: number;
  render(page: number): Promise<string>;
  close(): void;
}> {
  if (file.size > 100 * 1024 * 1024)
    throw Error(
      "Este PDF supera 100 MB. Divídelo o comprímelo antes de abrirlo en el navegador.",
    );
  const bytes = await file.arrayBuffer();
  if (signal.aborted) throw new DOMException("Cancelado", "AbortError");
  const frame = document.createElement("iframe");
  frame.src = "/pdf/raster.html";
  frame.title = "Preparación del PDF";
  frame.hidden = true;
  return new Promise((resolve, reject) => {
    let pending: {
      resolve(value: string): void;
      reject(cause: Error): void;
      timer: ReturnType<typeof setTimeout>;
    } | null = null;
    const timer = setTimeout(() => {
      close();
      reject(
        Error(
          "El PDF tardó demasiado en abrirse. Prueba un archivo más pequeño.",
        ),
      );
    }, 30000);
    const abort = () => {
      close();
      reject(new DOMException("Cancelado", "AbortError"));
    };
    const close = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      window.removeEventListener("message", receive);
      frame.remove();
      if (pending) {
        clearTimeout(pending.timer);
        pending.reject(Error("Se canceló la preparación del PDF."));
        pending = null;
      }
    };
    const receive = (event: MessageEvent) => {
      if (
        event.origin !== location.origin ||
        event.source !== frame.contentWindow
      )
        return;
      const data = event.data;
      if (data?.type === "lumis-raster-error") {
        const cause = Error(data.message);
        if (pending) {
          clearTimeout(pending.timer);
          pending.reject(cause);
          pending = null;
        } else {
          close();
          reject(cause);
        }
      }
      if (data?.type === "lumis-raster-info") {
        clearTimeout(timer);
        resolve({
          pages: data.pages,
          close,
          render(page) {
            if (pending)
              return Promise.reject(
                Error("Espera a que termine la página actual."),
              );
            return new Promise((done, failed) => {
              pending = {
                resolve: done,
                reject: failed,
                timer: setTimeout(() => {
                  pending = null;
                  failed(
                    Error(
                      "No se pudo preparar la página. Vuelve a intentarlo.",
                    ),
                  );
                }, 30000),
              };
              frame.contentWindow?.postMessage(
                { type: "lumis-raster-page", page },
                location.origin,
              );
            });
          },
        });
      }
      if (data?.type === "lumis-raster-image" && pending) {
        clearTimeout(pending.timer);
        pending.resolve(data.image);
        pending = null;
      }
    };
    signal.addEventListener("abort", abort, { once: true });
    window.addEventListener("message", receive);
    frame.onload = () =>
      frame.contentWindow?.postMessage(
        { type: "lumis-raster-open", bytes },
        location.origin,
        [bytes],
      );
    document.body.append(frame);
  });
}
