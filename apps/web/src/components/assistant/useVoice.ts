import { useEffect, useRef, useState } from "react";
import type { AssistantRequest } from "../../lib/assistant";

type Recording = {
  controller: AbortController;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  timer?: ReturnType<typeof setTimeout>;
};
export function useVoice(
  request: AssistantRequest,
  onText: (text: string) => void,
  onError: (error: unknown) => void,
) {
  const active = useRef<Recording | null>(null);
  const [stage, setStage] = useState<
    "idle" | "opening" | "listening" | "processing"
  >("idle");
  const supported =
    typeof window !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof window.MediaRecorder === "function";
  function release(record: Recording) {
    clearTimeout(record.timer);
    record.stream?.getTracks().forEach((track) => track.stop());
  }
  function cancel() {
    const record = active.current;
    if (record) {
      active.current = null;
      record.controller.abort();
      if (record.recorder?.state === "recording") record.recorder.stop();
      release(record);
    }
    setStage("idle");
  }
  useEffect(
    () => () => {
      const record = active.current;
      if (record) {
        record.controller.abort();
        if (record.recorder?.state === "recording") record.recorder.stop();
        release(record);
      }
    },
    [],
  );
  async function start() {
    if (active.current || !supported) return;
    const record: Recording = { controller: new AbortController() };
    active.current = record;
    setStage("opening");
    const { signal } = record.controller;
    try {
      const format = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(
        (item) => MediaRecorder.isTypeSupported(item),
      );
      if (!format)
        throw Error("Este navegador no admite dictado en WebM o M4A.");
      record.stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      if (signal.aborted) {
        release(record);
        return;
      }
      const recorder = new MediaRecorder(record.stream, {
        mimeType: format,
        audioBitsPerSecond: 32000,
      });
      record.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (!signal.aborted) {
          cancel();
          onError(Error("El micrófono dejó de grabar. Vuelve a intentarlo."));
        }
      };
      recorder.onstop = () => {
        release(record);
        if (signal.aborted) return;
        setStage("processing");
        void (async () => {
          const blob = new Blob(chunks);
          if (!blob.size || blob.size > 1_000_000)
            throw Error(
              "Dicta una instrucción más corta y vuelve a intentarlo.",
            );
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i += 16384)
            binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
          const { data } = await request<{ text: string }>(
            "/api/voice/transcribe",
            {
              method: "POST",
              signal,
              timeoutMs: 55000,
              body: {
                source: "assistant",
                format: format.startsWith("audio/mp4") ? "m4a" : "webm",
                base64: btoa(binary),
              },
            },
          );
          if (!signal.aborted) onText(data.text);
        })()
          .catch((error) => {
            if (!signal.aborted) onError(error);
          })
          .finally(() => {
            if (active.current === record) cancel();
          });
      };
      recorder.start();
      setStage("listening");
      record.timer = setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 45000);
    } catch (error) {
      if (!signal.aborted) {
        cancel();
        onError(
          error instanceof DOMException
            ? Error(
                "No se pudo abrir el micrófono. Revisa el permiso del navegador.",
              )
            : error,
        );
      }
    }
  }
  return {
    supported,
    stage,
    start,
    stop: () => {
      if (active.current?.recorder?.state === "recording")
        active.current.recorder.stop();
    },
    cancel,
  };
}
