import { useEffect, useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { useWorkspace } from "../context/WorkspaceContext";
import { useResource } from "../lib/useResource";
import {
  basePath,
  screenPath,
  money,
  dateLabel,
  documentMatches,
  quoteStatuses,
  type Kind,
  type Quote,
  type Sale,
} from "../lib/commerce";
import { PageHeader, Loading, ErrorCard } from "./AppElements";
import { Icon } from "./Icon";
import { useFeedback } from "./Feedback";
import { DocumentActionsCard } from './DocumentActionsCard';

export function DocumentList({ kind }: { kind: Kind }) {
  const { tutorial } = useLocalSearchParams<{ tutorial?: string }>();
  const guidedDetail = tutorial === (kind === 'quote' ? 'quote-detail' : 'sale-detail') || tutorial === 'pdf';
  const { request, business, policy, license, licenseStore } = useWorkspace(),
    feedback = useFeedback(),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all"),
    [menu, setMenu] = useState<number | null>(null);
  const resource = useResource(async (signal) => {
    const { data } = await request<{ quotes?: Quote[]; sales?: Sale[] }>(
      basePath(kind) +
        (kind === "sale" && filter === "anulada" ? "?estadoVenta=anulada" : ""),
      { signal },
    );
    return data.quotes ?? data.sales ?? [];
  });
  const { refresh } = resource;
  const cancelled = kind === "sale" && filter === "anulada";
  useEffect(() => {
    if (menu === null) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest(`[data-document-card="${kind}-${menu}"]`)) setMenu(null);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [menu, kind]);
  useEffect(() => {
    void refresh();
  }, [cancelled, refresh]);
  const route = screenPath(kind);
  const rows = (resource.data ?? [])
    .filter((row) => documentMatches(row, search))
    .filter(
      (row) =>
        filter === "all" ||
        filter === "anulada" ||
        (kind === "quote"
          ? (row as Quote).status === filter
          : (row as Sale).estadoPago === filter),
    );
  const act = (
    row: Quote | Sale,
    action: "duplicate" | "delete" | "anular",
  ) => {
    if (action !== "duplicate" && !license?.features.editDocuments) {
      feedback.show({
        title: "Edición Pro",
        message:
          "Modificar documentos guardados está disponible en Pro y Plus.",
        tone: "info",
      });
      return;
    }
    const operationId = crypto.randomUUID();
    feedback.show({
      title:
        action === "duplicate"
          ? "Duplicar documento"
          : action === "delete"
            ? "Eliminar documento"
            : "Anular venta",
      tone: action === "duplicate" ? "info" : "error",
      message:
        action === "duplicate"
          ? "Se creará una copia con un número nuevo."
          : action === "delete"
            ? "Se eliminará este documento. Esta acción no se puede deshacer."
            : "La venta quedará anulada y conservará su historial.",
      actionLabel:
        action === "duplicate"
          ? "Duplicar"
          : action === "delete"
            ? "Eliminar"
            : "Anular",
      action: async () => {
        const { data } = await request<{
          quote?: { id: number };
          sale?: { id: number };
        }>(
          basePath(kind) +
            "/" +
            row.id +
            (action === "delete" ? "" : "/" + action),
          {
            method: action === "delete" ? "DELETE" : "POST",
            operationId,
          },
        );
        await resource.refresh();
        void licenseStore.refresh();
        setMenu(null);
        const id = data?.quote?.id ?? data?.sale?.id;
        if (id) router.push(`${route}/${id}`);
      },
    });
  };
  return (
    <main className="app-page page-enter commerce-page document-list-page">
      <PageHeader title={kind === "quote" ? "Cotizaciones" : "Ventas"} />
      {guidedDetail && <p className="muted small">Abre un documento para ver esta guía.</p>}
      <label className="search-field">
        <span className="sr-only">Buscar por cliente, número o vendedor</span>
        <input
          aria-label="Buscar por cliente, número o vendedor"
          placeholder="Buscar por cliente, número o vendedor"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <div className="filter-pills" aria-label="Filtrar documentos">
        {(kind === "quote"
          ? [
              ["all", "Todas"],
              ["borrador", "Borrador"],
              ["aprobada", "Aprobadas"],
              ["rechazada", "Rechazadas"],
              ["convertida", "Convertidas"],
            ]
          : [
              ["all", "Todas"],
              ["pagado", "Pagadas"],
              ["por_cobrar", "Por cobrar"],
              ["anulada", "Anuladas"],
            ]
        ).map(([value, label]) => (
          <button
            key={value}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {resource.loading ? (
        <Loading message="Cargando documentos…" />
      ) : resource.error ? (
        <ErrorCard
          message={resource.error}
          onRetry={() => void resource.refresh()}
        />
      ) : rows.length ? (
        <div className="document-list">
          {rows.map((row, index) => {
            const status =
              kind === "quote"
                ? quoteStatuses[(row as Quote).status]
                : (row as Sale).estado === "anulada"
                  ? "Anulada"
                  : (row as Sale).estadoPago === "pagado"
                    ? "Pagado"
                    : "Por cobrar";
            return (
              <DocumentActionsCard key={row.id} id={kind + '-' + row.id} order={index}
                label={(kind === 'quote' ? 'la cotización ' : 'la venta ') + (row.number ?? row.id)} open={menu === row.id}
                onOpenChange={open => setMenu(open ? row.id : null)}
                onOpen={() => router.push(guidedDetail ? { pathname: `${route}/${row.id}${tutorial === 'pdf' ? '/preview' : ''}`, params: { tutorial } } : `${route}/${row.id}`)}
                actions={<>
                  <button type="button" onClick={() => router.push(`${route}/${row.id}/preview`)}><Icon name="eye" /><span>Ver PDF</span></button>
                  <button type="button" disabled={!policy.writable} onClick={() => act(row, 'duplicate')}><Icon name="copy" /><span>Duplicar</span></button>
                  {kind === 'sale' && (row as Sale).estado === 'activa' && <button type="button" disabled={!policy.writable} onClick={() => act(row, 'anular')}><Icon name="cancel" /><span>Anular</span></button>}
                  <button type="button" disabled={!policy.writable} onClick={() => act(row, 'delete')}><Icon name="trash" /><span>Eliminar</span></button>
                </>}>
                  <span className="document-card-top">
                    <small>
                      {kind === "quote" ? "COTIZACIÓN" : "NOTA DE VENTA"} N°{" "}
                      {row.number ?? row.id}
                    </small>
                    <small>{dateLabel(row.createdAt)}</small>
                  </span>
                  <span className="document-card-middle">
                    <strong>{row.clientName || "Sin Cliente"}</strong>
                    <strong>{money(row.total, business?.moneda)}</strong>
                  </span>
                  <span className="document-card-bottom">
                    <span>{row.sellerName}</span>
                    <span
                      className={
                        "status-chip " +
                        (kind === "quote"
                          ? (row as Quote).status
                          : (row as Sale).estadoPago)
                      }
                    >
                      {status}
                    </span>
                  </span>
              </DocumentActionsCard>
            );
          })}
        </div>
      ) : (
        <div className="empty-documents">
          <Icon name={kind === "quote" ? "quote" : "sale"} />
          <h2>
            {search
              ? "Sin resultados"
              : kind === "quote"
                ? "Aún no tienes cotizaciones"
                : "Aún no tienes ventas"}
          </h2>
          <p className="muted">
            {search
              ? "Prueba otro nombre o número."
              : "Pulsa + para crear tu primer documento."}
          </p>
        </div>
      )}
      <button
        className="commerce-fab"
        aria-label={kind === "quote" ? "Nueva cotización" : "Nueva venta"}
        disabled={!policy.writable}
        onClick={() => router.push(`${route}/new`)}
      >
        <Icon name="plus" />
      </button>
      {!policy.writable && (
        <p className="muted">Tu empresa está en modo consulta.</p>
      )}
    </main>
  );
}
