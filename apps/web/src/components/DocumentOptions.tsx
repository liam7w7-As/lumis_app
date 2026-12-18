export type DocOptions = {
  notes: string;
  showNotes: boolean;
  includeSignature: boolean;
  includeSeal: boolean;
};
export const blankOptions = (): DocOptions => ({
  notes: "",
  showNotes: false,
  includeSignature: false,
  includeSeal: false,
});
export function DocumentOptions({
  value,
  onChange,
  disabled,
  noteDisabled,
  kind,
}: {
  value: DocOptions;
  onChange(value: DocOptions): void;
  disabled: boolean;
  noteDisabled?: boolean;
  kind: "quote" | "sale";
}) {
  return (
    <section
      className="document-options"
      aria-label="Adicionales del documento"
    >
      {(
        [
          ["showNotes", "Notas adicionales"],
          ["includeSignature", "Pie de firma"],
          ["includeSeal", "Incluir sello"],
        ] as const
      ).map(([key, label]) => (
        <label className="check-row" key={key}>
          <span>{label}</span>
          <input
            type="checkbox"
            disabled={disabled}
            checked={value[key]}
            onChange={(e) => onChange({ ...value, [key]: e.target.checked })}
          />
        </label>
      ))}
      {value.showNotes && (
        <label className="inline-field">
          Texto de las notas
          <textarea
            rows={4}
            maxLength={kind === "quote" ? 1000 : 10000}
            disabled={disabled || noteDisabled}
            value={value.notes}
            onChange={(e) => onChange({ ...value, notes: e.target.value })}
          />
        </label>
      )}
    </section>
  );
}
