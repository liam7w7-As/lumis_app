import { useState } from "react";
import {
  assistantInventoryLabels,
  assistantInventorySources,
} from "../../../../api/src/contracts/assistantInventory";
import {
  IMPORT_REPLACE_FIELDS,
  type AssistantImportIntent,
  type AssistantImportReview,
  type ImportDecision,
  type ImportReplaceField,
} from "../../../../api/src/contracts/assistantImport";
import type { SupplierCatalog } from "../../../../api/src/contracts/supplierCatalog";
import { Field, Select } from "../catalog/Fields";
import { money } from "../../lib/commerce";

const labels = {
  name: "Nombre",
  sku: "Código",
  description: "Descripción",
  unit: "Unidad",
  brand: "Marca",
  origin: "Procedencia",
  cost: "Costo",
  salePrice: "Precio de venta",
  photo: "Foto",
};
type ImportRow = AssistantImportReview["rows"][number];

function ReviewRow({
  row,
  disabled,
  currency,
  change,
}: {
  row: ImportRow;
  disabled: boolean;
  currency: string;
  change(intent: AssistantImportIntent): void;
}) {
  const [decision, setDecision] = useState(row.decision);
  const [match, setMatch] = useState(
    row.matchId ?? (row.candidates.length === 1 ? row.candidates[0].id : ""),
  );
  const [replace, setReplace] = useState<ImportReplaceField[]>(
    row.replaceFields,
  );
  const [editing, setEditing] = useState(false);
  const [fields, setFields] = useState({
    name: row.name,
    sku: row.sku,
    unit: row.unit,
    quantity: String(row.quantity ?? ""),
    cost: String(row.cost ?? ""),
    salePrice: String(row.salePrice ?? ""),
  });
  const number = (value: string) =>
    value.trim() ? Number(value.replace(",", ".")) : null;
  return (
    <details className="assistant-item">
      <summary>
        {row.name || "Producto sin nombre"}
        {row.sku ? " · " + row.sku : ""}
        {row.hasPhoto ? " · Con foto" : ""}
      </summary>
      <fieldset disabled={disabled}>
        <p className="small muted">
          {row.quantity == null ? "" : "Cantidad: " + row.quantity + " · "}
          {row.cost == null ? "Sin costo" : money(row.cost, currency)}
          {row.salePrice == null
            ? ""
            : " · Venta " + money(row.salePrice, currency)}
        </p>
        {row.issues.map((issue) => (
          <p key={issue} className="field-error small">
            {issue}
          </p>
        ))}
        <label className="check-row">
          Incluir producto{" "}
          <input
            type="checkbox"
            checked={!row.excluded}
            onChange={(event) =>
              change({
                selector: { ids: [row.id] },
                row: { excluded: !event.target.checked },
              })
            }
          />
        </label>
        {!editing && (
          <button
            type="button"
            className="button secondary"
            onClick={() => setEditing(true)}
          >
            Editar datos leídos
          </button>
        )}
        {editing && (
          <>
            <div className="catalog-fields">
              <Field
                label="Nombre"
                maxLength={150}
                value={fields.name}
                onChange={(event) =>
                  setFields({ ...fields, name: event.target.value })
                }
              />
              <Field
                label="Código"
                maxLength={80}
                value={fields.sku}
                onChange={(event) =>
                  setFields({ ...fields, sku: event.target.value })
                }
              />
              <Field
                label="Unidad"
                maxLength={20}
                value={fields.unit}
                onChange={(event) =>
                  setFields({ ...fields, unit: event.target.value })
                }
              />
              {(["quantity", "cost", "salePrice"] as const).map((key) => (
                <Field
                  key={key}
                  label={key === "quantity" ? "Cantidad" : labels[key]}
                  type="number"
                  min="0"
                  max={key === "quantity" ? "999999999.999" : "9999999999.99"}
                  step={key === "quantity" ? "0.001" : "0.01"}
                  value={fields[key]}
                  onChange={(event) =>
                    setFields({ ...fields, [key]: event.target.value })
                  }
                />
              ))}
            </div>
            <div className="assistant-pills">
              <button
                type="button"
                className="button secondary"
                onClick={() => setEditing(false)}
              >
                Cerrar edición
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={() =>
                  change({
                    selector: { ids: [row.id] },
                    row: {
                      ...fields,
                      quantity: number(fields.quantity),
                      cost: number(fields.cost),
                      salePrice: number(fields.salePrice),
                    },
                  })
                }
              >
                Actualizar fila
              </button>
            </div>
          </>
        )}
        {(row.candidates.length > 0 || row.repeatedWith) && (
          <>
            <Select
              label="Producto repetido"
              value={decision}
              onChange={(event) =>
                setDecision(event.target.value as ImportDecision)
              }
            >
              <option value="ask">Por decidir</option>
              <option value="keep">Conservar el existente</option>
              <option value="update">Reemplazar datos elegidos</option>
              <option value="new">Crear como nuevo</option>
            </Select>
            {row.candidates.length > 1 &&
              (decision === "keep" || decision === "update") && (
                <Select
                  label="Coincidencia"
                  value={match}
                  onChange={(event) => setMatch(event.target.value)}
                >
                  <option value="">Elige un producto</option>
                  {row.candidates.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </option>
                  ))}
                </Select>
              )}
            {decision === "update" && (
              <div className="assistant-pills">
                {IMPORT_REPLACE_FIELDS.filter(
                  (key) => key !== "photo" || row.hasPhoto,
                ).map((key) => (
                  <label className="assistant-chip" key={key}>
                    <input
                      type="checkbox"
                      checked={replace.includes(key)}
                      onChange={(event) =>
                        setReplace(
                          event.target.checked
                            ? [...replace, key]
                            : replace.filter((item) => item !== key),
                        )
                      }
                    />
                    {labels[key]}
                  </label>
                ))}
              </div>
            )}
            <button
              type="button"
              className="button secondary"
              disabled={decision === "update" && (!match || !replace.length)}
              onClick={() =>
                change({
                  selector: { ids: [row.id] },
                  decision,
                  matchId: match || null,
                  replaceFields: replace,
                })
              }
            >
              Aplicar decisión
            </button>
          </>
        )}
      </fieldset>
    </details>
  );
}

export function ImportCard({
  review,
  catalogs,
  disabled,
  pending,
  onPatch,
  onPage,
  onContinue,
  onReadOriginal,
  onSave,
  onOpenCatalog,
}: {
  review: AssistantImportReview;
  catalogs: SupplierCatalog[];
  disabled: boolean;
  pending: boolean;
  onPatch(intent: AssistantImportIntent): void;
  onPage(page: number): void;
  onContinue(): void;
  onReadOriginal(): void;
  onSave(): void;
  onOpenCatalog(id: string): void;
}) {
  const [settings, setSettings] = useState(review.settings);
  const [rule, setRule] = useState<"" | "markup" | "margin">(
    review.settings.pricing?.mode ?? "",
  );
  const [percent, setPercent] = useState(
    String(review.settings.pricing?.percent ?? ""),
  );
  const dirty =
    JSON.stringify(settings) !== JSON.stringify(review.settings) ||
    rule !== (review.settings.pricing?.mode ?? "") ||
    percent !== String(review.settings.pricing?.percent ?? "");
  const canApply =
    !rule ||
    (percent.trim() &&
      Number.isFinite(Number(percent)) &&
      Number(percent) >= 0 &&
      (rule === "margin" ? Number(percent) < 100 : Number(percent) <= 9999.99));
  if (review.saved)
    return (
      <section className="assistant-card">
        <strong>Importación guardada</strong>
        <p>
          {review.saved.created} nuevos · {review.saved.updated} actualizados ·{" "}
          {review.saved.kept} conservados
          {review.saved.lots ? " · " + review.saved.lots + " lotes" : ""}
        </p>
        {review.saved.catalogId && (
          <button
            type="button"
            className="button secondary"
            onClick={() => onOpenCatalog(review.saved!.catalogId!)}
          >
            Abrir catálogo y exportar PDF
          </button>
        )}
      </section>
    );
  return (
    <section className="assistant-card">
      <strong>
        {review.mode === "purchase" ? "Compras" : "Mi catálogo"} ·{" "}
        {review.total} productos
      </strong>
      <p className="muted small">
        {review.sourceName} · {review.photos} fotos · {review.duplicateCount}{" "}
        posibles repetidos
      </p>
      {!review.complete && (
        <div className="assistant-pills">
          <button
            type="button"
            disabled={disabled}
            className="button secondary"
            onClick={onContinue}
          >
            Continuar lectura
          </button>
          <button
            type="button"
            disabled={disabled}
            className="button secondary"
            onClick={onReadOriginal}
          >
            Elegir archivo original
          </button>
          {review.total > 0 && (
            <button
              type="button"
              disabled={disabled}
              className="button secondary"
              onClick={() => onPatch({ finishPartial: true })}
            >
              Revisar lo leído
            </button>
          )}
        </div>
      )}
      {review.complete && (
        <p className="small" role="status">
          {review.partial
            ? "Revisión de las páginas leídas"
            : "Lectura completada"}
        </p>
      )}
      {review.total > 0 && (
        <fieldset disabled={disabled || pending}>
          <Select
            label="¿Dónde quieres registrar estos productos?"
            value={settings.destination ?? ""}
            onChange={(event) => {
              setSettings({
                ...settings,
                catalogId: null,
                destination: (event.target.value ||
                  null) as typeof settings.destination,
              });
            }}
          >
            <option value="">Elige el listado</option>
            {assistantInventorySources.map((source) => (
              <option key={source} value={source}>
                {assistantInventoryLabels[source]}
              </option>
            ))}
          </Select>
          {settings.destination && settings.destination !== "articles" && (
            <Field
              label="Proveedor"
              maxLength={150}
              value={settings.supplierName}
              onChange={(event) =>
                setSettings({ ...settings, supplierName: event.target.value })
              }
            />
          )}
          {settings.destination === "supplier_catalog" && (
            <>
              <Select
                label="Catálogo"
                value={settings.catalogId ?? ""}
                onChange={(event) =>
                  setSettings({
                    ...settings,
                    catalogId: event.target.value || null,
                    catalogName:
                      catalogs.find((item) => item.id === event.target.value)
                        ?.name ?? settings.catalogName,
                  })
                }
              >
                <option value="">Crear catálogo nuevo</option>
                {catalogs.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
              {!settings.catalogId && (
                <Field
                  label="Nombre del catálogo"
                  maxLength={150}
                  value={settings.catalogName}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      catalogName: event.target.value,
                    })
                  }
                />
              )}
            </>
          )}
          {settings.destination === "reception" && (
            <div className="catalog-fields">
              <Field
                label="Categoría"
                maxLength={120}
                value={settings.categoryName}
                onChange={(event) =>
                  setSettings({ ...settings, categoryName: event.target.value })
                }
              />
              <Field
                label="Fecha de recepción"
                type="date"
                value={settings.receivedOn}
                onChange={(event) =>
                  setSettings({ ...settings, receivedOn: event.target.value })
                }
              />
            </div>
          )}
          {settings.destination && (
            <div className="catalog-fields">
              <Select
                label="Precios"
                value={rule}
                onChange={(event) => setRule(event.target.value as typeof rule)}
              >
                <option value="">Usar precios leídos</option>
                <option value="markup">Recargo sobre costo</option>
                <option value="margin">Margen sobre venta</option>
              </Select>
              {rule && (
                <Field
                  label="Porcentaje"
                  type="number"
                  step="0.01"
                  min="0"
                  value={percent}
                  onChange={(event) => setPercent(event.target.value)}
                />
              )}
            </div>
          )}
          <label className="check-row">
            Combinar repetidos dentro del archivo{" "}
            <input
              type="checkbox"
              checked={settings.mergeRepeated}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  mergeRepeated: event.target.checked,
                })
              }
            />
          </label>
          {dirty && (
            <button
              type="button"
              className="button secondary"
              disabled={!canApply}
              onClick={() =>
                onPatch({
                  settings: {
                    ...settings,
                    pricing: rule
                      ? {
                          mode: rule,
                          percent: Number(percent),
                          rounding: "cent",
                        }
                      : null,
                  },
                })
              }
            >
              Aplicar a la revisión
            </button>
          )}
        </fieldset>
      )}
      {review.rows.map((row) => (
        <ReviewRow
          key={row.id}
          row={row}
          currency={review.targetCurrency}
          disabled={disabled || pending || dirty}
          change={onPatch}
        />
      ))}
      {review.pageSize < review.total && (
        <div className="assistant-pills">
          <button
            className="button secondary"
            type="button"
            disabled={disabled || dirty || review.page <= 1}
            onClick={() => onPage(review.page - 1)}
          >
            Anterior
          </button>
          <span className="muted small">
            Página {review.page} de {Math.ceil(review.total / review.pageSize)}
          </span>
          <button
            className="button secondary"
            type="button"
            disabled={
              disabled || dirty || review.page * review.pageSize >= review.total
            }
            onClick={() => onPage(review.page + 1)}
          >
            Siguiente
          </button>
        </div>
      )}
      {review.complete &&
        review.settings.destination &&
        review.issues.slice(0, 5).map((issue) => (
          <p key={issue} className="small muted">
            {issue}
          </p>
        ))}
      {(review.ready || pending) && (
        <button
          className="button primary"
          type="button"
          disabled={disabled || dirty}
          onClick={onSave}
        >
          {pending ? "Verificar guardado" : "Confirmar guardado"}
        </button>
      )}
    </section>
  );
}
