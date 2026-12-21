import type { ComponentProps, ReactNode } from "react";
import { useRef, useState } from "react";
import { Modal, errorMessage, useFeedback } from "../Feedback";
import { createMutationKeys } from "../../lib/commerce";
import { useVoiceField } from '../voice/ReceptionVoice';

export const newId = () => crypto.randomUUID();
export function Field({
  label,
  ...props
}: ComponentProps<"input"> & { label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const voice = useVoiceField(label, props, ref);
  return (
    <label className="inline-field catalog-field">
      {label}
      <input aria-label={label} {...props} ref={ref} {...voice} onFocus={event => { props.onFocus?.(event); voice.onFocus?.(); }} />
    </label>
  );
}
export function Select({
  label,
  children,
  ...props
}: ComponentProps<"select"> & { label: string; children: ReactNode }) {
  return (
    <label className="inline-field catalog-field">
      {label}
      <select aria-label={label} {...props}>
        {children}
      </select>
    </label>
  );
}
export function Area({
  label,
  ...props
}: ComponentProps<"textarea"> & { label: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const voice = useVoiceField(label, props, ref);
  return (
    <label className="inline-field catalog-field">
      {label}
      <textarea aria-label={label} rows={3} {...props} ref={ref} {...voice} onFocus={event => { props.onFocus?.(event); voice.onFocus?.(); }} />
    </label>
  );
}
export function FileButton({
  label,
  accept,
  multiple,
  disabled,
  onFiles,
}: {
  label: string;
  accept: string;
  multiple?: boolean;
  disabled?: boolean;
  onFiles(files: File[]): void;
}) {
  return (
    <label className="button secondary receipt-picker">
      {label}
      <input
        type="file"
        aria-label={label}
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </label>
  );
}
export function useJob() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const feedback = useFeedback();
  async function run(job: () => Promise<void>, title?: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await job();
      if (title)
        feedback.show({
          title,
          message: "El cambio está disponible en tu empresa.",
          tone: "success",
        });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
export function useOperationId() {
  const [keys] = useState(createMutationKeys);
  return (body: unknown) => keys.get("catalog-operation", body);
}
export function JobError({ message }: { message: string }) {
  return message ? (
    <p role="alert" className="field-error">
      {message}
    </p>
  ) : null;
}
export function FormModal({
  title,
  label = "Guardar",
  onClose,
  job,
  onSubmit,
  children,
}: {
  title: string;
  label?: string;
  onClose(): void;
  job: ReturnType<typeof useJob>;
  onSubmit(): void;
  children: ReactNode;
}) {
  return (
    <Modal title={title} busy={job.busy} onClose={onClose}>
      <form
        className="catalog-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <fieldset disabled={job.busy}>{children}</fieldset>
        <JobError message={job.error} />
        <button className="button primary large" disabled={job.busy}>
          {job.busy ? "Guardando…" : label}
        </button>
      </form>
    </Modal>
  );
}
