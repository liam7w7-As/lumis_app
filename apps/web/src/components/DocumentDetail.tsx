import { useLayoutEffect, useRef, useState } from "react";
import { router } from "expo-router";
import { useWorkspace } from "../context/WorkspaceContext";
import { usePreviewOptions } from "../context/PreviewContext";
import { useResource } from "../lib/useResource";
import {
  basePath,
  screenPath,
  dateInput,
  documentDate,
  money,
  itemPayload,
  versionOf,
  quoteStatuses,
  paymentLabels,
  createMutationKeys,
  type Kind,
  type Detail,
  type QuoteDetail,
  type SaleDetail,
  type Line,
  type Agent,
  type Branch,
  type SaleMetodoPago,
} from "../lib/commerce";
import { getDocumentClient } from "../../../mobile/src/lib/documentClient";
import { changedQuoteOptions } from "../../../mobile/src/lib/quoteOptions";
import { canShowSalePaymentSummary } from "../../../mobile/src/lib/salePaymentSummary";
import { PageHeader, Loading, ErrorCard } from "./AppElements";
import { Modal, useFeedback, errorMessage } from "./Feedback";
import { Icon } from "./Icon";
import { CommerceItems } from "./CommerceItems";
import { ClientPicker, ItemPicker } from "./CommercePickers";
import { DocumentOptions, type DocOptions } from "./DocumentOptions";
import { imageData } from "../lib/media";
import { mediaPath } from "../lib/mediaPath";

export function DocumentDetail({
  kind,
  id,
  initialDelivery = false,
}: {
  kind: Kind;
  id: number;
  initialDelivery?: boolean;
}) {
  const { request } = useWorkspace();
  const resource = useResource(async (signal) => {
    const [reply, agents, branches] = await Promise.all([
      request<{ quote?: QuoteDetail; sale?: SaleDetail }>(
        basePath(kind) + "/" + id,
        { signal },
      ),
      request<{ agents: Agent[] }>("/api/agents", { signal }),
      request<{ branches: Branch[] }>("/api/branches", { signal }),
    ]);
    const document = reply.data.quote ?? reply.data.sale;
    if (!document || document.id !== id)
      throw Error("No se pudo verificar el documento.");
    return {
      document,
      version: versionOf(reply.headers),
      agents: agents.data.agents,
      branches: branches.data.branches,
    };
  });
  if (!Number.isSafeInteger(id) || id <= 0)
    return (
      <main className="app-page">
        <ErrorCard message="El documento solicitado no es válido." />
      </main>
    );
  if (!resource.data)
    return resource.error ? (
      <main className="app-page">
        <PageHeader
          title="Documento"
          onBack={() => router.push(screenPath(kind))}
        />
        <ErrorCard
          message={resource.error}
          onRetry={() => void resource.refresh()}
        />
      </main>
    ) : (
      <Loading message="Cargando documento…" />
    );
  return (
    <DocumentEditor
      key={kind + id}
      kind={kind}
      initialDelivery={initialDelivery}
      {...resource.data}
      refresh={resource.refresh}
      refreshError={resource.error}
    />
  );
}
function DocumentEditor({
  kind,
  document: doc,
  version,
  agents,
  branches,
  refresh,
  refreshError,
  initialDelivery,
}: {
  kind: Kind;
  document: Detail;
  version?: string;
  agents: Agent[];
  branches: Branch[];
  refresh(): Promise<void>;
  refreshError: string;
  initialDelivery: boolean;
}) {
  const { request, business, policy, license, licenseStore } = useWorkspace(),
    feedback = useFeedback(),
    previewOptions = usePreviewOptions();
  const quote = kind === "quote" ? (doc as QuoteDetail) : null,
    sale = kind === "sale" ? (doc as SaleDetail) : null,
    path = basePath(kind) + "/" + doc.id;
  const [busy, setBusy] = useState(false),
    [picker, setPicker] = useState<"client" | "item" | null>(null),
    [delivery, setDelivery] = useState(initialDelivery),
    [signature, setSignature] = useState<{
      mode: "asesor" | "otro" | "sin_nombre";
      name: string;
    }>(
      () =>
        previewOptions.get(`delivery:${doc.id}`)?.deliverySignature ?? {
          mode: "asesor",
          name: "",
        },
    ),
    [showPayment, setShowPayment] = useState(
      () => previewOptions.get(`sale:${doc.id}`)?.showPaymentSummary ?? false,
    ),
    [signatureOpen, setSignatureOpen] = useState(false);
  const [options, setOptions] = useState<DocOptions>({
    notes: doc.notes || "",
    includeSeal: quote ? quote.includeSeal : !!sale?.includeSello,
    showNotes: doc.showNotes,
    includeSignature: doc.includeSignature,
  });
  const inFlight = useRef(false),
    currentVersion = useRef(version);
  useLayoutEffect(() => {
    currentVersion.current = version;
  }, [version]);
  const [keys] = useState(createMutationKeys);
  const active = quote
    ? quote.status !== "convertida"
    : sale?.estado === "activa";
  const editable =
      policy.writable &&
      !!license?.features.editDocuments &&
      active &&
      sale?.canEditItems !== false,
    currency = business?.moneda || "Bs.";
  const locked = () =>
    feedback.show({
      title: !policy.writable
        ? "Modo consulta"
        : !active
          ? "Documento cerrado"
          : "Edición Pro",
      message: !policy.writable
        ? "Puedes consultar y exportar. Revisa tu plan para volver a editar."
        : !active
          ? "Este documento ya no admite modificaciones."
          : "Modificar documentos guardados está disponible en Pro y Plus.",
      tone: "info",
    });
  const mutate = async (
    suffix: string,
    method: "POST" | "PATCH" | "DELETE",
    body?: unknown,
  ) => {
    if (inFlight.current) throw Error("Espera a que termine el cambio actual.");
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await request(path + suffix, {
        method,
        body,
        baseVersion: currentVersion.current,
        operationId: keys.get(method + path + suffix, body),
      });
      keys.done(method + path + suffix, body);
      currentVersion.current = versionOf(result.headers);
      await refresh();
      void licenseStore.refresh();
      return result;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const action = (job: () => Promise<unknown>) => {
    void job().catch((cause) =>
      feedback.show({
        title: "No se pudo completar",
        message: errorMessage(cause),
        tone: "error",
      }),
    );
  };
  const persistOptions = async () => {
    const patch: Record<string, unknown> = quote
      ? { ...changedQuoteOptions(quote, options) }
      : {};
    if (sale) {
      if (options.notes.trim() !== (sale.notes || ""))
        patch.notes = options.notes.trim() || null;
      if (options.includeSeal !== sale.includeSello)
        patch.includeSello = options.includeSeal;
      if (options.includeSignature !== sale.includeSignature)
        patch.includeSignature = options.includeSignature;
      if (options.showNotes !== sale.showNotes)
        patch.showNotes = options.showNotes;
    }
    if (Object.keys(patch).length) await mutate("", "PATCH", patch);
  };
  const save = () =>
    action(async () => {
      await persistOptions();
      if (
        sale &&
        !delivery &&
        sale.metodoPago !== "por_pagar" &&
        sale.estadoPago !== "pagado"
      )
        await mutate("", "PATCH", {
          estadoPago: "pagado",
          metodoPago: sale.metodoPago,
        });
      feedback.show({
        title: "Cambios guardados",
        message: "El documento está actualizado.",
        tone: "success",
      });
    });
  const openPreview = () =>
    action(async () => {
      await persistOptions();
      if (delivery && sale && !sale.entregadaAt) {
        if (!policy.writable)
          throw Error(
            "Esta venta todavía no tiene una nota de entrega emitida. Renueva tu plan para emitirla.",
          );
        await mutate("/deliver", "POST");
      }
      const pdfKind =
        kind === "quote" ? "quote" : delivery ? "delivery" : "sale";
      previewOptions.set(`${pdfKind}:${doc.id}`, {
        showPaymentSummary: showPayment,
        deliverySignature: signature,
      });
      router.push(
        `${screenPath(kind)}/${doc.id}/preview${delivery ? "?type=delivery" : ""}`,
      );
    });
  const lines: Line[] = doc.items.map((item) => ({
    ...item,
    key: String(item.id),
  }));
  const confirmRemove = (line: Line) =>
    feedback.show({
      title: "Eliminar artículo",
      message: "¿Quieres quitar este artículo del documento?",
      tone: "error",
      actionLabel: "Eliminar",
      action: async () => {
        await mutate("/items/" + line.id, "DELETE");
      },
    });
  const move = (line: Line, direction: -1 | 1) =>
    action(async () => {
      const ids = doc.items.map((i) => i.id),
        index = ids.indexOf(line.id!),
        next = index + direction;
      if (next < 0 || next >= ids.length) return;
      [ids[index], ids[next]] = [ids[next], ids[index]];
      await mutate("/items/reorder", "POST", { itemIds: ids });
    });
  const convert = () =>
    feedback.show({
      title: "Convertir en venta",
      message:
        "Se creará una venta con los artículos y datos de esta cotización.",
      actionLabel: "Convertir en venta",
      action: async () => {
        setBusy(true);
        try {
          const { data } = await request<{ sale: { id: number } }>(
            "/api/sales/from-quote",
            {
              method: "POST",
              body: { quoteId: doc.id },
              operationId: crypto.randomUUID(),
            },
          );
          void licenseStore.refresh();
          router.replace("/pos/" + data.sale.id);
        } finally {
          setBusy(false);
        }
      },
    });
  const client = getDocumentClient(doc);
  return (
    <main className="app-page page-enter commerce-page">
      <PageHeader
        title={
          quote ? "Cotización" : delivery ? "Nota de entrega" : "Nota de Venta"
        }
        onBack={() => router.push(screenPath(kind))}
      >
        <button
          className="button primary header-save"
          disabled={busy || !policy.writable || !active}
          onClick={save}
        >
          {busy ? "Guardando…" : "Guardar"}
        </button>
      </PageHeader>
      <div className="document-meta-line">
        <label className="date-field">
          Fecha{" "}
          <input
            type="date"
            aria-label="Fecha del documento"
            value={dateInput(doc.createdAt)}
            disabled={busy || !editable || doc.canEditDate === false}
            onChange={(e) => {
              const date = e.target.value;
              if (date)
                action(() =>
                  mutate("", "PATCH", {
                    createdAt: documentDate(date, doc.createdAt),
                  }),
                );
            }}
          />
        </label>
        <small>
          {quote
            ? "COTIZACIÓN"
            : delivery
              ? "NOTA DE ENTREGA"
              : "NOTA DE VENTA"}{" "}
          N° {doc.number ?? doc.id}
        </small>
      </div>
      {sale && (
        <div className="segmented document-tabs">
          <button aria-pressed={!delivery} onClick={() => setDelivery(false)}>
            Nota de Venta
          </button>
          <button aria-pressed={delivery} onClick={() => setDelivery(true)}>
            Nota de entrega
          </button>
        </div>
      )}
      <section className="seller-branch">
        <div>
          <strong>Vendedor</strong>
          {sale ? (
            <select
              aria-label="Vendedor"
              value={sale.agentId ?? ""}
              disabled={!editable || busy}
              onChange={(e) =>
                action(() =>
                  mutate("", "PATCH", {
                    agentId: e.target.value ? Number(e.target.value) : null,
                  }),
                )
              }
            >
              <option value="">{doc.sellerName}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          ) : (
            <span>{doc.sellerName}</span>
          )}
        </div>
        <div>
          <strong>Sucursal</strong>
          {sale ? (
            <select
              aria-label="Sucursal"
              value={doc.branchId ?? ""}
              disabled={!editable || busy || sale.canChangeBranch === false}
              onChange={(e) =>
                action(() =>
                  mutate("", "PATCH", {
                    branchId: e.target.value ? Number(e.target.value) : null,
                  }),
                )
              }
            >
              <option value="">Sin sucursal</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          ) : (
            <span>{doc.branchName || "Sin sucursal"}</span>
          )}
        </div>
      </section>
      {quote && (
        <section className="quote-status">
          <span className={"status-chip " + quote.status}>
            {quoteStatuses[quote.status]}
          </span>
          <select
            aria-label="Estado de la cotización"
            value={quote.status}
            disabled={busy || !policy.writable || !active}
            onChange={(e) =>
              action(() => mutate("", "PATCH", { status: e.target.value }))
            }
          >
            {(
              quote.allowedStatuses ?? [
                "borrador",
                "aprobada",
                "rechazada",
                ...(quote.status === "convertida" ? ["convertida"] : []),
              ]
            ).map((value) => (
              <option value={value} key={value}>
                {quoteStatuses[value as keyof typeof quoteStatuses]}
              </option>
            ))}
          </select>
        </section>
      )}
      <section className="document-client">
        <span className="muted small">Cliente / Empresa</span>
        <button
          disabled={busy}
          onClick={() => (editable ? setPicker("client") : locked())}
        >
          <strong>{client.name || "Sin Cliente"}</strong>
          <Icon name={editable ? "edit" : "lock"} />
        </button>
      </section>
      {!license?.features.editDocuments && policy.writable && (
        <button className="pro-edit-hint text-button" onClick={locked}>
          <Icon name="lock" />
          Editar documento · Pro
        </button>
      )}
      {refreshError && (
        <ErrorCard message={refreshError} onRetry={() => void refresh()} />
      )}
      <CommerceItems
        lines={lines}
        currency={currency}
        editable={editable}
        locked={!license?.features.editDocuments}
        busy={busy}
        onSave={async (line) => {
          const item = itemPayload(line);
          await mutate("/items/" + line.id, "PATCH", {
            description: item.description,
            quantity: item.quantity,
            unit: item.unit,
            unitPrice: item.unitPrice,
            marca: item.marca,
            procedencia: item.procedencia,
          });
        }}
        onDelete={confirmRemove}
        onDuplicate={(line) =>
          action(() => mutate("/items/" + line.id + "/duplicate", "POST"))
        }
        onMove={move}
        onLocked={locked}
      />
      <button
        className="button primary large add-product"
        disabled={busy || !active || lines.length >= 200}
        onClick={() => (editable ? setPicker("item") : locked())}
      >
        + Añadir producto
      </button>
      <div className="document-total">
        Total <strong>{money(doc.total, currency)}</strong>
      </div>
      {sale && !delivery && (
        <SalePayments
          sale={sale}
          busy={busy}
          disabled={!policy.writable || !active}
          mutate={mutate}
          action={action}
        />
      )}
      {delivery && (
        <section className="delivery-controls">
          <label className="check-row">
            <span>Escribir otro nombre en «Entregué conforme»</span>
            <input
              type="checkbox"
              checked={signature.mode === "otro"}
              onChange={(e) => {
                setSignature((p) => ({
                  ...p,
                  mode: e.target.checked ? "otro" : "asesor",
                }));
                if (e.target.checked) setSignatureOpen(true);
              }}
            />
          </label>
          <button
            className="text-button"
            onClick={() => setSignatureOpen(true)}
          >
            Nombre de quien entrega:{" "}
            {signature.mode === "sin_nombre"
              ? "Sin nombre"
              : signature.mode === "otro"
                ? signature.name || "Escribir nombre"
                : doc.sellerName}
          </button>
          {sale?.entregadaAt && (
            <p className="muted small">
              Entrega registrada el{" "}
              {new Date(sale.entregadaAt).toLocaleDateString("es-BO")}
            </p>
          )}
        </section>
      )}
      <DocumentOptions
        value={options}
        onChange={setOptions}
        disabled={busy || !policy.writable || !active}
        noteDisabled={!editable}
        kind={kind}
      />
      {sale && !delivery && canShowSalePaymentSummary(sale) && (
        <label className="check-row">
          <span>Incluir abonos en la nota de venta</span>
          <input
            type="checkbox"
            checked={showPayment}
            onChange={(e) => setShowPayment(e.target.checked)}
          />
        </label>
      )}
      <button
        className="button primary large preview-button"
        data-guide-target="preview"
        disabled={busy}
        onClick={openPreview}
      >
        {quote
          ? "Ver PDF de la cotización"
          : delivery
            ? "Ver PDF de la entrega"
            : "Ver PDF de la venta"}
      </button>
      {quote && quote.status !== "convertida" && (
        <button
          className="button outline large convert-button"
          disabled={busy || !policy.writable}
          onClick={convert}
        >
          Convertir en venta
        </button>
      )}
      {picker === "client" && editable && (
        <ClientPicker
          value={client}
          existing
          onClose={() => setPicker(null)}
          onSelect={async (value) => {
            await mutate("", "PATCH", { clientDetails: value });
          }}
        />
      )}
      {picker === "item" && editable && (
        <ItemPicker
          onClose={() => setPicker(null)}
          onAdd={async (line) => {
            await mutate("/items", "POST", itemPayload(line));
          }}
        />
      )}
      {signatureOpen && (
        <Modal
          title="Entregué conforme"
          onClose={() => setSignatureOpen(false)}
          footer={
            <button
              className="button primary"
              onClick={() => setSignatureOpen(false)}
              disabled={signature.mode === "otro" && !signature.name.trim()}
            >
              Aplicar
            </button>
          }
        >
          <div className="signature-options">
            {(
              [
                ["asesor", "Nombre del asesor"],
                ["otro", "Otro nombre"],
                ["sin_nombre", "Sin nombre"],
              ] as const
            ).map(([value, label]) => (
              <label className="check-row" key={value}>
                <span>{label}</span>
                <input
                  type="radio"
                  name="delivery-signature"
                  value={value}
                  checked={signature.mode === value}
                  onChange={() => setSignature((p) => ({ ...p, mode: value }))}
                />
              </label>
            ))}
            {signature.mode === "otro" && (
              <label className="inline-field">
                Nombre de quien entrega
                <input
                  value={signature.name}
                  maxLength={150}
                  onChange={(e) =>
                    setSignature((p) => ({ ...p, name: e.target.value }))
                  }
                />
              </label>
            )}
          </div>
        </Modal>
      )}
    </main>
  );
}

function SalePayments({
  sale,
  busy,
  disabled,
  mutate,
  action,
}: {
  sale: SaleDetail;
  busy: boolean;
  disabled: boolean;
  mutate(
    suffix: string,
    method: "POST" | "PATCH" | "DELETE",
    body?: unknown,
  ): Promise<unknown>;
  action(job: () => Promise<unknown>): void;
}) {
  const { business } = useWorkspace(),
    feedback = useFeedback(),
    [amount, setAmount] = useState(""),
    [note, setNote] = useState("");
  const paid =
      sale.estadoPago === "pagado" && sale.metodoPago !== "por_pagar"
        ? sale.total
        : sale.totalPagado,
    balance = Math.max(0, sale.total - paid),
    currency = business?.moneda || "Bs.";
  const payment = () =>
    action(async () => {
      const value = Number(amount);
      if (!Number.isFinite(value) || value <= 0 || value > balance + 0.005)
        throw Error("Escribe un abono mayor a 0 que no supere el saldo.");
      await mutate("/payments", "POST", {
        monto: value,
        nota: note.trim() || null,
      });
      setAmount("");
      setNote("");
      feedback.show({
        title: "Abono registrado",
        message: "El saldo de la venta está actualizado.",
        tone: "success",
      });
    });
  const [receiptBusy, setReceiptBusy] = useState(false);
  const receipt = (file: File) =>
    action(async () => {
      setReceiptBusy(true);
      try {
        const base64 = await imageData(file);
        await mutate("/receipt", "POST", { base64, ext: "jpg" });
        feedback.show({
          title: "Comprobante guardado",
          message: "La imagen quedó vinculada a esta venta.",
          tone: "success",
        });
      } finally {
        setReceiptBusy(false);
      }
    });
  return (
    <section className="sale-payments">
      <h2>Estado de pago</h2>
      <div className="payment-methods">
        {Object.entries(paymentLabels).map(([key, label]) => (
          <button
            aria-pressed={sale.metodoPago === key}
            disabled={busy || disabled}
            key={key}
            onClick={() =>
              action(() =>
                mutate("", "PATCH", { metodoPago: key as SaleMetodoPago }),
              )
            }
          >
            {label}
          </button>
        ))}
      </div>
      {(sale.metodoPago === "qr" || sale.metodoPago === "transferencia") && (
        <div className="receipt-controls">
          {mediaPath(sale.comprobanteUrl) && (
            <a
              href={mediaPath(sale.comprobanteUrl)!}
              target="_blank"
              rel="noreferrer"
            >
              <img
                className="receipt-image"
                src={mediaPath(sale.comprobanteUrl)!}
                alt="Comprobante de pago"
              />
            </a>
          )}
          <label className="button secondary receipt-picker">
            {receiptBusy
              ? "Subiendo comprobante…"
              : sale.comprobanteUrl
                ? "Cambiar comprobante"
                : "Adjuntar comprobante"}
            <input
              type="file"
              accept="image/*"
              disabled={busy || disabled || receiptBusy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) receipt(file);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      )}
      <section className="settings-card">
        <h3>Pagos</h3>
        <progress
          aria-label="Porcentaje pagado"
          max={Math.max(sale.total, 1)}
          value={paid}
        />
        <p>
          Pagado {money(paid, currency)} de {money(sale.total, currency)} ·
          Saldo {money(balance, currency)}
        </p>
        {sale.payments.length ? (
          sale.payments.map((p) => (
            <div className="payment-row" key={p.id}>
              <span>
                {new Date(p.createdAt).toLocaleDateString("es-BO")} ·{" "}
                {money(p.monto, currency)}
                {p.nota ? " · " + p.nota : ""}
              </span>
              <button
                className="icon-button danger"
                disabled={busy || disabled}
                aria-label={"Eliminar abono " + p.id}
                onClick={() =>
                  feedback.show({
                    title: "Eliminar abono",
                    message: "Se recalculará el saldo de esta venta.",
                    tone: "error",
                    actionLabel: "Eliminar",
                    action: async () => {
                      await mutate("/payments/" + p.id, "DELETE");
                    },
                  })
                }
              >
                <Icon name="trash" />
              </button>
            </div>
          ))
        ) : (
          <p className="muted small">Aún no hay abonos registrados.</p>
        )}
        {balance > 0.009 && (
          <>
            <div className="add-payment">
              <label className="inline-field">
                <span className="sr-only">Monto del abono</span>
                <input
                  aria-label="Monto del abono"
                  type="number"
                  step="any"
                  min="0"
                  placeholder="Monto del abono"
                  disabled={busy || disabled}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <button
                className="button primary"
                disabled={busy || disabled}
                onClick={payment}
              >
                + Registrar
              </button>
            </div>
            <label className="inline-field">
              Nota del abono (opcional)
              <input
                maxLength={500}
                disabled={busy || disabled}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </>
        )}
      </section>
    </section>
  );
}
