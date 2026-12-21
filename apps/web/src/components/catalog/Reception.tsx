import { useEffect, useState } from "react";
import { router } from "expo-router";
import { useWorkspace } from "../../context/WorkspaceContext";
import { useResource } from "../../lib/useResource";
import type { ReceptionModuleSession } from "../../lib/models";
import {
  calculateProductPpp,
  type CatalogLot,
  type CatalogProduct,
  type CatalogSnapshot,
  type CatalogSupplier,
} from "../../../../recepcion/src/lib/catalogTypes";
import {
  filterCatalogProducts,
  type CatalogFilters,
} from "../../../../recepcion/src/lib/catalogFilters";
import {
  buildCatalogTechnicalSheet,
  catalogFileStem,
} from "../../../../recepcion/src/lib/catalogTechnicalSheet";
import { productMeasurements } from "../../../../recepcion/src/lib/catalogUnits";
import { PageHeader, ErrorCard, Loading } from "../AppElements";
import { Modal } from "../Feedback";
import { Icon } from "../Icon";
import { money } from "../../lib/commerce";
import { jpegUrl } from "../../lib/catalogMedia";
import { CatalogPhoto } from "./CatalogPhoto";
import { CatalogExport } from "./CatalogExport";
import { Field, Select, useJob, JobError, useOperationId } from "./Fields";
import {
  ReceptionProductForm,
  ReceptionLotForm,
  ReceptionSupplierForm,
  ProductionForm,
  receptionBase,
  type ApplyReception,
} from "./ReceptionForms";
import { ReceptionVoiceProvider, ReceptionVoiceSettings, ReceptionVoiceDock } from '../voice/ReceptionVoice';

type Dialog =
  | { type: "product"; product?: CatalogProduct }
  | { type: "lot"; product: CatalogProduct; lot?: CatalogLot }
  | { type: "supplier"; supplier: CatalogSupplier }
  | { type: "production" | "filters" | "unit" }
  | { type: "export"; products: CatalogProduct[]; sheet?: boolean };
export function Reception({
  productId,
  list = false,
}: {
  productId?: string;
  list?: boolean;
}) {
  const { request, user, policy } = useWorkspace();
  const [voiceSettings, setVoiceSettings] = useState(false);
  const resource = useResource(async (signal) => {
    const {
      data: { session },
    } = await request<{ session: ReceptionModuleSession }>(
      receptionBase + "/session",
      { signal },
    );
    if (
      session.accountId !== user.id ||
      session.businessId !== user.businessId ||
      !session.permissions.readCatalog
    )
      throw Error("Tu acceso a Recepción cambió.");
    const { data: catalog } = await request<CatalogSnapshot & { role: string }>(
      receptionBase + "/catalog",
      { signal },
    );
    if (catalog.role !== session.role)
      throw Error("Tu acceso cambió. Actualiza Recepción.");
    return { session, catalog };
  });
  const refresh = resource.refresh;
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);
  return (
    <ReceptionVoiceProvider allowed={policy.writable && !!resource.data?.session.permissions.writeCatalog}><main className="app-page page-enter catalog-page">
      <PageHeader
        title={productId ? "Producto" : list ? "Productos" : "Recepción"}
        onBack={() =>
          router.push(
            productId
              ? "/recepcion/productos"
              : list
                ? "/recepcion"
                : "/dashboard",
          )
        }
      ><button className="icon-button" aria-label="Preferencias de Recepción" onClick={() => setVoiceSettings(true)}><Icon name="settings" /></button></PageHeader>
      {resource.error ? (
        <ErrorCard message={resource.error} onRetry={() => void refresh()} />
      ) : resource.data ? (
        <ReceptionContent
          key={resource.data.session.role + ":" + (productId ?? "")}
          productId={productId}
          list={list}
          {...resource.data}
          refresh={refresh}
        />
      ) : (
        <Loading message="Abriendo Recepción…" />
      )}
      <ReceptionVoiceDock />
      {voiceSettings && <Modal title="Preferencias de Recepción" onClose={() => setVoiceSettings(false)}><ReceptionVoiceSettings /></Modal>}
    </main></ReceptionVoiceProvider>
  );
}
function ReceptionContent({
  session,
  catalog,
  productId,
  list,
  refresh,
}: {
  session: ReceptionModuleSession;
  catalog: CatalogSnapshot;
  productId?: string;
  list: boolean;
  refresh(): Promise<void>;
}) {
  const { request, policy, business, license, licenseStore } = useWorkspace();
  const [dialog, setDialog] = useState<Dialog | null>(null),
    [query, setQuery] = useState(""),
    [filters, setFilters] = useState<CatalogFilters>({});
  const [selected, setSelected] = useState<Set<string> | null>(null),
    [photo, setPhoto] = useState(0),
    [unit, setUnit] = useState("");
  const job = useJob(),
    operationId = useOperationId();
  const admin = session.permissions.viewCosts,
    writable = policy.writable && session.permissions.writeCatalog;
  const currency = business?.moneda || session.business.moneda;
  const products = filterCatalogProducts(catalog, query, filters, admin),
    product = catalog.products.find((row) => row.id === productId);
  const lots = product
    ? catalog.lots.filter((row) => row.productId === product.id)
    : [];
  const ppp = product ? calculateProductPpp(product, lots) : null;
  const category = (id: string) =>
    catalog.categories.find((row) => row.id === id)?.name || "";
  const supplier = (id: string) =>
    catalog.suppliers.find((row) => row.id === id);
  const close = () => setDialog(null);
  const apply: ApplyReception = async (operation) => {
    const { data } = await request<{ ok: boolean }>(
      receptionBase + "/catalog/sync",
      { method: "POST", body: operation, timeoutMs: 45000 },
    );
    if (!data.ok) throw Error("El servidor no confirmó el cambio.");
    await refresh();
    void licenseStore.refresh();
  };
  const mark = (item: CatalogProduct) => {
    const change = {
      kind: "set-art" as const,
      productId: item.id,
      done: !item.artDone,
    };
    void job.run(() => apply({ ...change, id: operationId(change) }));
  };
  const toggle = (id: string) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <>
      {!productId && !list && (
        <div className="catalog-home">
          {writable && (
            <button
              className="scan-entry catalog-home-primary"
              onClick={() => setDialog({ type: "product" })}
            >
              <Icon name="plus" />
              <strong>Registrar producto</strong>
              <small>Escanea una ficha o escribe los datos</small>
            </button>
          )}
          <button
            className="scan-entry"
            onClick={() => router.push("/recepcion/productos")}
          >
            <Icon name="reception" />
            <strong>Productos</strong>
            <small>{catalog.products.length} registrados</small>
          </button>
          {admin && (
            <button
              className="scan-entry"
              onClick={() => setDialog({ type: "production" })}
            >
              <Icon name="catalog" />
              <strong>Costos de producción</strong>
              <small>Materiales, mano de obra y gastos</small>
            </button>
          )}
        </div>
      )}
      {list && (
        <>
          {writable && (
            <div className="catalog-toolbar">
              <button
                className="button primary"
                onClick={() => setDialog({ type: "product" })}
              >
                + Registrar producto
              </button>
              <button
                className="button secondary"
                onClick={() => setDialog({ type: "unit" })}
              >
                Añadir unidad de medida
              </button>
            </div>
          )}
          <Field
            label="Buscar productos"
            placeholder="Nombre o categoría"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="catalog-toolbar">
            <button
              className="button secondary"
              onClick={() => setDialog({ type: "filters" })}
            >
              Filtros
              {Object.values(filters).filter(Boolean).length
                ? " · activos"
                : ""}
            </button>
            {admin && (
              <button
                className="button secondary"
                onClick={() => setSelected(selected ? null : new Set())}
              >
                {selected ? "Terminar selección" : "Seleccionar"}
              </button>
            )}
            {selected && (
              <button
                className="button secondary"
                onClick={() =>
                  setSelected(new Set(products.map((item) => item.id)))
                }
              >
                Seleccionar resultados
              </button>
            )}
          </div>
          <p className="muted small">{products.length} productos</p>
          <div className="catalog-card-grid">
            {products.map((item) => (
              <article className="settings-card reception-card" key={item.id}>
                <button
                  className="catalog-card-link"
                  onClick={() =>
                    selected
                      ? toggle(item.id)
                      : router.push("/recepcion/producto/" + item.id)
                  }
                >
                  <CatalogPhoto
                    name={item.name}
                    version={item.photoVersion}
                    path={
                      item.photoCount === 0
                        ? undefined
                        : receptionBase +
                          "/catalog/products/" +
                          item.id +
                          "/photo"
                    }
                  />
                  <strong>
                    {selected?.has(item.id) ? "✓ " : ""}
                    {item.name}
                  </strong>
                  <span className="muted">{category(item.categoryId)}</span>
                  {admin && item.salePrice !== undefined && (
                    <strong>{money(item.salePrice, currency)}</strong>
                  )}
                  <span
                    className={
                      "status-chip " + (item.artDone ? "aprobada" : "borrador")
                    }
                  >
                    {item.artDone ? "Arte hecho" : "Arte pendiente"}
                  </span>
                </button>
              </article>
            ))}
          </div>
          {!products.length && (
            <p className="muted">No hay productos que coincidan.</p>
          )}
          {admin && (
            <button
              className="button primary large catalog-bottom"
              disabled={!products.length && !selected?.size}
              onClick={() =>
                setDialog({
                  type: "export",
                  products: selected?.size
                    ? catalog.products.filter((item) => selected.has(item.id))
                    : products,
                })
              }
            >
              Exportar PDF
            </button>
          )}
        </>
      )}
      {productId && !product && (
        <ErrorCard message="No se encontró el producto." />
      )}
      {product && (
        <div className="catalog-detail">
          <section className="settings-card">
            <h2>{product.name}</h2>
            <p className="muted">
              {category(product.categoryId)} {product.subtitle}
            </p>
            <CatalogPhoto
              className="reception-hero"
              name={product.name}
              version={product.photoVersion}
              path={
                product.photoCount === 0
                  ? undefined
                  : receptionBase +
                    "/catalog/products/" +
                    product.id +
                    "/photo?index=" +
                    photo
              }
            />
            {(product.photoCount ?? 0) > 1 && (
              <div className="catalog-toolbar">
                {Array.from({ length: product.photoCount! }, (_, i) => (
                  <button
                    className="button secondary"
                    key={i}
                    aria-pressed={photo === i}
                    onClick={() => setPhoto(i)}
                  >
                    {i === 0 ? "Portada" : "Foto " + (i + 1)}
                  </button>
                ))}
              </div>
            )}
            <p>{product.description}</p>
            <p>Unidad de medida: {product.unit || "Unidad"}</p>
            {product.finishes.map((finish, index) => (
              <span className="finish-chip" key={index}>
                <span style={{ backgroundColor: finish.color }} />
                {finish.name}
              </span>
            ))}
            {productMeasurements(product).map((measure, index) => (
              <p className="small" key={index}>
                {measure.name}: {measure.value} {measure.unit}
              </p>
            ))}
            {product.tones.length > 0 && (
              <p>Tonos de luz: {product.tones.join(", ")}</p>
            )}
            <div className="catalog-toolbar">
              {writable && (
                <button
                  className="button secondary"
                  onClick={() => setDialog({ type: "product", product })}
                >
                  Editar producto
                </button>
              )}
              {policy.writable &&
                session.permissions.markArt &&
                (!product.artDone || admin) && (
                  <button
                    className="button secondary"
                    disabled={job.busy}
                    onClick={() => mark(product)}
                  >
                    {product.artDone
                      ? "Marcar arte pendiente"
                      : "Marcar arte hecho"}
                  </button>
                )}
              <button
                className="button secondary"
                onClick={() =>
                  setDialog({
                    type: "export",
                    products: [product],
                    sheet: true,
                  })
                }
              >
                Exportar ficha técnica
              </button>
            </div>
          </section>
          {admin && (
            <>
              <section className="settings-card">
                <h2>Costo promedio de compra (PPP)</h2>
                <strong className="reception-ppp">
                  {ppp === null
                    ? lots.length
                      ? "Sin PPP comparable"
                      : "Sin lotes recibidos"
                    : money(ppp, currency)}
                </strong>
                {ppp === null && lots.length > 0 && (
                  <p>
                    Los lotes no usan la misma unidad de medida que el producto.
                  </p>
                )}
                {ppp !== null && (
                  <p>
                    {lots.reduce((sum, row) => sum + row.quantity, 0)}{" "}
                    {product.unit || "Unidad"} recibidos
                  </p>
                )}
                {product.salePrice !== undefined && (
                  <p>Precio de venta {money(product.salePrice, currency)}</p>
                )}
              </section>
              <section className="settings-card">
                <h2>Lotes recibidos</h2>
                {writable && (
                  <button
                    className="button primary"
                    onClick={() => setDialog({ type: "lot", product })}
                  >
                    Registrar lote
                  </button>
                )}
                {lots.map((lot) => (
                  <div className="catalog-lot" key={lot.id}>
                    <strong>
                      {lot.quantity} {lot.unit || "Unidad"} ×{" "}
                      {money(lot.unitCost, currency)}
                    </strong>
                    <p>
                      {lot.receivedOn.split("-").reverse().join("/")} ·{" "}
                      {supplier(lot.supplierId)?.name}
                    </p>
                    {writable && (
                      <div className="catalog-toolbar">
                        <button
                          className="text-button"
                          onClick={() =>
                            setDialog({ type: "lot", product, lot })
                          }
                        >
                          Cambiar proveedor
                        </button>
                        {supplier(lot.supplierId) && (
                          <button
                            className="text-button"
                            onClick={() =>
                              setDialog({
                                type: "supplier",
                                supplier: supplier(lot.supplierId)!,
                              })
                            }
                          >
                            Editar datos del proveedor
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </section>
            </>
          )}
        </div>
      )}
      <JobError message={job.error} />
      {dialog?.type === "product" && writable && (
        <ReceptionProductForm
          snapshot={catalog}
          product={dialog.product}
          scanAvailable={
            session.permissions.scan && license?.quotas.scans.remaining !== 0
          }
          apply={apply}
          onClose={close}
          onSaved={(id) => {
            close();
            if (id !== productId) router.push("/recepcion/producto/" + id);
          }}
        />
      )}
      {dialog?.type === "lot" && writable && (
        <ReceptionLotForm
          snapshot={catalog}
          product={dialog.product}
          lot={dialog.lot}
          apply={apply}
          onClose={close}
        />
      )}
      {dialog?.type === "supplier" && writable && (
        <ReceptionSupplierForm
          supplier={dialog.supplier}
          apply={apply}
          onClose={close}
        />
      )}
      {dialog?.type === "production" && admin && (
        <ProductionForm
          snapshot={catalog}
          apply={writable ? apply : undefined}
          onClose={close}
        />
      )}
      {dialog?.type === "filters" && (
        <Modal
          title="Filtros"
          onClose={close}
          footer={
            <button className="button primary" onClick={close}>
              Ver resultados
            </button>
          }
        >
          <Select
            label="Categoría"
            value={filters.categoryId ?? ""}
            onChange={(e) =>
              setFilters({
                ...filters,
                categoryId: e.target.value || undefined,
              })
            }
          >
            <option value="">Todas</option>
            {catalog.categories.map((row) => (
              <option value={row.id} key={row.id}>
                {row.name}
              </option>
            ))}
          </Select>
          <Select
            label="Estado del arte"
            value={filters.art ?? ""}
            onChange={(e) =>
              setFilters({
                ...filters,
                art: (e.target.value || undefined) as CatalogFilters["art"],
              })
            }
          >
            <option value="">Todos</option>
            <option value="pending">Pendiente</option>
            <option value="done">Hecho</option>
          </Select>
          {admin && (
            <>
              <Select
                label="Proveedor"
                value={filters.supplierId ?? ""}
                onChange={(e) =>
                  setFilters({
                    ...filters,
                    supplierId: e.target.value || undefined,
                  })
                }
              >
                <option value="">Todos</option>
                {catalog.suppliers.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
              <div className="catalog-fields">
                {(["from", "to"] as const).map((key, index) => (
                  <Field
                    key={key}
                    label={index ? "Hasta la fecha" : "Desde la fecha"}
                    type="date"
                    value={filters[key] ?? ""}
                    onChange={(e) =>
                      setFilters({
                        ...filters,
                        [key]: e.target.value || undefined,
                      })
                    }
                  />
                ))}
                {(["minPrice", "maxPrice"] as const).map((key, index) => (
                  <Field
                    key={key}
                    label={index ? "Precio máximo" : "Precio mínimo"}
                    type="number"
                    min="0"
                    value={filters[key] ?? ""}
                    onChange={(e) =>
                      setFilters({
                        ...filters,
                        [key]: e.target.value
                          ? Number(e.target.value)
                          : undefined,
                      })
                    }
                  />
                ))}
              </div>
            </>
          )}
          <button className="text-button" onClick={() => setFilters({})}>
            Limpiar filtros
          </button>
        </Modal>
      )}
      {dialog?.type === "unit" && writable && (
        <Modal
          title="Añadir unidad de medida"
          busy={job.busy}
          onClose={close}
          footer={
            <button
              className="button primary"
              disabled={job.busy || !unit.trim()}
              onClick={() =>
                void job.run(async () => {
                  const change = {
                    kind: "save-unit" as const,
                    name: unit.trim(),
                  };
                  await apply({ ...change, id: operationId(change) });
                  setUnit("");
                  close();
                }, "Unidad guardada")
              }
            >
              Guardar
            </button>
          }
        >
          <Field
            label="Nombre de la unidad"
            maxLength={20}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          />
          <JobError message={job.error} />
        </Modal>
      )}
      {dialog?.type === "export" && (
        <CatalogExport
          title={dialog.sheet ? "Ficha técnica" : "Catálogo de productos"}
          count={dialog.products.length}
          reception={admin && !dialog.sheet}
          fileName={
            dialog.sheet
              ? "Ficha-" + catalogFileStem(dialog.products[0].name) + ".pdf"
              : undefined
          }
          onClose={close}
          makeRows={async ({ photos, prices }) => {
            const rows = [];
            for (const item of dialog.products) {
              let image: string | undefined;
              if (photos && item.photoVersion && item.photoCount !== 0) {
                const { data } = await request<{
                  base64: string;
                  version: string;
                }>(receptionBase + "/catalog/products/" + item.id + "/photo");
                if (data.version !== item.photoVersion)
                  throw Error("Una foto cambió. Actualiza el producto.");
                image = jpegUrl(data.base64);
              }
              const average = admin
                ? calculateProductPpp(item, catalog.lots)
                : null;
              const price =
                admin && !dialog.sheet
                  ? [
                      ["sale", "both"].includes(prices) &&
                      item.salePrice !== undefined
                        ? "Venta " + money(item.salePrice, currency)
                        : "",
                      ["purchase", "both"].includes(prices) && average !== null
                        ? "PPP " + money(average, currency)
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : undefined;
              rows.push({
                title: item.name,
                details: buildCatalogTechnicalSheet(
                  item,
                  category(item.categoryId),
                )
                  .split("\n")
                  .slice(2)
                  .filter(Boolean),
                price,
                photo: image,
              });
            }
            return rows;
          }}
        />
      )}
      {resourceWarning(session.readOnly, admin)}
      {job.busy && (
        <span className="sr-only" role="status">
          Guardando cambio…
        </span>
      )}
    </>
  );
}
function resourceWarning(readOnly: boolean, admin: boolean) {
  return readOnly && admin ? (
    <p className="muted small">Tu empresa está en modo consulta.</p>
  ) : null;
}
