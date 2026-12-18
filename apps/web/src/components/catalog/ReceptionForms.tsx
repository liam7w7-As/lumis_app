import { useEffect, useRef, useState } from "react";
import { calculateProductPpp } from "../../../../recepcion/src/lib/catalogTypes";
import type {
  CatalogLot,
  CatalogOperation,
  CatalogProduct,
  CatalogProductInput,
  CatalogSnapshot,
  CatalogSupplier,
} from "../../../../recepcion/src/lib/catalogTypes";
import {
  calculateProductionCost,
  type ProductionCostDraft,
} from "../../../../recepcion/src/lib/productionCost";
import {
  isReceptionSheet,
  sheetFormValues,
} from "../../../../recepcion/src/lib/catalogSheet";
import { productMeasurements } from "../../../../recepcion/src/lib/catalogUnits";
import { useWorkspace } from "../../context/WorkspaceContext";
import {
  base64Blob,
  catalogJpeg,
  jpegUrl,
  type CatalogPdfReader,
} from "../../lib/catalogMedia";
import { preparePdf } from "../../lib/media";
import { dateInput, money } from "../../lib/commerce";
import {
  Field,
  Select,
  Area,
  FileButton,
  FormModal,
  useJob,
  newId,
  useOperationId,
  JobError,
} from "./Fields";

export const receptionBase = "/api/modules/recepcion";
export type ApplyReception = (operation: CatalogOperation) => Promise<void>;
const blankSupplier = (): CatalogSupplier => ({
  id: newId(),
  name: "",
  phone: "",
  nit: "",
  address: "",
  contact: "",
});
const today = () => dateInput(new Date().toISOString());
const numeric = (value: string) => Number(value.replace(",", "."));
function SupplierFields({
  value,
  change,
}: {
  value: CatalogSupplier;
  change(value: CatalogSupplier): void;
}) {
  return (
    <div className="catalog-fields">
      {(
        [
          ["name", "Nombre del proveedor", 120],
          ["phone", "Teléfono", 50],
          ["nit", "NIT", 40],
          ["contact", "Contacto", 120],
          ["address", "Dirección", 250],
        ] as const
      ).map(([key, label, maxLength]) => (
        <Field
          key={key}
          label={label}
          value={value[key]}
          maxLength={maxLength}
          required={key === "name"}
          onChange={(event) => change({ ...value, [key]: event.target.value })}
        />
      ))}
    </div>
  );
}
function SupplierChoice({
  suppliers,
  choice,
  setChoice,
  supplier,
  setSupplier,
}: {
  suppliers: CatalogSupplier[];
  choice: string;
  setChoice(id: string): void;
  supplier: CatalogSupplier;
  setSupplier(value: CatalogSupplier): void;
}) {
  return (
    <>
      <Select
        label="Proveedor"
        value={choice}
        onChange={(event) => setChoice(event.target.value)}
      >
        <option value="">Nuevo proveedor</option>
        {suppliers.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </Select>
      {!choice && <SupplierFields value={supplier} change={setSupplier} />}
    </>
  );
}
export function ReceptionProductForm({
  snapshot,
  product,
  scanAvailable,
  apply,
  onClose,
  onSaved,
}: {
  snapshot: CatalogSnapshot;
  product?: CatalogProduct;
  scanAvailable: boolean;
  apply: ApplyReception;
  onClose(): void;
  onSaved(id: string): void;
}) {
  const { request, licenseStore } = useWorkspace();
  const job = useJob(),
    operationId = useOperationId();
  const [draft, setDraft] = useState<CatalogProductInput>(() => ({
    id: product?.id ?? newId(),
    name: product?.name ?? "",
    subtitle: product?.subtitle ?? "",
    description: product?.description ?? "",
    categoryId: product?.categoryId ?? snapshot.categories[0]?.id ?? "",
    unit: product?.unit ?? "Unidad",
    measurements: product ? productMeasurements(product) : [],
    finishes: product?.finishes ?? [],
    sizes: [],
    tones: product?.tones ?? [],
    salePrice: product?.salePrice ?? 0,
  }));
  const [salePrice, setSalePrice] = useState(String(draft.salePrice));
  const [category, setCategory] = useState<{ id: string; name: string }>({
    id: newId(),
    name: "",
  });
  const [supplier, setSupplier] = useState(blankSupplier),
    [choice, setChoice] = useState(snapshot.suppliers[0]?.id ?? "");
  const [lot, setLot] = useState({
    id: newId(),
    day: today(),
    quantity: "",
    cost: "",
  });
  const [createdOn, setCreatedOn] = useState(today);
  const [photos, setPhotos] = useState<string[]>([]),
    [cover, setCover] = useState(0),
    [photoChanged, setPhotoChanged] = useState(false);
  const [photoLoading, setPhotoLoading] = useState(
    !!product?.photoVersion && (product.photoCount ?? 1) > 0,
  );
  const [photoError, setPhotoError] = useState(""),
    [unresolved, setUnresolved] = useState<string[]>([]);
  const [tones, setTones] = useState(draft.tones.join(", "));
  const scan = useJob(),
    photoJob = useJob();
  const scanSource = useRef<AbortController | null>(null);
  const [sheetPdf, setSheetPdf] = useState<{
    key: string;
    reader: CatalogPdfReader;
  } | null>(null);
  const [sheetPage, setSheetPage] = useState("1");
  const scanKeys = useRef(new Map<string, string>());
  useEffect(() => () => scanSource.current?.abort(), []);
  const count = product?.photoCount ?? (product?.photoVersion ? 1 : 0);
  const id = product?.id,
    version = product?.photoVersion;
  useEffect(() => {
    if (!id || !version || !count) return;
    const controller = new AbortController();
    void Promise.all(
      Array.from({ length: count }, (_, index) =>
        request<{ base64: string; version: string }>(
          receptionBase + "/catalog/products/" + id + "/photo?index=" + index,
          { signal: controller.signal },
        ).then(({ data }) => {
          if (data.version !== version)
            throw Error("Las fotos cambiaron. Vuelve a abrir el producto.");
          return data.base64;
        }),
      ),
    )
      .then((values) => {
        if (!controller.signal.aborted) setPhotos(values);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setPhotoError(
            "No se pudo cargar la galería. Puedes guardar los demás datos sin cambiar las fotos.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setPhotoLoading(false);
      });
    return () => controller.abort();
  }, [request, id, version, count]);
  async function analyzeSheet(bytes: Blob, key: string, signal: AbortSignal) {
    const base64 = await catalogJpeg(bytes, 1_800_000);
    let scanId = scanKeys.current.get(key);
    if (!scanId) {
      scanId = newId();
      scanKeys.current.set(key, scanId);
    }
    const { data } = await request<{ sheet: unknown }>(
      receptionBase + "/scan",
      { method: "POST", body: { scanId, base64 }, timeoutMs: 95000, signal },
    );
    if (!isReceptionSheet(data.sheet))
      throw Error("No se pudo leer una ficha válida.");
    const values = sheetFormValues(
      data.sheet,
      snapshot.categories,
      snapshot.suppliers,
      newId,
    );
    setDraft((previous) => ({
      ...previous,
      name: values.name || previous.name,
      subtitle: values.subtitle || previous.subtitle,
      description: values.description || previous.description,
      unit: values.unit || previous.unit,
      measurements: values.measurements.length
        ? values.measurements.map((row) => ({
            ...row,
            value: Number(row.value),
          }))
        : previous.measurements,
      finishes: values.finishes.length ? values.finishes : previous.finishes,
      tones: values.tones.length ? values.tones : previous.tones,
      categoryId: values.category
        ? values.category.created
          ? ""
          : values.category.value.id
        : previous.categoryId,
    }));
    if (values.category?.created) setCategory(values.category.value);
    if (values.supplier) {
      setChoice(values.supplier.created ? "" : values.supplier.value.id);
      setSupplier(values.supplier.value);
    }
    if (values.salePrice) setSalePrice(values.salePrice);
    if (values.tones.length) setTones(values.tones.join(", "));
    setLot((previous) => ({
      ...previous,
      quantity: values.quantity || previous.quantity,
      cost: values.unitCost || previous.cost,
    }));
    setUnresolved(values.unresolved);
    void licenseStore.refresh();
  }
  function readSheet(file: File) {
    void scan.run(async () => {
      scanSource.current?.abort();
      const controller = new AbortController();
      scanSource.current = controller;
      setSheetPdf(null);
      const key = JSON.stringify([file.name, file.lastModified, file.size]);
      if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
        const reader = await preparePdf(file, controller.signal);
        setSheetPage("1");
        setSheetPdf({ key, reader });
      } else {
        await analyzeSheet(file, key, controller.signal);
      }
    });
  }
  function readSheetPage() {
    void scan.run(async () => {
      const page = Number(sheetPage);
      const controller = scanSource.current;
      if (
        !sheetPdf ||
        !controller ||
        !Number.isInteger(page) ||
        page < 1 ||
        page > sheetPdf.reader.pages
      )
        throw Error("Elige una página válida de la ficha.");
      const bytes = base64Blob(await sheetPdf.reader.render(page));
      await analyzeSheet(bytes, sheetPdf.key + ":" + page, controller.signal);
      controller.abort();
      setSheetPdf(null);
    });
  }
  const save = () =>
    void job.run(
      async () => {
        if (photoLoading || photoJob.busy || scan.busy)
          throw Error("Espera a que termine la preparación del producto.");
        const body: Omit<
          Extract<CatalogOperation, { kind: "save-product" }>,
          "id"
        > = {
          kind: "save-product",
          product: {
            ...draft,
            tones: tones
              .split(",")
              .map((tone) => tone.trim())
              .filter(Boolean),
            salePrice: numeric(salePrice),
            categoryId: draft.categoryId || category.id,
          },
          ...(!draft.categoryId ? { category } : {}),
        };
        if (!product && !photos.length)
          throw Error("Agrega una foto de portada para registrar el producto.");
        if ((!product || photoChanged) && photos.length) {
          body.photo = photos[cover];
          body.additionalPhotos = photos.filter((_, index) => index !== cover);
        }
        if (!product) {
          body.createdOn = createdOn;
          body.firstLot = {
            id: lot.id,
            productId: draft.id,
            supplierId: choice || supplier.id,
            receivedOn: lot.day,
            quantity: numeric(lot.quantity),
            unitCost: numeric(lot.cost),
            unit: draft.unit,
          };
          if (!choice) body.supplier = supplier;
        }
        await apply({ ...body, id: operationId(body) });
        onSaved(draft.id);
      },
      product ? "Producto actualizado" : "Producto registrado",
    );
  return (
    <FormModal
      title={product ? "Editar producto" : "Registrar producto"}
      onClose={onClose}
      job={job}
      onSubmit={save}
    >
      {!product && scanAvailable && (
        <FileButton
          label={scan.busy ? "Leyendo ficha…" : "Escanear ficha"}
          accept="image/*,application/pdf"
          disabled={scan.busy}
          onFiles={(files) => readSheet(files[0])}
        />
      )}
      {sheetPdf && (
        <div className="catalog-fields">
          <Field
            label={"Página de la ficha (1–" + sheetPdf.reader.pages + ")"}
            type="number"
            min="1"
            max={sheetPdf.reader.pages}
            value={sheetPage}
            disabled={scan.busy}
            onChange={(event) => setSheetPage(event.target.value)}
          />
          <button
            className="button secondary"
            type="button"
            disabled={scan.busy}
            onClick={readSheetPage}
          >
            {scan.busy ? "Leyendo ficha…" : "Leer página"}
          </button>
        </div>
      )}
      <JobError message={scan.error} />
      {!!unresolved.length && (
        <p className="muted">
          Elige el color de estos acabados: {unresolved.join(", ")}.
        </p>
      )}
      <Field
        label="Nombre del producto"
        required
        maxLength={120}
        value={draft.name}
        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
      />
      <Field
        label="Subtítulo"
        maxLength={160}
        value={draft.subtitle}
        onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })}
      />
      <Area
        label="Descripción"
        maxLength={3000}
        value={draft.description}
        onChange={(e) => setDraft({ ...draft, description: e.target.value })}
      />
      <div className="catalog-fields">
        <Select
          label="Categoría"
          value={draft.categoryId}
          onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}
        >
          <option value="">Nueva categoría</option>
          {snapshot.categories.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </Select>
        {!draft.categoryId && (
          <Field
            label="Nombre de la categoría"
            required
            maxLength={120}
            value={category.name}
            onChange={(e) => setCategory({ ...category, name: e.target.value })}
          />
        )}
        <Field
          label="Unidad de medida"
          list="reception-units"
          required
          maxLength={20}
          value={draft.unit}
          onChange={(e) => setDraft({ ...draft, unit: e.target.value })}
        />
        <datalist id="reception-units">
          {[
            ...new Set([
              "Unidad",
              "Caja",
              "Metro",
              "Kg",
              "Litro",
              ...(snapshot.units ?? []),
            ]),
          ].map((unit) => (
            <option key={unit} value={unit} />
          ))}
        </datalist>
        <Field
          label="Precio de venta"
          type="number"
          min="0"
          step=".01"
          required
          value={salePrice}
          onChange={(e) => setSalePrice(e.target.value)}
        />
      </div>
      <h3>Fotos</h3>
      {photoLoading && <p role="status">Cargando fotos…</p>}
      <JobError message={photoError || photoJob.error} />
      <div className="reception-gallery">
        {photos.map((photo, index) => (
          <div className="catalog-image-choice" key={index}>
            <img alt={"Foto " + (index + 1)} src={jpegUrl(photo)} />
            <button
              type="button"
              className="text-button"
              aria-pressed={cover === index}
              onClick={() => {
                setCover(index);
                setPhotoChanged(true);
              }}
            >
              {cover === index ? "Portada" : "Usar de portada"}
            </button>
            <button
              type="button"
              className="text-button danger"
              disabled={photos.length === 1}
              onClick={() => {
                setPhotos(photos.filter((_, position) => position !== index));
                setCover(
                  cover === index ? 0 : cover > index ? cover - 1 : cover,
                );
                setPhotoChanged(true);
              }}
            >
              Quitar foto
            </button>
          </div>
        ))}
      </div>
      <FileButton
        label={photoJob.busy ? "Preparando fotos…" : "Añadir fotos"}
        multiple
        accept="image/*"
        disabled={
          photoLoading || !!photoError || photoJob.busy || photos.length >= 6
        }
        onFiles={(files) =>
          void photoJob.run(async () => {
            if (photos.length + files.length > 6)
              throw Error("Puedes añadir hasta seis fotos.");
            setPhotos([
              ...photos,
              ...(await Promise.all(
                files.map((file) => catalogJpeg(file, 500000)),
              )),
            ]);
            setPhotoChanged(true);
          })
        }
      />
      <h3>Acabados</h3>
      {draft.finishes.map((finish, index) => (
        <div className="catalog-repeat" key={index}>
          <Field
            label="Nombre del acabado"
            value={finish.name}
            required
            maxLength={80}
            onChange={(e) =>
              setDraft({
                ...draft,
                finishes: draft.finishes.map((row, i) =>
                  i === index ? { ...row, name: e.target.value } : row,
                ),
              })
            }
          />
          <Field
            label="Color del acabado"
            type="color"
            value={finish.color}
            onChange={(e) =>
              setDraft({
                ...draft,
                finishes: draft.finishes.map((row, i) =>
                  i === index ? { ...row, color: e.target.value } : row,
                ),
              })
            }
          />
          <button
            type="button"
            className="text-button danger"
            onClick={() =>
              setDraft({
                ...draft,
                finishes: draft.finishes.filter((_, i) => i !== index),
              })
            }
          >
            Quitar
          </button>
        </div>
      ))}
      <button
        type="button"
        className="text-button"
        disabled={draft.finishes.length >= 30}
        onClick={() =>
          setDraft({
            ...draft,
            finishes: [...draft.finishes, { name: "", color: "#5842f4" }],
          })
        }
      >
        + Añadir acabado
      </button>
      <h3>Medidas y características</h3>
      {(draft.measurements ?? []).map((row, index) => (
        <div className="catalog-repeat" key={index}>
          <Field
            label="Característica"
            required
            maxLength={80}
            value={row.name}
            onChange={(e) =>
              setDraft({
                ...draft,
                measurements: draft.measurements?.map((item, i) =>
                  i === index ? { ...item, name: e.target.value } : item,
                ),
              })
            }
          />
          <Field
            label="Medida"
            required
            type="number"
            step=".001"
            value={row.value}
            onChange={(e) =>
              setDraft({
                ...draft,
                measurements: draft.measurements?.map((item, i) =>
                  i === index
                    ? { ...item, value: Number(e.target.value) }
                    : item,
                ),
              })
            }
          />
          <Field
            label="Unidad de la medida"
            required
            maxLength={20}
            value={row.unit}
            onChange={(e) =>
              setDraft({
                ...draft,
                measurements: draft.measurements?.map((item, i) =>
                  i === index ? { ...item, unit: e.target.value } : item,
                ),
              })
            }
          />
          <button
            type="button"
            className="text-button danger"
            onClick={() =>
              setDraft({
                ...draft,
                measurements: draft.measurements?.filter((_, i) => i !== index),
              })
            }
          >
            Quitar
          </button>
        </div>
      ))}
      <button
        type="button"
        className="text-button"
        disabled={(draft.measurements?.length ?? 0) >= 30}
        onClick={() =>
          setDraft({
            ...draft,
            measurements: [
              ...(draft.measurements ?? []),
              { name: "", value: 0, unit: "cm" },
            ],
          })
        }
      >
        + Añadir medida
      </button>
      <Field
        label="Tonos de luz (separados por comas)"
        value={tones}
        onChange={(e) => setTones(e.target.value)}
      />
      {!product && (
        <>
          <h3>Primer lote</h3>
          <div className="catalog-fields">
            <Field
              label="Fecha de registro"
              type="date"
              required
              value={createdOn}
              onChange={(e) => setCreatedOn(e.target.value)}
            />
            <Field
              label="Fecha de recepción"
              type="date"
              required
              value={lot.day}
              onChange={(e) => setLot({ ...lot, day: e.target.value })}
            />
            <Field
              label="Cantidad recibida"
              type="number"
              min=".001"
              step=".001"
              required
              value={lot.quantity}
              onChange={(e) => setLot({ ...lot, quantity: e.target.value })}
            />
            <Field
              label="Costo unitario"
              type="number"
              min="0"
              step=".01"
              required
              value={lot.cost}
              onChange={(e) => setLot({ ...lot, cost: e.target.value })}
            />
          </div>
          <SupplierChoice
            suppliers={snapshot.suppliers}
            choice={choice}
            setChoice={setChoice}
            supplier={supplier}
            setSupplier={setSupplier}
          />
        </>
      )}
    </FormModal>
  );
}
export function ReceptionLotForm({
  product,
  snapshot,
  lot,
  apply,
  onClose,
}: {
  product: CatalogProduct;
  snapshot: CatalogSnapshot;
  lot?: CatalogLot;
  apply: ApplyReception;
  onClose(): void;
}) {
  const job = useJob(),
    operationId = useOperationId(),
    [id] = useState(newId);
  const [choice, setChoice] = useState(
    lot?.supplierId ?? snapshot.suppliers[0]?.id ?? "",
  );
  const [supplier, setSupplier] = useState(blankSupplier);
  const [day, setDay] = useState(today),
    [quantity, setQuantity] = useState(""),
    [cost, setCost] = useState("");
  return (
    <FormModal
      title={lot ? "Cambiar proveedor del lote" : "Registrar lote"}
      job={job}
      onClose={onClose}
      onSubmit={() =>
        void job.run(
          async () => {
            const supplierId = choice || supplier.id;
            const extra = !choice ? { supplier } : {};
            const operation = lot
              ? {
                  kind: "change-lot-supplier" as const,
                  lotId: lot.id,
                  previousSupplierId: lot.supplierId,
                  supplierId,
                  ...extra,
                }
              : {
                  kind: "add-lot" as const,
                  lot: {
                    id,
                    productId: product.id,
                    supplierId,
                    receivedOn: day,
                    quantity: numeric(quantity),
                    unitCost: numeric(cost),
                    unit: product.unit || "Unidad",
                  },
                  ...extra,
                };
            await apply({ ...operation, id: operationId(operation) });
            onClose();
          },
          lot ? "Proveedor del lote actualizado" : "Lote registrado",
        )
      }
    >
      <p>{product.name}</p>
      {!lot && (
        <div className="catalog-fields">
          <Field
            label="Fecha de recepción"
            type="date"
            required
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
          <Field
            label={"Cantidad (" + (product.unit || "Unidad") + ")"}
            type="number"
            min=".001"
            step=".001"
            required
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
          <Field
            label="Costo unitario"
            type="number"
            min="0"
            step=".01"
            required
            value={cost}
            onChange={(e) => setCost(e.target.value)}
          />
        </div>
      )}
      <SupplierChoice
        suppliers={snapshot.suppliers}
        choice={choice}
        setChoice={setChoice}
        supplier={supplier}
        setSupplier={setSupplier}
      />
    </FormModal>
  );
}
export function ReceptionSupplierForm({
  supplier,
  apply,
  onClose,
}: {
  supplier: CatalogSupplier;
  apply: ApplyReception;
  onClose(): void;
}) {
  const [value, setValue] = useState(supplier),
    job = useJob(),
    operationId = useOperationId();
  return (
    <FormModal
      title="Editar proveedor"
      job={job}
      onClose={onClose}
      onSubmit={() =>
        void job.run(async () => {
          const change = {
            kind: "edit-supplier" as const,
            supplier: value,
            expected: supplier,
          };
          await apply({ ...change, id: operationId(change) });
          onClose();
        }, "Proveedor actualizado")
      }
    >
      <SupplierFields value={value} change={setValue} />
    </FormModal>
  );
}
export function ProductionForm({
  snapshot,
  apply,
  onClose,
}: {
  snapshot: CatalogSnapshot;
  apply?: ApplyReception;
  onClose(): void;
}) {
  const [draft, setDraft] = useState<ProductionCostDraft>(() => ({
    id: newId(),
    name: "",
    quantityProduced: 1,
    unit: "Unidad",
    materials: [],
    labor: [],
    expenses: [],
  }));
  const job = useJob(),
    operationId = useOperationId(),
    { business } = useWorkspace();
  let totals: ReturnType<typeof calculateProductionCost> | null = null;
  try {
    totals = calculateProductionCost(draft);
  } catch {
    /* Invalid inputs are reported on save. */
  }
  return (
    <FormModal
      title="Costos de producción"
      label={apply ? "Guardar cálculo" : "Cerrar"}
      job={job}
      onClose={onClose}
      onSubmit={() =>
        void job.run(
          async () => {
            if (!apply) {
              onClose();
              return;
            }
            calculateProductionCost(draft);
            const operation = { kind: "save-costing" as const, costing: draft };
            await apply({ ...operation, id: operationId(operation) });
            onClose();
          },
          apply ? "Cálculo guardado" : undefined,
        )
      }
    >
      <Select
        label="Cálculos guardados"
        value={
          (snapshot.costings ?? []).some((item) => item.id === draft.id)
            ? draft.id
            : ""
        }
        onChange={(e) => {
          const saved = snapshot.costings?.find(
            (item) => item.id === e.target.value,
          );
          setDraft(
            saved
              ? {
                  id: saved.id,
                  name: saved.name,
                  quantityProduced: saved.quantityProduced,
                  unit: saved.unit,
                  materials: saved.materials,
                  labor: saved.labor,
                  expenses: saved.expenses,
                }
              : {
                  id: newId(),
                  name: "",
                  quantityProduced: 1,
                  unit: "Unidad",
                  materials: [],
                  labor: [],
                  expenses: [],
                },
          );
        }}
      >
        <option value="">Nuevo cálculo</option>
        {snapshot.costings?.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </Select>
      <Field
        label="Nombre del cálculo"
        required={!!apply}
        value={draft.name}
        maxLength={120}
        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
      />
      <div className="catalog-fields">
        <Field
          label="Cantidad producida"
          type="number"
          min=".001"
          step=".001"
          value={draft.quantityProduced}
          onChange={(e) =>
            setDraft({ ...draft, quantityProduced: Number(e.target.value) })
          }
        />
        <Field
          label="Unidad producida"
          value={draft.unit}
          maxLength={20}
          onChange={(e) => setDraft({ ...draft, unit: e.target.value })}
        />
      </div>
      <h3>Materiales</h3>
      {draft.materials.map((material) => {
        const edit = (patch: Partial<typeof material>) =>
          setDraft({
            ...draft,
            materials: draft.materials.map((row) =>
              row.id === material.id ? { ...row, ...patch } : row,
            ),
          });
        return (
          <div className="settings-card" key={material.id}>
            <Select
              label="Producto de Recepción"
              value={material.productId ?? ""}
              onChange={(e) => {
                const product = snapshot.products.find(
                  (p) => p.id === e.target.value,
                );
                edit(
                  product
                    ? {
                        productId: product.id,
                        name: product.name,
                        unit: product.unit || "Unidad",
                        unitCost:
                          calculateProductPpp(product, snapshot.lots) ?? 0,
                      }
                    : { productId: null },
                );
              }}
            >
              <option value="">Material manual</option>
              {snapshot.products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name}
                </option>
              ))}
            </Select>
            <div className="catalog-fields">
              <Field
                label="Material"
                required
                value={material.name}
                onChange={(e) => edit({ name: e.target.value })}
              />
              <Field
                label="Unidad"
                value={material.unit}
                onChange={(e) => edit({ unit: e.target.value })}
              />
              <Field
                label="Cantidad"
                type="number"
                min=".001"
                step=".001"
                value={material.quantity}
                onChange={(e) => edit({ quantity: Number(e.target.value) })}
              />
              <Field
                label="Costo unitario"
                type="number"
                min="0"
                step=".01"
                value={material.unitCost}
                onChange={(e) => edit({ unitCost: Number(e.target.value) })}
              />
            </div>
            <button
              type="button"
              className="text-button danger"
              onClick={() =>
                setDraft({
                  ...draft,
                  materials: draft.materials.filter(
                    (row) => row.id !== material.id,
                  ),
                })
              }
            >
              Quitar material
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="text-button"
        onClick={() =>
          setDraft({
            ...draft,
            materials: [
              ...draft.materials,
              {
                id: newId(),
                name: "",
                productId: null,
                unit: "Unidad",
                quantity: 1,
                unitCost: 0,
              },
            ],
          })
        }
      >
        + Añadir material
      </button>
      {(["labor", "expenses"] as const).map((key) => (
        <section key={key}>
          <h3>{key === "labor" ? "Mano de obra" : "Otros gastos"}</h3>
          {draft[key].map((row) => (
            <div className="catalog-repeat" key={row.id}>
              <Field
                label="Concepto"
                required
                value={row.name}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    [key]: draft[key].map((item) =>
                      item.id === row.id
                        ? { ...item, name: e.target.value }
                        : item,
                    ),
                  })
                }
              />
              <Field
                label="Importe"
                type="number"
                min="0"
                step=".01"
                value={row.amount}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    [key]: draft[key].map((item) =>
                      item.id === row.id
                        ? { ...item, amount: Number(e.target.value) }
                        : item,
                    ),
                  })
                }
              />
              <button
                type="button"
                className="text-button danger"
                onClick={() =>
                  setDraft({
                    ...draft,
                    [key]: draft[key].filter((item) => item.id !== row.id),
                  })
                }
              >
                Quitar
              </button>
            </div>
          ))}
          <button
            type="button"
            className="text-button"
            onClick={() =>
              setDraft({
                ...draft,
                [key]: [...draft[key], { id: newId(), name: "", amount: 0 }],
              })
            }
          >
            + Añadir concepto
          </button>
        </section>
      ))}
      {totals && (
        <div className="settings-card">
          <strong>Costo total {money(totals.total, business?.moneda)}</strong>
          <p>Costo por unidad {money(totals.unitCost, business?.moneda)}</p>
        </div>
      )}
    </FormModal>
  );
}
