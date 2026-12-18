import { useState } from "react";
import type {
  CatalogSupplier,
  CatalogSupplierInput,
  SupplierCatalog,
  SupplierCatalogItem,
  SupplierCatalogOperation,
  SupplierCatalogSnapshot,
} from "../../../../api/src/contracts/supplierCatalog";
import {
  catalogItemInput,
  buildCatalogPricing,
  pricingRuleFromInput,
} from "../../../../mobile/src/supplierCatalog/pricing/model";
import { useWorkspace } from "../../context/WorkspaceContext";
import { money } from "../../lib/commerce";
import {
  Field,
  Select,
  Area,
  FormModal,
  useJob,
  newId,
  useOperationId,
} from "./Fields";
import {
  IMPORT_FIELDS,
  parseImportPrice,
} from "../../../../mobile/src/supplierCatalog/import/model";

export type ApplySupplier = (
  operation: SupplierCatalogOperation,
) => Promise<void>;
export function SupplierForm({
  supplier,
  apply,
  onClose,
}: {
  supplier?: CatalogSupplier;
  apply: ApplySupplier;
  onClose(): void;
}) {
  const [value, setValue] = useState<CatalogSupplierInput>(() =>
    supplier
      ? {
          id: supplier.id,
          name: supplier.name,
          contact: supplier.contact,
          phone: supplier.phone,
          email: supplier.email,
          notes: supplier.notes,
        }
      : { id: newId(), name: "", contact: "", phone: "", email: "", notes: "" },
  );
  const job = useJob(),
    operationId = useOperationId();
  return (
    <FormModal
      title={supplier ? "Editar proveedor" : "Nuevo proveedor"}
      job={job}
      onClose={onClose}
      onSubmit={() =>
        void job.run(async () => {
          const change = {
            kind: "save-supplier" as const,
            expectedVersion: supplier?.version ?? 0,
            supplier: value,
          };
          await apply({ ...change, id: operationId(change) });
          onClose();
        }, "Proveedor guardado")
      }
    >
      <div className="catalog-fields">
        {(
          [
            ["name", "Nombre del proveedor", 150],
            ["contact", "Contacto", 120],
            ["phone", "Teléfono", 50],
            ["email", "Correo", 190],
          ] as const
        ).map(([key, label, maxLength]) => (
          <Field
            key={key}
            label={label}
            maxLength={maxLength}
            type={key === "email" ? "email" : "text"}
            required={key === "name"}
            value={value[key]}
            onChange={(e) => setValue({ ...value, [key]: e.target.value })}
          />
        ))}
      </div>
      <Area
        label="Notas"
        maxLength={1000}
        value={value.notes}
        onChange={(e) => setValue({ ...value, notes: e.target.value })}
      />
    </FormModal>
  );
}
export function SupplierCatalogForm({
  catalog,
  supplierId,
  snapshot,
  apply,
  onClose,
  onSaved,
}: {
  catalog?: SupplierCatalog;
  supplierId: string;
  snapshot: SupplierCatalogSnapshot;
  apply: ApplySupplier;
  onClose(): void;
  onSaved(id: string): void;
}) {
  const { business } = useWorkspace(),
    job = useJob(),
    operationId = useOperationId();
  const [id] = useState(() => catalog?.id ?? newId()),
    [supplier, setSupplier] = useState(catalog?.supplierId ?? supplierId),
    [name, setName] = useState(catalog?.name ?? ""),
    [currency, setCurrency] = useState(
      catalog?.currency ?? business?.moneda ?? "Bs.",
    );
  return (
    <FormModal
      title={catalog ? "Editar catálogo" : "Nuevo catálogo"}
      job={job}
      onClose={onClose}
      onSubmit={() =>
        void job.run(async () => {
          const change = {
            kind: "save-catalog" as const,
            expectedVersion: catalog?.version ?? 0,
            catalog: {
              id,
              supplierId: supplier,
              name,
              currency,
              source: catalog?.source ?? "manual",
              sourceName: catalog?.sourceName ?? "",
            },
          };
          await apply({ ...change, id: operationId(change) });
          onSaved(id);
        }, "Catálogo guardado")
      }
    >
      <Select
        label="Proveedor"
        required
        value={supplier}
        onChange={(e) => setSupplier(e.target.value)}
      >
        <option value="">Seleccionar</option>
        {snapshot.suppliers.map((row) => (
          <option key={row.id} value={row.id}>
            {row.name}
          </option>
        ))}
      </Select>
      <Field
        label="Nombre del catálogo"
        required
        maxLength={150}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Field
        label="Moneda"
        required
        maxLength={10}
        value={currency}
        onChange={(e) => setCurrency(e.target.value)}
      />
    </FormModal>
  );
}
export function SupplierItemForm({
  catalog,
  item,
  apply,
  onClose,
}: {
  catalog: SupplierCatalog;
  item?: SupplierCatalogItem;
  apply: ApplySupplier;
  onClose(): void;
}) {
  const job = useJob(),
    operationId = useOperationId();
  const [draft, setDraft] = useState(() =>
    item
      ? catalogItemInput(item)
      : {
          id: newId(),
          catalogId: catalog.id,
          name: "",
          sku: "",
          description: "",
          unit: "Unidad",
          brand: "",
          origin: "",
          supplierPrice: null,
          salePrice: null,
          active: true,
          pricingRule: null,
        },
  );
  const [cost, setCost] = useState(item?.supplierPrice?.toString() ?? ""),
    [price, setPrice] = useState(item?.salePrice?.toString() ?? "");
  return (
    <FormModal
      title={item ? "Editar artículo" : "Añadir artículo"}
      job={job}
      onClose={onClose}
      onSubmit={() =>
        void job.run(async () => {
          const value = {
            ...draft,
            supplierPrice: parseImportPrice(cost),
            salePrice: parseImportPrice(price),
          };
          if (value.salePrice !== item?.salePrice) value.pricingRule = null;
          const change = {
            kind: "save-items" as const,
            expectedVersion: catalog.version,
            catalogId: catalog.id,
            items: [value],
          };
          await apply({ ...change, id: operationId(change) });
          onClose();
        }, "Artículo guardado")
      }
    >
      <div className="catalog-fields">
        {IMPORT_FIELDS.filter(
          ([key]) => key !== "supplierPrice" && key !== "salePrice",
        ).map(([key, label]) => {
          if (key === "supplierPrice" || key === "salePrice") return null;
          const props = {
            label,
            value: draft[key],
            onChange: (e: { target: { value: string } }) =>
              setDraft({ ...draft, [key]: e.target.value }),
          };
          return key === "description" ? (
            <Area key={key} {...props} />
          ) : (
            <Field
              key={key}
              {...props}
              required={key === "name" || key === "unit"}
            />
          );
        })}
        <Field
          label="Precio del proveedor"
          inputMode="decimal"
          value={cost}
          onChange={(e) => setCost(e.target.value)}
        />
        <Field
          label="Precio de venta"
          inputMode="decimal"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
      </div>
      <label className="check-row">
        Disponible
        <input
          type="checkbox"
          checked={draft.active !== false}
          onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
        />
      </label>
    </FormModal>
  );
}
export function PricingForm({
  catalog,
  items,
  apply,
  onClose,
}: {
  catalog: SupplierCatalog;
  items: SupplierCatalogItem[];
  apply: ApplySupplier;
  onClose(): void;
}) {
  const job = useJob(),
    operationId = useOperationId();
  const [mode, setMode] = useState<"margin" | "markup">("markup"),
    [rounding, setRounding] = useState<"cent" | "unit">("cent"),
    [percent, setPercent] = useState("");
  const [selected, setSelected] = useState(
    () => new Set(items.map((item) => item.id)),
  );
  let preview: ReturnType<typeof buildCatalogPricing> | null = null;
  try {
    preview = buildCatalogPricing(
      items,
      selected,
      pricingRuleFromInput(mode, percent, rounding),
    );
  } catch {
    /* Allow incomplete percentages while editing. */
  }
  return (
    <FormModal
      title="Precios del catálogo"
      job={job}
      onClose={onClose}
      label="Aplicar precios"
      onSubmit={() =>
        void job.run(async () => {
          const review = buildCatalogPricing(
            items,
            selected,
            pricingRuleFromInput(mode, percent, rounding),
          );
          if (review.errors)
            throw Error("Hay precios que superan el valor permitido.");
          if (!review.changes.length)
            throw Error(
              "Selecciona artículos con costo y una regla que cambie sus precios.",
            );
          const change = {
            kind: "save-items" as const,
            catalogId: catalog.id,
            expectedVersion: catalog.version,
            items: review.changes,
          };
          await apply({ ...change, id: operationId(change) });
          onClose();
        }, "Precios actualizados")
      }
    >
      <div className="catalog-fields">
        <Select
          label="Regla"
          value={mode}
          onChange={(e) =>
            setMode(e.target.value === "margin" ? "margin" : "markup")
          }
        >
          <option value="markup">Recargo sobre costo</option>
          <option value="margin">Margen sobre venta</option>
        </Select>
        <Field
          label="Porcentaje"
          inputMode="decimal"
          required
          value={percent}
          onChange={(e) => setPercent(e.target.value)}
        />
        <Select
          label="Redondear"
          value={rounding}
          onChange={(e) =>
            setRounding(e.target.value === "unit" ? "unit" : "cent")
          }
        >
          <option value="cent">Al centavo</option>
          <option value="unit">A la unidad</option>
        </Select>
      </div>
      <button
        type="button"
        className="text-button"
        onClick={() =>
          setSelected(
            selected.size ? new Set() : new Set(items.map((item) => item.id)),
          )
        }
      >
        {selected.size ? "Deseleccionar todos" : "Seleccionar todos"}
      </button>
      {items.map((item) => {
        const price = preview?.preview.get(item.id);
        return (
          <label className="check-row catalog-price-row" key={item.id}>
            <span>
              <strong>{item.name}</strong>
              <small>
                {item.supplierPrice == null
                  ? "Sin costo"
                  : money(item.supplierPrice, catalog.currency)}
                {price?.price != null
                  ? " → " + money(price.price, catalog.currency)
                  : ""}
              </small>
              {price?.margin != null && (
                <small>Margen {price.margin.toFixed(2)} %</small>
              )}
              {price?.error && (
                <small className="field-error">{price.error}</small>
              )}
            </span>
            <input
              type="checkbox"
              checked={selected.has(item.id)}
              onChange={() =>
                setSelected((previous) => {
                  const next = new Set(previous);
                  if (next.has(item.id)) next.delete(item.id);
                  else next.add(item.id);
                  return next;
                })
              }
            />
          </label>
        );
      })}
    </FormModal>
  );
}
