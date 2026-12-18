import { useEffect, useRef, useState } from "react";
import type {
  SupplierCatalog,
  SupplierCatalogOperation,
  SupplierCatalogSnapshot,
} from "../../../../api/src/contracts/supplierCatalog";
import type { SupplierCatalogScanResult } from "../../../../api/src/contracts/supplierCatalogScan";
import {
  buildDraftRows,
  IMPORT_FIELDS,
  suggestHeader,
  suggestMapping,
  validateImportRows,
  type ImportDraft,
  type ImportMapping,
} from "../../../../mobile/src/supplierCatalog/import/model";
import type { ImportWorkbook } from "../../../../mobile/src/supplierCatalog/import/parser";
import {
  quickImportOperations,
  type QuickImportSource,
} from "../../../../mobile/src/supplierCatalog/import/quickImport";
import {
  compareCatalogUpdate,
  defaultUpdatePreferences,
  type UpdateLinks,
} from "../../../../mobile/src/supplierCatalog/updates/model";
import { useWorkspace } from "../../context/WorkspaceContext";
import { Modal } from "../Feedback";
import { preparePdf } from "../../lib/media";
import { WebApiError } from "../../lib/api";
import {
  base64Blob,
  catalogJpeg,
  type CatalogPdfReader,
} from "../../lib/catalogMedia";
import {
  Field,
  Select,
  Area,
  FileButton,
  JobError,
  useJob,
  newId,
  useOperationId,
} from "./Fields";
import type { ApplySupplier } from "./SupplierForms";

type ScanPage = {
  id: string;
  file?: File;
  reader?: CatalogPdfReader;
  page: number;
  name: string;
};
export function SupplierImport({
  mode,
  catalog,
  snapshot,
  apply,
  onClose,
  onSaved,
}: {
  mode: "file" | "scan";
  catalog?: SupplierCatalog;
  snapshot: SupplierCatalogSnapshot;
  apply: ApplySupplier;
  onClose(): void;
  onSaved(id: string): void;
}) {
  const { request, business, license, licenseStore } = useWorkspace();
  const upload = useJob(),
    reading = useJob(),
    save = useJob(),
    operationId = useOperationId();
  const [source, setSource] = useState<QuickImportSource | null>(null),
    [workbook, setWorkbook] = useState<ImportWorkbook | null>(null);
  const [sheetIndex, setSheetIndex] = useState(0),
    [header, setHeader] = useState(0),
    [mapping, setMapping] = useState<ImportMapping>({});
  const [rows, setRows] = useState<ImportDraft[]>([]),
    [pageIndex, setPageIndex] = useState(0),
    [step, setStep] = useState<"input" | "review" | "assign">("input");
  const [pdf, setPdf] = useState<{
      reader: CatalogPdfReader;
      name: string;
    } | null>(null),
    [from, setFrom] = useState(1),
    [to, setTo] = useState(1);
  const [pending, setPending] = useState<ScanPage[]>([]),
    [completed, setCompleted] = useState(0),
    [progress, setProgress] = useState(""),
    [warnings, setWarnings] = useState<string[]>([]);
  const [supplierId, setSupplierId] = useState(""),
    [supplierName, setSupplierName] = useState(""),
    [name, setName] = useState(""),
    [currency, setCurrency] = useState(business?.moneda ?? "Bs.");
  const [cursor] = useState(() => ({
    version: 1 as const,
    id: newId(),
    supplierId: newId(),
  }));
  const [links, setLinks] = useState<UpdateLinks>({}),
    [preferences, setPreferences] = useState(defaultUpdatePreferences);
  const [batch, setBatch] = useState<SupplierCatalogOperation[] | null>(null);
  const [applied, setApplied] = useState(0);
  const readers = useRef<CatalogPdfReader[]>([]),
    scanBytes = useRef(new Map<string, string>());
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const instance = new AbortController();
    controller.current = instance;
    const pdfReaders = readers.current;
    return () => {
      instance.abort();
      pdfReaders.forEach((reader) => reader.close());
    };
  }, []);
  const selectSheet = (
    book: ImportWorkbook,
    index: number,
    headerIndex = suggestHeader(book.sheets[index]),
  ) => {
    setSheetIndex(index);
    setHeader(headerIndex);
    setMapping(suggestMapping(book.sheets[index].rows[headerIndex] ?? []));
  };
  const attach = (files: File[]) =>
    void upload.run(async () => {
      if (mode === "file") {
        const file = files[0];
        if (file.size > 5_000_000)
          throw Error("Importa un archivo Excel o CSV de hasta 5 MB.");
        const { parseCatalogFile } = await import(
          "../../../../mobile/src/supplierCatalog/import/parser"
        );
        const book = parseCatalogFile(
          new Uint8Array(await file.arrayBuffer()),
          file.name,
        );
        if (!book.sheets.length) throw Error("No hay hojas para importar.");
        setWorkbook(book);
        selectSheet(book, 0);
        setSource({ type: book.type, name: file.name.slice(0, 255) });
        setName(file.name.replace(/\.[^.]+$/, "").slice(0, 150));
        setWarnings(book.warnings ?? []);
      } else {
        const images: ScanPage[] = [];
        for (const file of files) {
          if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
            const reader = await preparePdf(file, controller.current!.signal);
            readers.current.push(reader);
            setPdf({ reader, name: file.name });
            setFrom(1);
            setTo(
              Math.min(
                reader.pages,
                Math.max(1, license?.quotas.scans.remaining ?? reader.pages),
              ),
            );
          } else if (file.type.startsWith("image/"))
            images.push({ id: newId(), file, page: 1, name: file.name });
          else throw Error("Selecciona un PDF o una imagen.");
        }
        if (images.length) {
          setPending((previous) => [...previous, ...images]);
          setSource(
            (previous) =>
              previous ?? {
                type: "images",
                name: images[0].name.slice(0, 255),
              },
          );
        }
      }
    });
  const queuePages = () =>
    void upload.run(async () => {
      if (
        !pdf ||
        !Number.isInteger(from) ||
        !Number.isInteger(to) ||
        from < 1 ||
        to < from ||
        to > pdf.reader.pages
      )
        throw Error("Selecciona un rango de páginas válido.");
      if (to - from + 1 > 2000)
        throw Error("Selecciona hasta 2000 páginas por lote de lectura.");
      setPending((previous) => [
        ...previous,
        ...Array.from({ length: to - from + 1 }, (_, index) => ({
          id: newId(),
          reader: pdf.reader,
          page: from + index,
          name: pdf.name,
        })),
      ]);
      setSource({ type: "pdf", name: pdf.name.slice(0, 255) });
      setName(pdf.name.replace(/\.pdf$/i, "").slice(0, 150));
      setPdf(null);
    });
  const read = () =>
    void reading.run(async () => {
      let total = rows.length;
      for (let index = completed; index < pending.length; index++) {
        const entry = pending[index];
        setProgress(
          "Leyendo página " + (index + 1) + " de " + pending.length + "…",
        );
        let base64 = scanBytes.current.get(entry.id);
        if (!base64) {
          base64 = entry.file
            ? await catalogJpeg(entry.file, 2_000_000)
            : await catalogJpeg(
                base64Blob(await entry.reader!.render(entry.page)),
                2_000_000,
              );
          scanBytes.current.set(entry.id, base64);
        }
        const { data } = await request<SupplierCatalogScanResult>(
          "/api/catalog/scan",
          {
            method: "POST",
            body: { scanId: entry.id, catalogId: catalog?.id ?? null, base64 },
            timeoutMs: 100000,
            signal: controller.current?.signal,
          },
        );
        if (data.scan?.id !== entry.id || !Array.isArray(data.scan.items))
          throw Error("No se pudo leer esta página. Puedes reintentarla.");
        const additions = data.scan.items.map((item, i) => ({
          id: newId(),
          rowNumber: total + i + 1,
          included: true,
          values: Object.fromEntries(
            IMPORT_FIELDS.map(([key]) => [
              key,
              item[key] == null ? "" : String(item[key]),
            ]),
          ) as ImportDraft["values"],
        }));
        setRows((previous) => [...previous, ...additions]);
        total += additions.length;
        setWarnings((previous) => [...previous, ...data.scan.warnings]);
        if (data.scan.supplierName)
          setSupplierName((previous) => previous || data.scan.supplierName!);
        if (data.scan.currency) setCurrency(data.scan.currency);
        setCompleted(index + 1);
        scanBytes.current.delete(entry.id);
        void licenseStore.refresh();
        if (total >= 2000 && index + 1 < pending.length)
          throw Error(
            "Se alcanzó el límite de 2000 artículos por catálogo. Revisa los resultados y abre otro catálogo para las páginas restantes.",
          );
      }
      setProgress("Lectura completada");
      setStep("review");
    });
  const updateRow = (id: string, patch: Partial<ImportDraft>) =>
    setRows((previous) =>
      previous.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  const parsed = validateImportRows(
    rows,
    catalog?.id ?? cursor.id,
    "auto",
    [],
    { preserveEmptyUnit: !!catalog },
  );
  const plan =
    catalog && step === "assign"
      ? compareCatalogUpdate(
          catalog.id,
          parsed.items,
          snapshot.items,
          links,
          preferences,
        )
      : null;
  const accept = () =>
    void save.run(
      async () => {
        if (parsed.issues.length)
          throw Error(
            "Fila " +
              parsed.issues[0].rowNumber +
              ": " +
              parsed.issues[0].message,
          );
        if (!parsed.items.length || parsed.items.length > 2000 || !source)
          throw Error("Selecciona entre 1 y 2000 artículos para guardar.");
        if (step === "review") {
          setStep("assign");
          return;
        }
        let operations = batch;
        if (!operations) {
          if (catalog && plan) {
            if (plan.issues.length || plan.counts.unresolved)
              throw Error(
                plan.issues[0]?.message ??
                  "Confirma los artículos que coinciden con la lista anterior.",
              );
            const change = {
              kind: "update-list" as const,
              expectedVersion: catalog.version,
              catalogId: catalog.id,
              items: plan.items,
              inactiveItemIds: plan.inactiveItemIds,
              source,
            };
            operations = [{ ...change, id: operationId(change) }];
          } else {
            operations = quickImportOperations({
              cursor,
              supplierId: supplierId || null,
              supplierName,
              name,
              currency,
              suppliers: snapshot.suppliers,
              items: parsed.items,
              source,
              id: newId,
            });
          }
          setBatch(operations);
        }
        let completedOperations = applied;
        try {
          while (completedOperations < operations.length) {
            await apply(operations[completedOperations]);
            completedOperations++;
            setApplied(completedOperations);
          }
        } catch (cause) {
          if (
            !completedOperations &&
            cause instanceof WebApiError &&
            [400, 409, 413, 422].includes(cause.status)
          ) {
            setBatch(null);
          }
          throw cause;
        }
        onSaved(catalog?.id ?? cursor.id);
      },
      step === "assign" ? "Catálogo guardado" : undefined,
    );
  const activeSheet = workbook?.sheets[sheetIndex];
  const first = pageIndex * 30;
  const busy = upload.busy || reading.busy || save.busy;
  return (
    <Modal
      title={
        step === "assign"
          ? catalog
            ? "Comparar lista nueva"
            : "Guardar catálogo"
          : catalog
            ? "Actualizar lista"
            : "Nuevo catálogo"
      }
      onClose={onClose}
      busy={busy}
      footer={
        step === "input" ? undefined : (
          <>
            {!batch && (
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => setStep(step === "assign" ? "review" : "input")}
              >
                Volver
              </button>
            )}
            <button className="button primary" disabled={busy} onClick={accept}>
              {save.busy
                ? "Guardando…"
                : batch
                  ? "Reintentar guardado"
                  : step === "review"
                    ? "Continuar"
                    : "Guardar catálogo"}
            </button>
          </>
        )
      }
    >
      {step === "input" &&
        (mode === "file" ? (
          <>
            <FileButton
              label={upload.busy ? "Abriendo archivo…" : "Importar Excel o CSV"}
              accept=".csv,.xlsx"
              disabled={busy}
              onFiles={attach}
            />
            {activeSheet && workbook && (
              <>
                <div className="catalog-fields">
                  <Select
                    label="Hoja"
                    value={sheetIndex}
                    onChange={(e) =>
                      selectSheet(workbook, Number(e.target.value))
                    }
                  >
                    {workbook.sheets.map((sheet, i) => (
                      <option key={sheet.id} value={i}>
                        {sheet.name}
                      </option>
                    ))}
                  </Select>
                  <Field
                    label="Fila de encabezados"
                    type="number"
                    min="1"
                    max={activeSheet.rows.length}
                    value={header + 1}
                    onChange={(e) => {
                      const index = Number(e.target.value) - 1;
                      if (index >= 0 && index < activeSheet.rows.length)
                        selectSheet(workbook, sheetIndex, index);
                    }}
                  />
                  {IMPORT_FIELDS.map(([field, label]) => (
                    <Select
                      label={label}
                      key={field}
                      value={mapping[field] ?? ""}
                      onChange={(e) =>
                        setMapping({
                          ...mapping,
                          [field]:
                            e.target.value === ""
                              ? undefined
                              : Number(e.target.value),
                        })
                      }
                    >
                      <option value="">Sin columna</option>
                      {activeSheet.rows[header]?.map((value, index) => (
                        <option key={index} value={index}>
                          {value || "Columna " + (index + 1)}
                        </option>
                      ))}
                    </Select>
                  ))}
                </div>
                <button
                  className="button primary"
                  disabled={mapping.name === undefined}
                  onClick={() => {
                    setRows(
                      buildDraftRows(activeSheet, header, mapping, () =>
                        newId(),
                      ),
                    );
                    setPageIndex(0);
                    setStep("review");
                  }}
                >
                  Revisar artículos
                </button>
              </>
            )}
          </>
        ) : (
          <>
            <p className="muted small">
              Cada página o foto usa un escaneo.{" "}
              {license?.quotas.scans.remaining ?? "Sin límite de"} disponibles.
            </p>
            <div className="catalog-toolbar">
              <FileButton
                label="PDF"
                accept="application/pdf,.pdf"
                onFiles={attach}
                disabled={busy}
              />
              <FileButton
                label="Galería"
                accept="image/*"
                multiple
                onFiles={attach}
                disabled={busy}
              />
            </div>
            {pdf && (
              <section className="settings-card">
                <strong>
                  {pdf.name} · {pdf.reader.pages} páginas
                </strong>
                <div className="catalog-fields">
                  <Field
                    label="Desde la página"
                    type="number"
                    min="1"
                    max={pdf.reader.pages}
                    value={from}
                    onChange={(e) => setFrom(Number(e.target.value))}
                  />
                  <Field
                    label="Hasta la página"
                    type="number"
                    min="1"
                    max={pdf.reader.pages}
                    value={to}
                    onChange={(e) => setTo(Number(e.target.value))}
                  />
                </div>
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={queuePages}
                >
                  Añadir páginas
                </button>
              </section>
            )}
            {!!pending.length && (
              <>
                <p role="status">
                  {reading.busy
                    ? progress
                    : completed + " de " + pending.length + " páginas leídas"}
                </p>
                <button
                  className="button primary"
                  disabled={
                    busy ||
                    completed >= pending.length ||
                    license?.quotas.scans.remaining === 0
                  }
                  onClick={read}
                >
                  {completed ? "Continuar lectura" : "Analizar páginas"}
                </button>
                {!!rows.length && (
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() => setStep("review")}
                  >
                    Revisar lo leído
                  </button>
                )}
              </>
            )}
          </>
        ))}
      {step === "review" && (
        <>
          <p>
            {rows.filter((row) => row.included).length} de {rows.length}{" "}
            artículos seleccionados
          </p>
          {rows.slice(first, first + 30).map((row) => (
            <details className="settings-card import-row" key={row.id}>
              <summary>
                {row.rowNumber}. {row.values.name || "Sin nombre"}{" "}
                {row.included ? "" : "· Excluido"}
              </summary>
              <label className="check-row">
                Incluir artículo
                <input
                  type="checkbox"
                  checked={row.included}
                  onChange={(e) =>
                    updateRow(row.id, { included: e.target.checked })
                  }
                />
              </label>
              <div className="catalog-fields">
                {IMPORT_FIELDS.map(([key, label]) => {
                  const props = {
                    label,
                    value: row.values[key],
                    onChange: (e: { target: { value: string } }) =>
                      updateRow(row.id, {
                        values: { ...row.values, [key]: e.target.value },
                      }),
                  };
                  return key === "description" ? (
                    <Area key={key} {...props} />
                  ) : (
                    <Field key={key} {...props} />
                  );
                })}
              </div>
              {parsed.issues
                .filter((issue) => issue.rowId === row.id)
                .map((issue) => (
                  <p className="field-error" key={issue.field}>
                    {issue.message}
                  </p>
                ))}
            </details>
          ))}
          {rows.length > 30 && (
            <div className="pagination">
              <button
                className="text-button"
                disabled={!pageIndex}
                onClick={() => setPageIndex(pageIndex - 1)}
              >
                Anterior
              </button>
              <span>
                {first + 1}–{Math.min(rows.length, first + 30)} de {rows.length}
              </span>
              <button
                className="text-button"
                disabled={first + 30 >= rows.length}
                onClick={() => setPageIndex(pageIndex + 1)}
              >
                Siguiente
              </button>
            </div>
          )}
        </>
      )}
      {step === "assign" && !catalog && (
        <fieldset disabled={!!batch}>
          <Select
            label="Proveedor"
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
          >
            <option value="">Registrar proveedor nuevo</option>
            {snapshot.suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
              </option>
            ))}
          </Select>
          {!supplierId && (
            <Field
              label="Nombre del proveedor"
              maxLength={150}
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
            />
          )}
          <Field
            label="Nombre del catálogo"
            maxLength={150}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Field
            label="Moneda"
            maxLength={10}
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
          />
        </fieldset>
      )}
      {step === "assign" && plan && (
        <fieldset disabled={!!batch}>
          <p>
            {plan.counts.new} nuevos · {plan.counts.changed} con cambios ·{" "}
            {plan.counts.same} iguales · {plan.counts.missing} ausentes
          </p>
          {(
            [
              ["preserveEmpty", "Conservar datos que falten en la lista nueva"],
              ["recalculate", "Recalcular con las reglas existentes"],
              ["markMissingInactive", "Marcar ausentes como no disponibles"],
            ] as const
          ).map(([key, label]) => (
            <label className="check-row" key={key}>
              {label}
              <input
                type="checkbox"
                checked={preferences[key]}
                onChange={(e) =>
                  setPreferences({ ...preferences, [key]: e.target.checked })
                }
              />
            </label>
          ))}
          {plan.rows
            .filter((row) => row.kind === "unresolved")
            .map((row) => (
              <Select
                key={row.incoming.id}
                label={"Coincidencia de " + row.incoming.name}
                value={links[row.incoming.id] ?? ""}
                onChange={(e) =>
                  setLinks({ ...links, [row.incoming.id]: e.target.value })
                }
              >
                <option value="">Confirmar coincidencia</option>
                <option value="new">Crear como nuevo</option>
                {row.candidates.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            ))}
          {plan.rows
            .filter((row) => row.changes.length)
            .slice(0, 50)
            .map((row) => (
              <details
                className="settings-card import-row"
                key={row.incoming.id}
              >
                <summary>{row.incoming.name}</summary>
                {row.changes.map((change) => (
                  <p className="small" key={change.field}>
                    {change.label}: {String(change.before ?? "—")} →{" "}
                    {String(change.after ?? "—")}
                  </p>
                ))}
              </details>
            ))}
        </fieldset>
      )}
      <JobError message={upload.error || reading.error || save.error} />
      {batch && save.error && applied > 0 && (
        <p className="muted small">
          Ya se guardaron {applied} de {batch.length} pasos del
          catálogo. Reintenta el guardado para continuar desde ese punto.
        </p>
      )}
      {warnings.slice(0, 8).map((warning, i) => (
        <p className="muted small" key={i}>
          {warning}
        </p>
      ))}
    </Modal>
  );
}
