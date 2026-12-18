import { useState } from "react";
import { router } from "expo-router";
import { useWorkspace } from "../../context/WorkspaceContext";
import { useResource } from "../../lib/useResource";
import type {
  SupplierCatalog,
  SupplierCatalogItem,
  SupplierCatalogOperation,
  SupplierCatalogSnapshot,
} from "../../../../api/src/contracts/supplierCatalog";
import {
  publicCatalogProducts,
  exportableCatalogItems,
  catalogExportSearchKey,
} from "../../../../mobile/src/supplierCatalog/export/model";
import { loadCatalogExportPhotos } from "../../../../mobile/src/supplierCatalog/export/photos";
import { PageHeader, ErrorCard, Loading } from "../AppElements";
import { Icon } from "../Icon";
import { Modal, useFeedback } from "../Feedback";
import { money } from "../../lib/commerce";
import { CatalogExport } from "./CatalogExport";
import { CatalogPhoto } from "./CatalogPhoto";
import { Field, newId } from "./Fields";
import {
  SupplierForm,
  SupplierCatalogForm,
  SupplierItemForm,
  PricingForm,
} from "./SupplierForms";
import { SupplierImport } from "./SupplierImport";

type Dialog =
  | { type: "import"; mode: "scan" | "file"; update?: boolean }
  | { type: "item"; item?: SupplierCatalogItem }
  | { type: "detail"; item: SupplierCatalogItem }
  | { type: "supplier" | "catalog"; edit?: boolean }
  | { type: "pricing" | "export"; catalog?: SupplierCatalog };
const initial: SupplierCatalogSnapshot = {
  suppliers: [],
  catalogs: [],
  items: [],
};
export function SupplierCatalogScreen({ initialCatalog = "", exportNow = false }: { initialCatalog?: string; exportNow?: boolean }) {
  const { request, user, policy, licenseStore } = useWorkspace(),
    feedback = useFeedback();
  const [catalogId, setCatalogId] = useState(initialCatalog),
    [supplierId, setSupplierId] = useState(""),
    [browse, setBrowse] = useState(false);
  const [query, setQuery] = useState(""),
    [dialog, setDialog] = useState<Dialog | null>(exportNow && initialCatalog ? { type: "export" } : null);
  const [inactive, setInactive] = useState(false),
    [selected, setSelected] = useState<Set<string> | null>(null);
  const resource = useResource(async (signal) => {
    const { data } = await request<{
      snapshot: SupplierCatalogSnapshot;
      businessId: number;
      role: string;
    }>("/api/catalog/snapshot", { signal });
    if (data.businessId !== user.businessId || data.role !== user.role)
      throw Error("Tu acceso a Mi catálogo cambió. Actualiza la sesión.");
    return data.snapshot;
  });
  const snapshot = resource.data ?? initial,
    admin = policy.admin,
    writable = policy.company;
  const catalog = snapshot.catalogs.find((row) => row.id === catalogId),
    supplier = snapshot.suppliers.find((row) => row.id === supplierId);
  const source = snapshot.catalogs.find(
    (row) => row.id === catalogId,
  )?.supplierId;
  const key = catalogExportSearchKey(query.trim());
  const matches = (value: string) =>
    catalogExportSearchKey(value).includes(key);
  const items = snapshot.items.filter(
    (item) =>
      item.catalogId === catalogId &&
      (inactive || item.active !== false) &&
      matches([item.name, item.sku, item.brand].join(" ")),
  );
  const catalogs = snapshot.catalogs.filter(
    (row) =>
      (!supplierId || row.supplierId === supplierId) &&
      matches(
        row.name +
          " " +
          (snapshot.suppliers.find((item) => item.id === row.supplierId)
            ?.name ?? ""),
      ),
  );
  const close = () => setDialog(null);
  const open = (id: string) => {
    setCatalogId(id);
    setQuery("");
    setSelected(null);
    close();
  };
  const back = () => {
    if (catalogId) {
      setCatalogId("");
      setQuery("");
      setSelected(null);
      return;
    }
    if (supplierId) {
      setSupplierId("");
      setQuery("");
      return;
    }
    if (browse) {
      setBrowse(false);
      setQuery("");
      return;
    }
    router.push("/dashboard");
  };
  const apply = async (operation: SupplierCatalogOperation) => {
    const { data } = await request<{ ok: boolean }>("/api/catalog/sync", {
      method: "POST",
      body: operation,
      timeoutMs: 45000,
    });
    if (!data.ok)
      throw Error("El servidor no confirmó el cambio. Puedes reintentar.");
    await resource.refresh();
  };
  const remove = (item: SupplierCatalogItem) => {
    if (!catalog || !writable) return;
    const id = newId();
    feedback.show({
      title: "Eliminar artículo",
      message: "Se quitará este artículo del catálogo de proveedor.",
      tone: "error",
      actionLabel: "Eliminar",
      action: async () => {
        await apply({
          kind: "delete-item",
          id,
          catalogId: catalog.id,
          itemId: item.id,
          expectedVersion: catalog.version,
        });
        close();
      },
    });
  };
  const toggleSelection = (id: string) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const exportCatalog = dialog?.type === "export" ? dialog.catalog ?? catalog : undefined;
  const pricingCatalog =
    dialog?.type === "pricing" ? dialog.catalog : undefined;
  const overview = !catalog && !supplier && !browse;
  return (
    <main className="app-page page-enter catalog-page">
      <PageHeader title="Mi catálogo" onBack={back} />
      {resource.error ? (
        <ErrorCard
          message={resource.error}
          onRetry={() => void resource.refresh()}
        />
      ) : !resource.data ? (
        <Loading message="Cargando tus catálogos…" />
      ) : (
        <>
          <h2>
            {catalog?.name ||
              supplier?.name ||
              (browse ? "Proveedores" : "Tus catálogos")}
          </h2>
          {catalog && (
            <p className="muted small">
              {catalog.currency} · Revisión {catalog.listRevision ?? 0}
              {catalog.sourceName ? " · " + catalog.sourceName : ""}
            </p>
          )}
          {overview && (
            <div className="catalog-tool-grid">
              {writable && (
                <>
                  <button
                    className="catalog-tool"
                    onClick={() => setDialog({ type: "import", mode: "file" })}
                  >
                    <Icon name="quote" />
                    Importar archivo
                  </button>
                  <button
                    className="catalog-tool"
                    onClick={() => setDialog({ type: "import", mode: "scan" })}
                  >
                    <Icon name="eye" />
                    Leer PDF
                  </button>
                  <button
                    className="catalog-tool"
                    disabled={!snapshot.catalogs.length}
                    onClick={() => setDialog({ type: "pricing" })}
                  >
                    <Icon name="edit" />
                    Precios
                  </button>
                </>
              )}
              <button
                className="catalog-tool"
                disabled={!snapshot.catalogs.length}
                onClick={() => setDialog({ type: "export" })}
              >
                <Icon name="catalog" />
                Exportar PDF
              </button>
            </div>
          )}
          {!catalog && !supplier && admin && (
            <div className="catalog-toolbar">
              <button
                className="text-button"
                onClick={() => {
                  setBrowse(!browse);
                  setQuery("");
                }}
              >
                {browse ? "Catálogos guardados" : "Proveedores"}
              </button>
              {writable && (
                <button
                  className="text-button"
                  onClick={() => setDialog({ type: "supplier" })}
                >
                  + Nuevo proveedor
                </button>
              )}
            </div>
          )}
          {supplier && !catalog && writable && (
            <div className="catalog-toolbar">
              <button
                className="button primary"
                onClick={() => setDialog({ type: "catalog" })}
              >
                + Nuevo catálogo
              </button>
              <button
                className="button secondary"
                onClick={() => setDialog({ type: "supplier", edit: true })}
              >
                Editar proveedor
              </button>
            </div>
          )}
          {catalog && (
            <div className="catalog-toolbar">
              {writable && (
                <>
                  <button
                    className="button primary"
                    onClick={() => setDialog({ type: "item" })}
                  >
                    + Añadir artículo
                  </button>
                  <button
                    className="button secondary"
                    onClick={() => setDialog({ type: "catalog", edit: true })}
                  >
                    Editar catálogo
                  </button>
                  <button
                    className="button secondary"
                    onClick={() => setDialog({ type: "pricing", catalog })}
                  >
                    Precios
                  </button>
                </>
              )}
              <button
                className="button secondary"
                onClick={() => setDialog({ type: "export", catalog })}
              >
                Exportar PDF
              </button>
              <button
                className="text-button"
                onClick={() => setSelected(selected ? null : new Set())}
              >
                {selected ? "Terminar selección" : "Seleccionar"}
              </button>
            </div>
          )}
          {catalog && writable && (
            <div className="catalog-toolbar">
              <button
                className="text-button"
                onClick={() =>
                  setDialog({ type: "import", mode: "file", update: true })
                }
              >
                Actualizar con Excel o CSV
              </button>
              <button
                className="text-button"
                onClick={() =>
                  setDialog({ type: "import", mode: "scan", update: true })
                }
              >
                Actualizar con PDF o fotos
              </button>
            </div>
          )}
          <Field
            label={
              catalog
                ? "Buscar artículos"
                : browse && !supplier
                  ? "Buscar proveedores"
                  : "Buscar catálogos"
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {catalog && admin && (
            <label className="check-row">
              Mostrar no disponibles
              <input
                type="checkbox"
                checked={inactive}
                onChange={(e) => setInactive(e.target.checked)}
              />
            </label>
          )}
          {selected && catalog && (
            <button
              className="text-button"
              onClick={() =>
                setSelected(
                  new Set(
                    items
                      .filter((item) => item.active !== false)
                      .map((item) => item.id),
                  ),
                )
              }
            >
              Seleccionar resultados
            </button>
          )}
          <div className="catalog-list">
            {catalog
              ? items.map((item) => (
                  <article
                    className="settings-card catalog-list-card"
                    key={item.id}
                  >
                    <button
                      className="catalog-row-button"
                      onClick={() =>
                        selected
                          ? toggleSelection(item.id)
                          : setDialog({ type: "detail", item })
                      }
                    >
                      {item.photoVersion && (
                        <CatalogPhoto
                          name={item.name}
                          version={item.photoVersion}
                          path={
                            "/api/product-media/supplier_catalog/" + item.id
                          }
                        />
                      )}
                      <span>
                        <strong>
                          {selected?.has(item.id) ? "✓ " : ""}
                          {item.name}
                        </strong>
                        <small>
                          {[
                            item.sku,
                            item.brand,
                            item.unit,
                            item.active === false ? "No disponible" : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                        {admin && item.supplierPrice != null && (
                          <small>
                            Costo: {money(item.supplierPrice, catalog.currency)}
                          </small>
                        )}
                      </span>
                      <strong>
                        {item.salePrice == null
                          ? "Consultar precio"
                          : money(item.salePrice, catalog.currency)}
                      </strong>
                      <Icon name="chevron" />
                    </button>
                  </article>
                ))
              : browse && !supplier
                ? snapshot.suppliers
                    .filter((item) => matches(item.name))
                    .map((item) => (
                      <article
                        className="settings-card catalog-list-card"
                        key={item.id}
                      >
                        <button
                          className="catalog-row-button"
                          onClick={() => {
                            setSupplierId(item.id);
                            setQuery("");
                          }}
                        >
                          <Icon name="user" />
                          <span>
                            <strong>{item.name}</strong>
                            <small>
                              {
                                snapshot.catalogs.filter(
                                  (row) => row.supplierId === item.id,
                                ).length
                              }{" "}
                              catálogos
                            </small>
                          </span>
                          <Icon name="chevron" />
                        </button>
                      </article>
                    ))
                : catalogs.map((item) => (
                    <article
                      className="settings-card catalog-list-card"
                      key={item.id}
                    >
                      <button
                        className="catalog-row-button"
                        onClick={() => open(item.id)}
                      >
                        <Icon name="catalog" />
                        <span>
                          <strong>{item.name}</strong>
                          <small>
                            {
                              exportableCatalogItems(snapshot.items, item.id)
                                .length
                            }{" "}
                            artículos · {item.currency}
                          </small>
                          {!supplier && (
                            <small>
                              {
                                snapshot.suppliers.find(
                                  (row) => row.id === item.supplierId,
                                )?.name
                              }
                            </small>
                          )}
                        </span>
                        <Icon name="chevron" />
                      </button>
                    </article>
                  ))}
          </div>
          {!(catalog
            ? items.length
            : browse && !supplier
              ? snapshot.suppliers.some((item) => matches(item.name))
              : catalogs.length) && (
            <p className="muted">
              {query
                ? "Sin coincidencias."
                : catalog
                  ? "Aún no hay artículos en este catálogo."
                  : overview
                    ? "Importa tu primer catálogo para empezar."
                    : "Aún no hay registros."}
            </p>
          )}
        </>
      )}
      {dialog?.type === "supplier" && writable && (
        <SupplierForm
          supplier={dialog.edit ? supplier : undefined}
          apply={apply}
          onClose={close}
        />
      )}
      {dialog?.type === "catalog" && writable && (
        <SupplierCatalogForm
          catalog={dialog.edit ? catalog : undefined}
          supplierId={supplierId || source || ""}
          snapshot={snapshot}
          apply={apply}
          onClose={close}
          onSaved={open}
        />
      )}
      {dialog?.type === "item" && catalog && writable && (
        <SupplierItemForm
          catalog={catalog}
          item={dialog.item}
          apply={apply}
          onClose={close}
        />
      )}
      {dialog?.type === "detail" && catalog && (
        <Modal
          title={dialog.item.name}
          onClose={close}
          footer={
            writable ? (
              <>
                <button
                  className="button secondary danger"
                  onClick={() => remove(dialog.item)}
                >
                  Eliminar
                </button>
                <button
                  className="button primary"
                  onClick={() => setDialog({ type: "item", item: dialog.item })}
                >
                  Editar artículo
                </button>
              </>
            ) : undefined
          }
        >
          <CatalogPhoto
            className="reception-hero"
            name={dialog.item.name}
            version={dialog.item.photoVersion}
            path={"/api/product-media/supplier_catalog/" + dialog.item.id}
          />
          <h3>
            {dialog.item.salePrice == null
              ? "Consultar precio"
              : money(dialog.item.salePrice, catalog.currency)}
          </h3>
          <p>{dialog.item.description}</p>
          <p>
            {[
              dialog.item.sku,
              dialog.item.unit,
              dialog.item.brand,
              dialog.item.origin,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {admin && dialog.item.supplierPrice != null && (
            <p>
              Costo del proveedor:{" "}
              {money(dialog.item.supplierPrice, catalog.currency)}
            </p>
          )}
        </Modal>
      )}
      {dialog?.type === "import" && writable && (
        <SupplierImport
          mode={dialog.mode}
          catalog={dialog.update ? catalog : undefined}
          snapshot={snapshot}
          onClose={close}
          apply={async (operation) => {
            await request<{ ok: boolean }>("/api/catalog/sync", {
              method: "POST",
              body: operation,
              timeoutMs: 60000,
            }).then(({ data }) => {
              if (!data.ok)
                throw Error(
                  "No se confirmó el guardado. Reintenta el mismo catálogo.",
                );
            });
          }}
          onSaved={(id) => {
            void resource.refresh();
            void licenseStore.refresh();
            setSupplierId("");
            open(id);
          }}
        />
      )}
      {((dialog?.type === "pricing" && !dialog.catalog) ||
        (dialog?.type === "export" && !exportCatalog)) && (
          <Modal
            title={
              dialog.type === "pricing"
                ? "Precios de un catálogo"
                : "Exportar un catálogo"
            }
            onClose={close}
          >
            <div className="product-results">
              {snapshot.catalogs.map((row) => (
                <button
                  key={row.id}
                  onClick={() => setDialog({ type: dialog.type, catalog: row })}
                >
                  <strong>{row.name}</strong>
                  <small>
                    {
                      snapshot.suppliers.find(
                        (item) => item.id === row.supplierId,
                      )?.name
                    }
                  </small>
                </button>
              ))}
            </div>
          </Modal>
        )}
      {pricingCatalog && writable && (
        <PricingForm
          catalog={pricingCatalog}
          items={exportableCatalogItems(snapshot.items, pricingCatalog.id)}
          apply={apply}
          onClose={close}
        />
      )}
      {exportCatalog && (
        <CatalogExport
          title={exportCatalog.name}
          edition={{
            currency: exportCatalog.currency,
            revision: exportCatalog.listRevision ?? 0,
          }}
          count={
            exportableCatalogItems(snapshot.items, exportCatalog.id).filter(
              (item) => !selected?.size || selected.has(item.id),
            ).length
          }
          onClose={close}
          makeRows={async ({ photos, unpriced }) => {
            const options = {
              selectedIds: selected?.size ? selected : undefined,
              includeUnpriced: unpriced,
            };
            const publicRows = publicCatalogProducts(
              snapshot.items,
              exportCatalog.id,
              options,
            );
            const eligible = exportableCatalogItems(
              snapshot.items,
              exportCatalog.id,
            ).filter(
              (item) =>
                (!options.selectedIds || options.selectedIds.has(item.id)) &&
                (unpriced || item.salePrice != null),
            );
            const images = photos
              ? await loadCatalogExportPhotos(
                  eligible,
                  (path) =>
                    request<{ base64: string; version: string }>(path).then(
                      (r) => r.data,
                    ),
                  () => true,
                )
              : new Map<string, string>();
            return publicRows.map((row, index) => ({
              title: row.name,
              details: row.description ? [row.description] : [],
              code: row.code,
              unit: row.unit,
              brand: row.brand,
              origin: row.origin,
              price:
                row.salePrice == null
                  ? "Consultar precio"
                  : money(row.salePrice, exportCatalog.currency),
              photo: images.get(eligible[index].id),
            }));
          }}
        />
      )}
    </main>
  );
}
