import { useEffect, useState, useSyncExternalStore } from "react";
import { useWorkspace } from "../context/WorkspaceContext";
import { Modal, errorMessage } from "./Feedback";
import { useFormDraft, FormDraftStatus, draftField } from './FormDraft';
import { createClientSuggestions } from "../../../mobile/src/lib/clientSuggestions";
import {
  emptyClient,
  detailsPayload,
  itemPayload,
  type Client,
  type DocumentClientDetails,
  type Line,
  type Product,
} from "../lib/commerce";

export function ClientPicker({
  value,
  onClose,
  onSelect,
  existing = false,
}: {
  value: DocumentClientDetails | null;
  onClose(): void;
  onSelect(
    value: DocumentClientDetails,
    id: number | null,
  ): Promise<void> | void;
  existing?: boolean;
}) {
  const [fields, setFields, draft] = useFormDraft('client', () => value ?? emptyClient(), !existing && !value);
  const { request } = useWorkspace(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [search] = useState(() =>
    createClientSuggestions((query) =>
      request<{ clients: Client[] }>(
        "/api/clients?search=" + encodeURIComponent(query),
      ).then((r) => r.data.clients),
    ),
  );
  const suggestions = useSyncExternalStore(
    search.subscribe,
    search.getSnapshot,
    search.getSnapshot,
  );
  useEffect(() => () => search.cancel(), [search]);
  async function choose(client: Client) {
    setBusy(true);
    setError("");
    try {
      await onSelect(
        {
          ...emptyClient(),
          name: client.name,
          phone: client.phone,
          email: client.email,
        },
        client.id,
      );
      if (!existing && !value) draft.clear();
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const payload = detailsPayload(fields);
      if (existing) {
        await onSelect(payload, null);
      } else {
        const body = {
          name: payload.name,
          phone: payload.phone,
          email: payload.email,
          address: payload.address,
        };
        const client = (
            await request<{ client: Client }>("/api/clients", {
              method: "POST",
              operationId: draft.operation("/api/clients", body),
              body,
            })
          ).data.client;
        await onSelect(payload, client.id);
      }
      if (!existing && !value) draft.clear();
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={existing ? "Datos del cliente" : "Añadir cliente"}
      guide={existing ? undefined : 'clients'}
      onClose={onClose}
      busy={busy}
      footer={
        <button
          className="button primary"
          disabled={busy}
          onClick={() => void submit()}
        >
          {busy
            ? "Guardando…"
            : existing
              ? "Guardar en este documento"
              : "Guardar cliente"}
        </button>
      }
    >
      {!existing && !value && <FormDraftStatus draft={draft} disabled={busy} />}
      <form
        className="picker-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {(
          [
            ["name", "Nombre / Empresa", 150],
            ["phone", "Teléfono", 40],
            ["email", "Correo", 190],
            ["nit", "NIT / CI", 40],
            ["address", "Dirección", 255],
          ] as const
        ).map(([key, label, maxLength]) => (
          <label className="inline-field" key={key}>
            {label}
            <input
              aria-label={label}
              type={key === "email" ? "email" : "text"}
              maxLength={maxLength}
              disabled={busy}
              value={fields[key] ?? ""}
              onChange={(event) => {
                const value = event.target.value;
                setFields((p) => ({ ...p, [key]: value }));
                if (key === "name" && !existing) search.search(value);
              }}
            />
          </label>
        ))}
        <button type="submit" hidden>
          Guardar
        </button>
      </form>
      {existing ? (
        <p className="muted small">
          Los cambios se aplican solo a este documento.
        </p>
      ) : (
        <div className="client-suggestions" aria-live="polite">
          {suggestions.loading ? (
            <p className="muted">Buscando clientes…</p>
          ) : (
            suggestions.clients.map((client) => (
              <button
                type="button"
                key={client.id}
                disabled={busy}
                onClick={() => void choose(client)}
              >
                <strong>{client.name}</strong>
                <small>{client.phone || client.email}</small>
              </button>
            ))
          )}
          {suggestions.error && (
            <p className="field-error">{suggestions.error}</p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </Modal>
  );
}

export function ItemPicker({
  onClose,
  onAdd,
}: {
  onClose(): void;
  onAdd(line: Line): Promise<void> | void;
}) {
  const { request, business } = useWorkspace(),
    [search, setSearch] = useState(""),
    [products, setProducts] = useState<Product[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [page, setPage] = useState(1),
    [last, setLast] = useState(1),
    [busy, setBusy] = useState(false);
  const [savedForm, setSavedForm, draft] = useFormDraft('article', () => ({
    selected: null as Product | null,
    manual: false,
    catalog: true,
    fields: {
    description: "",
    quantity: "",
    unit: "Unidad",
    unitPrice: "",
    marca: "",
    procedencia: "",
    codigoInterno: "",
  } }));
  const [selected, setSelected] = draftField(savedForm, setSavedForm, 'selected');
  const [manual, setManual] = draftField(savedForm, setSavedForm, 'manual');
  const [catalog, setCatalog] = draftField(savedForm, setSavedForm, 'catalog');
  const [fields, setFields] = draftField(savedForm, setSavedForm, 'fields');
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      setError("");
      void request<{ products: Product[]; meta?: { lastPage: number } }>(
        "/api/products?page=" + page + "&search=" + encodeURIComponent(search),
        { signal: controller.signal },
      )
        .then(({ data }) => {
          setProducts(data.products);
          setLast(data.meta?.lastPage ?? 1);
        })
        .catch((cause) => {
          if (!controller.signal.aborted) setError(errorMessage(cause));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request, search, page]);
  const choose = (product: Product) => {
    setSelected(product);
    setFields({
      description: product.name,
      quantity: "",
      unit: product.unit,
      unitPrice: String(product.price),
      marca: product.marca || "",
      procedencia: product.procedencia || "",
      codigoInterno: product.codigoInterno || "",
    });
  };
  const add = async () => {
    setError("");
    setBusy(true);
    try {
      const line: Line = {
        key: crypto.randomUUID(),
        productId: selected?.id ?? null,
        description: fields.description,
        quantity: Number(fields.quantity),
        unit: fields.unit,
        unitPrice: Number(fields.unitPrice || 0),
        marca: fields.marca,
        procedencia: fields.procedencia,
        codigoInterno: fields.codigoInterno,
        subtotal: 0,
      };
      itemPayload(line);
      if (manual && catalog && !selected) {
        const body = {
          name: line.description,
          price: line.unitPrice,
          unit: line.unit,
          marca: line.marca || null,
          procedencia: line.procedencia || null,
          codigoInterno: line.codigoInterno || null,
        };
        const { data } = await request<{ product: Product }>("/api/products", {
          method: "POST",
          operationId: draft.operation("/api/products", body),
          body,
        });
        line.productId = data.product.id;
        setSelected(data.product);
      }
      line.subtotal = Math.round(line.quantity * line.unitPrice * 100) / 100;
      await onAdd(line);
      draft.clear();
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  const editing = manual || selected;
  return (
    <Modal
      title="Añadir artículo"
      guide="products"
      onClose={onClose}
      busy={busy}
      footer={
        editing ? (
          <button
            className="button primary"
            disabled={busy}
            onClick={() => void add()}
          >
            {busy ? "Guardando…" : "Añadir artículo"}
          </button>
        ) : undefined
      }
    >
      <FormDraftStatus draft={draft} disabled={busy} />
      <div className="segmented">
        <button
          aria-pressed={!manual}
          disabled={busy}
          onClick={() => {
            setManual(false);
            setSelected(null);
          }}
        >
          Mis artículos
        </button>
        <button
          aria-pressed={manual}
          disabled={busy}
          onClick={() => {
            setManual(true);
            setSelected(null);
            setFields({
              description: "",
              quantity: "",
              unit: "Unidad",
              unitPrice: "",
              marca: "",
              procedencia: "",
              codigoInterno: "",
            });
          }}
        >
          Nuevo artículo
        </button>
      </div>
      {!manual && !selected ? (
        <>
          <label className="inline-field">
            Buscar artículo
            <input
              value={search}
              aria-label="Buscar artículo"
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>
          {loading ? (
            <p role="status">Buscando artículos…</p>
          ) : products.length ? (
            <div className="product-results">
              {products.map((product) => (
                <button key={product.id} onClick={() => choose(product)}>
                  <strong>{product.name}</strong>
                  <small>
                    {product.unit} · {business?.moneda || "Bs."} {product.price}
                  </small>
                </button>
              ))}
            </div>
          ) : (
            <p className="muted">
              No se encontraron artículos. Puedes crear uno nuevo.
            </p>
          )}
          {last > 1 && (
            <div className="pagination">
              <button
                className="text-button"
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Anterior
              </button>
              <span>
                {page} / {last}
              </span>
              <button
                className="text-button"
                disabled={page === last}
                onClick={() => setPage((p) => p + 1)}
              >
                Siguiente
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="picker-form">
            <label className="inline-field">
              Nombre del artículo
              <input
                maxLength={selected ? 255 : 150}
                value={fields.description}
                onChange={(e) =>
                  setFields((p) => ({ ...p, description: e.target.value }))
                }
              />
            </label>
            <div className="item-number-grid">
              <label className="inline-field">
                Cantidad
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={fields.quantity}
                  onChange={(e) =>
                    setFields((p) => ({ ...p, quantity: e.target.value }))
                  }
                />
              </label>
              <label className="inline-field">
                Precio unitario ({business?.moneda || "Bs."})
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={fields.unitPrice}
                  onChange={(e) =>
                    setFields((p) => ({ ...p, unitPrice: e.target.value }))
                  }
                />
              </label>
            </div>
            <label className="inline-field">
              Unidad de medida
              <input
                list="picker-units"
                maxLength={20}
                value={fields.unit}
                onChange={(e) =>
                  setFields((p) => ({ ...p, unit: e.target.value }))
                }
              />
            </label>
            <UnitOptions id="picker-units" />
            {(
              [
                ["marca", "Marca (opcional)"],
                ["procedencia", "Procedencia (opcional)"],
                ["codigoInterno", "Código (opcional)"],
              ] as const
            ).map(([key, label]) => (
              <label className="inline-field" key={key}>
                {label}
                <input
                  maxLength={key === "codigoInterno" ? 50 : 100}
                  value={fields[key]}
                  onChange={(e) =>
                    setFields((p) => ({ ...p, [key]: e.target.value }))
                  }
                />
              </label>
            ))}
          </div>
          {manual && (
            <label className="check-row">
              <input
                type="checkbox"
                checked={catalog}
                onChange={(e) => setCatalog(e.target.checked)}
              />
              Guardar también en mis artículos
            </label>
          )}
          {selected && !manual && (
            <button className="text-button" onClick={() => setSelected(null)}>
              Elegir otro artículo
            </button>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </Modal>
  );
}
export function UnitOptions({ id = "commerce-units" }: { id?: string }) {
  return (
    <datalist id={id}>
      {[
        "Unidad",
        "Caja",
        "Paquete",
        "Metro",
        "Rollo",
        "Kg",
        "Litro",
        "Par",
        "Docena",
      ].map((unit) => (
        <option value={unit} key={unit} />
      ))}
    </datalist>
  );
}
