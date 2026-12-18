import type { useWorkspace } from "../context/WorkspaceContext";
import type {
  AssistantChatReply,
  AssistantChatTurn,
} from "../../../api/src/contracts/assistantChat";
import {
  ASSISTANT_TURN_LIMIT,
  ASSISTANT_MEMORY_LIMIT,
  type AssistantConversationContent,
  type AssistantMemory,
  type AssistantRemoteThread,
  type AssistantStoredTurn,
} from "../../../api/src/contracts/assistantHistory";
import type { AssistantWorkflowArtifact } from "../../../api/src/contracts/assistantWorkflow";
import type {
  AssistantDocument,
  AssistantWrite,
} from "../../../mobile/src/lib/assistantBusiness";
import type { AssistantProductFields } from "../../../api/src/contracts/assistantState";
import { WebApiError } from "./api";

export type AssistantRequest = ReturnType<typeof useWorkspace>["request"];
export type AssistantCapabilities = {
  enabled: boolean;
  businessTools?: boolean;
  historySync?: boolean;
  documentTools?: boolean;
  productSheets?: boolean;
  workflows?: boolean;
  inventoryTools?: boolean;
  fileImports?: boolean;
  voice?: boolean;
  stateful?: boolean;
};
export type WebAssistantThread = AssistantConversationContent & {
  revision: number;
  updatedAt: string;
  dirty?: boolean;
};
export type AssistantProductReview = {
  state: "review";
  name: string | null;
  price: number | null;
  fields?: AssistantProductFields;
  candidates: { id: number; name: string; price: number }[];
};
export type AssistantProductResponse =
  | AssistantProductReview
  | { state: "saved"; product: { id: number; name: string } };
export type AssistantCompleted = {
  message: string;
  links?: AssistantDocument[];
  artifact?: AssistantWorkflowArtifact;
};
export const assistantPath = "/api/assistant";
export const assistantAttachmentAccept =
  "image/jpeg,image/png,image/webp,.pdf,.csv,.xlsx";
export const workScope = "lumis-web-assistant:";
export const isAssistantRevoked = (error: unknown) =>
  error instanceof WebApiError &&
  (error.status === 401 ||
    error.code === "ASSISTANT_DISABLED" ||
    error.code === "SESSION_CHANGED");
export const uncertainAssistantWrite = (error: unknown) =>
  error instanceof WebApiError && (error.status === 0 || error.status >= 500);

const contextLimit = 7;
function excerpt(turns: AssistantStoredTurn[]) {
  return turns
    .map(
      (turn) =>
        (turn.role === "user" ? "Usuario: " : "Lumis: ") +
        turn.text +
        (turn.context ? " · " + turn.context : ""),
    )
    .join("\n");
}
export function assistantThread(
  previous: WebAssistantThread | undefined,
  id: string,
  turns: AssistantStoredTurn[],
  patch?: Partial<AssistantMemory>,
): WebAssistantThread {
  const memory = { ...previous?.memory, ...patch };
  if (turns.length > ASSISTANT_TURN_LIMIT) {
    memory.summary = [
      memory.summary,
      excerpt(turns.slice(0, -ASSISTANT_TURN_LIMIT)),
    ]
      .filter(Boolean)
      .join("\n")
      .slice(-ASSISTANT_MEMORY_LIMIT);
  }
  return {
    id,
    title:
      previous?.title ??
      (turns.find((turn) => turn.role === "user")?.text || "Conversación")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 64),
    turns: turns.slice(-ASSISTANT_TURN_LIMIT),
    memory,
    changeId: crypto.randomUUID(),
    revision: previous?.revision ?? 0,
    updatedAt: new Date().toISOString(),
    dirty: true,
  };
}
export function companionContext(
  thread: WebAssistantThread | undefined,
  messages: AssistantStoredTurn[],
  memory?: Partial<AssistantMemory>,
) {
  const summary = [
    thread?.memory.summary,
    excerpt(messages.slice(0, -contextLimit)),
  ]
    .filter(Boolean)
    .join("\n")
    .slice(-ASSISTANT_MEMORY_LIMIT);
  const turns: AssistantChatTurn[] = messages
    .slice(-contextLimit)
    .map(({ role, text, context }) => ({
      role,
      text: (text + (context ? "\n" + context : "")).slice(0, 1000),
    }));
  return {
    turns,
    memory: { ...thread?.memory, ...memory, ...(summary ? { summary } : {}) },
  };
}
export function storeConversation(
  thread: WebAssistantThread,
): AssistantConversationContent {
  return {
    id: thread.id,
    changeId: thread.changeId,
    title: thread.title,
    memory: thread.memory,
    turns: thread.turns.map(({ role, text, attachmentLabel, context }) => ({
      role,
      text: text.slice(0, 1000),
      ...(attachmentLabel
        ? { attachmentLabel: attachmentLabel.slice(0, 255) }
        : {}),
      ...(context ? { context: context.slice(0, 350) } : {}),
    })),
  };
}
export function mergeRemoteThreads(
  local: WebAssistantThread[],
  remote: AssistantRemoteThread[],
) {
  const result = new Map(
    remote.map((thread) => [thread.id, thread as WebAssistantThread]),
  );
  for (const thread of local) {
    if (
      thread.dirty ||
      (result.get(thread.id)?.revision ?? -1) <= thread.revision
    )
      result.set(thread.id, thread);
  }
  return [...result.values()].sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
}
export function replyTurn(reply: AssistantChatReply): AssistantStoredTurn {
  return { role: "assistant", text: reply.text.slice(0, 1000) };
}

export async function executeAssistantWrite(
  request: AssistantRequest,
  task: AssistantWrite,
  id: string,
  signal: AbortSignal,
): Promise<AssistantCompleted> {
  const send = async <T>(path: string, body: unknown, baseVersion?: string) =>
    (
      await request<T>(path, {
        method: "POST",
        body,
        signal,
        timeoutMs: 45000,
        operationId: id,
        assistantTaskId: task.kind,
        baseVersion,
      })
    ).data;
  const receipt = async (error: unknown) => {
    if (signal.aborted || !uncertainAssistantWrite(error)) throw error;
    const result = await request<{
      task: string;
      quoteId: number | null;
      saleId: number | null;
    }>(assistantPath + "/tasks/receipts/" + id, { signal }).catch(() => null);
    if (result?.data.task !== task.kind) throw error;
    return result.data;
  };
  const document = (
    kind: "sale" | "quote",
    resultId: number,
    message: string,
  ): AssistantCompleted => ({
    message,
    artifact: { kind, id: resultId },
    links: [
      {
        kind,
        id: resultId,
        label: kind === "sale" ? "Ver venta" : "Ver cotización",
      },
      { kind, id: resultId, label: "Ver PDF", preview: true },
    ],
  });
  switch (task.kind) {
    case "edit_inventory": {
      const { updated } = await send<{ updated: unknown[] }>(
        assistantPath + "/tasks/inventory-changes",
        { operationId: id, changes: task.changes },
      );
      return {
        message: "Cambios guardados en " + updated.length + " producto(s).",
      };
    }
    case "change_prices": {
      const { products } = await send<{ products: unknown[] }>(
        assistantPath + "/tasks/prices",
        { operationId: id, changes: task.changes },
      );
      return {
        message: "Precios actualizados en " + products.length + " producto(s).",
      };
    }
    case "draft_quote": {
      const { kind: _kind, total: _total, ...fields } = task;
      const resultId = await send<{ quote: { id: number } }>("/api/quotes", {
        ...fields,
        solicitud_id: id,
      }).then(
        (result) => result.quote.id,
        async (error) =>
          (await receipt(error)).quoteId || Promise.reject(error),
      );
      return document(
        "quote",
        resultId,
        "Cotización #" + resultId + " guardada como borrador.",
      );
    }
    case "draft_sale": {
      const {
        kind: _kind,
        total: _total,
        paymentMethod,
        initialPayment,
        includeSeal,
        ...fields
      } = task;
      const resultId = await send<{ sale: { id: number } }>("/api/sales", {
        ...fields,
        metodoPago: paymentMethod,
        includeSello: includeSeal,
        pagoInicial: initialPayment,
      }).then(
        (result) => result.sale.id,
        async (error) => (await receipt(error)).saleId || Promise.reject(error),
      );
      return document("sale", resultId, "Venta #" + resultId + " guardada.");
    }
    case "edit_quote":
    case "edit_sale": {
      const kind = task.kind === "edit_quote" ? "quote" : "sale";
      await send(
        "/api/" +
          (kind === "quote" ? "quotes/" : "sales/") +
          task.id +
          "/assistant-edit",
        { patch: task.patch, changes: task.changes },
        task.version,
      ).catch(async (error) => {
        const result = await receipt(error);
        if ((kind === "quote" ? result.quoteId : result.saleId) !== task.id)
          throw error;
      });
      return document(
        kind,
        task.id,
        (kind === "quote" ? "Cotización" : "Venta") +
          " #" +
          task.id +
          " actualizada.",
      );
    }
    case "convert_quote": {
      const resultId = await send<{ sale: { id: number } }>(
        "/api/sales/from-quote",
        {
          quoteId: task.id,
          metodoPago: task.paymentMethod,
          pagoInicial: task.initialPayment,
        },
        task.version,
      ).then(
        (result) => result.sale.id,
        async (error) => {
          const result = await receipt(error);
          if (result.quoteId !== task.id || !result.saleId) throw error;
          return result.saleId;
        },
      );
      return document(
        "sale",
        resultId,
        "Cotización #" + task.id + " convertida en venta #" + resultId + ".",
      );
    }
    case "add_payment":
      await send(
        "/api/sales/" + task.id + "/payments",
        { monto: task.monto },
        task.version,
      ).catch(async (error) => {
        if ((await receipt(error)).saleId !== task.id) throw error;
      });
      return {
        message: "Abono registrado en la venta #" + task.id + ".",
        links: [{ kind: "sale", id: task.id, label: "Ver venta y saldo" }],
      };
    case "delivery":
      if (!task.delivered)
        await send(
          "/api/sales/" + task.id + "/deliver",
          {},
          task.version,
        ).catch(async (error) => {
          if ((await receipt(error)).saleId !== task.id) throw error;
        });
      return {
        message: "Nota de entrega lista.",
        links: [
          {
            kind: "delivery",
            id: task.id,
            label: "Ver nota de entrega",
            preview: true,
          },
        ],
      };
    case "edit_supplier":
    case "receive_lot":
      await send("/api/modules/recepcion/catalog/sync", task.operation);
      return {
        message:
          task.kind === "receive_lot"
            ? "Lote registrado en Recepción."
            : "Proveedor actualizado en Recepción.",
      };
  }
}
