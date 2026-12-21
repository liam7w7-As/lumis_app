import { useEffect, useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { useWorkspace } from "../context/WorkspaceContext";
import { useResource } from "../lib/useResource";
import {
  basePath,
  screenPath,
  dateInput,
  documentDate,
  money,
  roundMoney,
  itemPayload,
  paymentLabels,
  type Kind,
  type Line,
  type DocumentClientDetails,
  type Agent,
  type Branch,
  type SaleMetodoPago,
} from "../lib/commerce";
import { PageHeader, ErrorCard } from "./AppElements";
import { useFeedback, errorMessage } from "./Feedback";
import { CommerceItems } from "./CommerceItems";
import { ClientPicker, ItemPicker } from "./CommercePickers";
import { DocumentOptions, blankOptions } from "./DocumentOptions";
import { QuoteScan } from "./QuoteScan";
import { useFormDraft, FormDraftStatus, draftField } from './FormDraft';

export function NewDocument({ kind }: { kind: Kind }) {
  const { tutorial } = useLocalSearchParams<{ tutorial?: string }>();
  const { request, user, business, policy, licenseStore } = useWorkspace(),
    feedback = useFeedback();
  const [savedForm, setSavedForm, draft] = useFormDraft('document.' + kind, () => ({
    lines: [] as Line[], client: null as DocumentClientDetails | null, clientId: null as number | null,
    branch: '', agent: '', day: dateInput(new Date().toISOString()), options: blankOptions(),
    method: 'efectivo' as SaleMetodoPago, initial: '', paymentNote: '', transfer: '', createdAt: new Date().toISOString(),
  }));
  const [lines, setLines] = draftField(savedForm, setSavedForm, 'lines');
  const [client, setClient] = draftField(savedForm, setSavedForm, 'client');
  const [clientId, setClientId] = draftField(savedForm, setSavedForm, 'clientId');
  const [branch, setBranch] = draftField(savedForm, setSavedForm, 'branch');
  const [agent, setAgent] = draftField(savedForm, setSavedForm, 'agent');
  const [day, setDay] = draftField(savedForm, setSavedForm, 'day');
  const [options, setOptions] = draftField(savedForm, setSavedForm, 'options');
  const [method, setMethod] = draftField(savedForm, setSavedForm, 'method');
  const [initial, setInitial] = draftField(savedForm, setSavedForm, 'initial');
  const [paymentNote, setPaymentNote] = draftField(savedForm, setSavedForm, 'paymentNote');
  const [transfer, setTransfer] = draftField(savedForm, setSavedForm, 'transfer');
  const { createdAt } = savedForm;
  const [picker, setPicker] = useState<"client" | "item" | null>(tutorial === 'clients' ? 'client' : tutorial === 'products' ? 'item' : null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const lookups = useResource(async (signal) => {
    const [agents, branches, number] = await Promise.all([
      request<{ agents: Agent[] }>("/api/agents", { signal }),
      request<{ branches: Branch[] }>("/api/branches", { signal }),
      request<{ nextNumber: number }>(basePath(kind) + "/next-number", {
        signal,
      }),
    ]);
    return {
      agents: agents.data.agents,
      branches: branches.data.branches,
      number: number.data.nextNumber,
    };
  });
  const total = roundMoney(lines.reduce((sum, l) => sum + l.subtotal, 0)),
    currency = business?.moneda || "Bs.";
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (draft.error && draft.dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft.error, draft.dirty]);
  const back = () => {
    if (!draft.error) {
      router.push(screenPath(kind));
      return;
    }
    feedback.show({
      title: "¿Salir del documento?",
      message: "Los cambios de este documento todavía no están guardados.",
      actionLabel: "Salir sin guardar",
      action: async () => router.push(screenPath(kind)),
    });
  };
  const save = async (preview: boolean) => {
    if (busy || !policy.writable) return;
    setBusy(true);
    setError("");
    try {
      if (!lines.length) throw Error("Agrega al menos un artículo.");
      const body = {
        createdAt: documentDate(day, createdAt),
        clientId,
        branchId: branch ? Number(branch) : null,
        ...(client ? { clientDetails: client } : {}),
        items: lines.map(itemPayload),
        notes: options.notes.trim() || null,
        showNotes: options.showNotes,
        includeSignature: options.includeSignature,
        ...(kind === "quote"
          ? { includeSeal: options.includeSeal }
          : {
              includeSello: options.includeSeal,
              agentId: agent ? Number(agent) : null,
              metodoPago: method,
              notaPago: paymentNote || null,
              transferenciaNumero: transfer || null,
              ...(method === "por_pagar" && Number(initial) > 0
                ? { pagoInicial: Number(initial) }
                : {}),
            }),
      };
      if (kind === "sale" && method === "por_pagar" && initial.trim()) {
        const amount = Number(initial);
        if (!Number.isFinite(amount) || amount <= 0)
          throw Error("El abono inicial debe ser mayor a 0, o deja el campo vacío.");
        if (amount > total) throw Error("El abono inicial no puede superar el total.");
      }
      const { data } = await request<{
        quote?: { id: number };
        sale?: { id: number };
      }>(basePath(kind), {
        method: "POST",
        body,
        operationId: draft.operation(basePath(kind), body),
      });
      const id = data.quote?.id ?? data.sale?.id;
      if (!id) throw Error("El servidor no confirmó el documento guardado.");
      draft.clear();
      void licenseStore.refresh();
      router.replace(`${screenPath(kind)}/${id}${preview ? "/preview" : ""}`);
    } catch (cause) {
      setError(errorMessage(cause));
      feedback.show({
        title: "No se pudo guardar",
        message: errorMessage(cause),
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  };
  const remove = (line: Line) =>
    setLines((prev) => prev.filter((l) => l.key !== line.key));
  const move = (line: Line, direction: -1 | 1) =>
    setLines((prev) => {
      const result = [...prev],
        i = result.findIndex((l) => l.key === line.key),
        next = i + direction;
      if (next < 0 || next >= result.length) return prev;
      [result[i], result[next]] = [result[next], result[i]];
      return result;
    });
  return (
    <main className="app-page page-enter commerce-page">
      <PageHeader
        title={kind === "quote" ? "Nueva cotización" : "Nueva venta"}
        onBack={back}
      >
        <button
          className="button primary header-save"
          disabled={busy || !policy.writable}
          onClick={() => void save(false)}
        >
          {busy ? "Guardando…" : "Guardar"}
        </button>
      </PageHeader>
      <FormDraftStatus draft={draft} disabled={busy} />
      <div className="document-meta-line">
        <label className="date-field">
          Fecha{" "}
          <input
            aria-label="Fecha del documento"
            type="date"
            value={day}
            disabled={busy || !policy.writable}
            onChange={(e) => setDay(e.target.value)}
          />
        </label>
        <small>
          {kind === "quote" ? "COTIZACIÓN" : "NOTA DE VENTA"} N°{" "}
          {lookups.data?.number ?? "…"}
        </small>
      </div>
      <section className="seller-branch">
        <div>
          <strong>Vendedor</strong>
          {kind === "sale" ? (
            <select
              aria-label="Vendedor"
              disabled={busy}
              value={agent}
              onChange={(e) => setAgent(e.target.value)}
            >
              <option value="">{user.name}</option>
              {lookups.data?.agents
                .filter((a) => a.accountId !== user.id)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
          ) : (
            <span>{user.name}</span>
          )}
        </div>
        <div>
          <strong>Sucursal</strong>
          <select
            aria-label="Sucursal"
            value={branch}
            disabled={busy}
            onChange={(e) => setBranch(e.target.value)}
          >
            <option value="">Seleccionar</option>
            {lookups.data?.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
      </section>
      {lookups.error && (
        <ErrorCard
          message={lookups.error}
          onRetry={() => void lookups.refresh()}
        />
      )}
      {client ? (
        <section className="document-client">
          <span className="muted small">Cliente / Empresa</span>
          <button
            disabled={busy || !policy.writable}
            onClick={() => setPicker("client")}
          >
            <strong>{client.name}</strong>
            <span>Cambiar ›</span>
          </button>
        </section>
      ) : (
        <button
          className="button primary large add-client"
          disabled={busy || !policy.writable}
          onClick={() => setPicker("client")}
        >
          + Añadir cliente
        </button>
      )}
      {kind === "quote" && (
        <button
          className="scan-entry"
          disabled={busy || !policy.writable}
          onClick={() => setScanOpen(true)}
        >
          <strong>Escaneo mágico</strong>
          <small>Convierte fotos o páginas de un PDF en artículos</small>
        </button>
      )}
      <CommerceItems
        lines={lines}
        currency={currency}
        editable={policy.writable}
        busy={busy}
        onSave={(line) =>
          setLines((prev) => prev.map((l) => (l.key === line.key ? line : l)))
        }
        onDelete={remove}
        onDuplicate={(line) =>
          setLines((prev) =>
            prev.length < 200
              ? [...prev, { ...line, key: crypto.randomUUID() }]
              : prev,
          )
        }
        onMove={move}
        onLocked={() => {}}
      />
      <button
        className="button outline large add-product"
        disabled={busy || !policy.writable || lines.length >= 200}
        onClick={() => setPicker("item")}
      >
        + Añadir artículo
      </button>
      <div className="document-total">
        Total <strong>{money(total, currency)}</strong>
      </div>
      {kind === "sale" && (
        <section className="new-payment">
          <h2>Estado de pago</h2>
          <div className="payment-methods">
            {Object.entries(paymentLabels).map(([key, label]) => (
              <button
                key={key}
                disabled={busy}
                aria-pressed={method === key}
                onClick={() => setMethod(key as SaleMetodoPago)}
              >
                {label}
              </button>
            ))}
          </div>
          {method === "por_pagar" && (
            <label className="inline-field">
              Abono inicial (opcional)
              <input
                type="number"
                min="0"
                step="any"
                value={initial}
                onChange={(e) => setInitial(e.target.value)}
              />
            </label>
          )}
          {method === "efectivo" && (
            <label className="inline-field">
              Nota del pago (opcional)
              <input
                maxLength={500}
                value={paymentNote}
                onChange={(e) => setPaymentNote(e.target.value)}
              />
            </label>
          )}
          {method === "transferencia" && (
            <label className="inline-field">
              Número de transferencia (opcional)
              <input
                maxLength={50}
                value={transfer}
                onChange={(e) => setTransfer(e.target.value)}
              />
            </label>
          )}
        </section>
      )}
      <DocumentOptions
        value={options}
        onChange={setOptions}
        disabled={busy || !policy.writable}
        kind={kind}
      />
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {!policy.writable && (
        <p className="field-error">
          Tu empresa está en modo consulta. Revisa tu plan para crear
          documentos.
        </p>
      )}
      <button
        className="button primary large"
        disabled={busy || !policy.writable}
        onClick={() => void save(true)}
      >
        {busy ? "Guardando…" : "Guardar y ver PDF"}
      </button>
      {picker === "client" && policy.writable && (
        <ClientPicker
          value={client}
          onClose={() => setPicker(null)}
          onSelect={(value, id) => {
            setClient(value);
            setClientId(id);
          }}
        />
      )}
      {picker === "item" && policy.writable && (
        <ItemPicker
          onClose={() => setPicker(null)}
          onAdd={(line) => {
            setLines((prev) => [...prev, line]);
          }}
        />
      )}
      {scanOpen && policy.writable && (
        <QuoteScan
          capacity={200 - lines.length}
          onClose={() => setScanOpen(false)}
          onAdd={(items) => setLines((prev) => [...prev, ...items])}
        />
      )}
    </main>
  );
}
