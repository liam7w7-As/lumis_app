import { useCallback, useEffect, useRef, useState } from "react";
import { router } from "expo-router";
import { useWorkspace } from "../../context/WorkspaceContext";
import { errorMessage } from "../Feedback";
import { money, versionOf } from "../../lib/commerce";
import { catalogJpeg } from "../../lib/catalogMedia";
import {
  assistantPath,
  assistantThread,
  companionContext,
  executeAssistantWrite,
  isAssistantRevoked,
  replyTurn,
  uncertainAssistantWrite,
  type AssistantCapabilities,
  type AssistantCompleted,
  type AssistantProductResponse,
  type AssistantProductReview,
} from "../../lib/assistant";
import {
  attachmentKind,
  importPath,
  importSourceName,
  readAssistantImport,
} from "../../lib/assistantImport";
import { WebApiError } from "../../lib/api";
import {
  prepareAssistantBusinessTask,
  type AssistantBusinessResult,
  type AssistantDocument,
  type AssistantReference,
  type AssistantWrite,
} from "../../../../mobile/src/lib/assistantBusiness";
import {
  advanceAssistantWorkflow,
  createAssistantWorkflow,
  resolveAssistantWorkflowStep,
} from "../../../../mobile/src/lib/assistantWorkflow";
import type {
  AssistantChatReply,
  AssistantTask,
} from "../../../../api/src/contracts/assistantChat";
import type { AssistantInventoryReference } from "../../../../api/src/contracts/assistantInventory";
import type {
  AssistantMemory,
  AssistantStoredTurn,
} from "../../../../api/src/contracts/assistantHistory";
import type {
  AssistantWorkflow,
  AssistantWorkflowArtifact,
} from "../../../../api/src/contracts/assistantWorkflow";
import type {
  AssistantImportIntent,
  AssistantImportReview,
} from "../../../../api/src/contracts/assistantImport";
import type { SupplierCatalogSnapshot } from "../../../../api/src/contracts/supplierCatalog";
import {
  ASSISTANT_PHOTO_LIMIT,
  mergeAssistantProductFields,
  type AssistantProductDraft,
  type AssistantProductFields,
} from "../../../../api/src/contracts/assistantState";
import { useHistory } from "./useHistory";
import { useVoice } from "./useVoice";

const chatError = (cause: unknown) => {
  const message = errorMessage(cause);
  return /Loading module|Failed to fetch dynamically imported module/i.test(
    message,
  )
    ? "Lumis web se actualizó. Recarga la página y vuelve a abrir este chat desde el historial."
    : message;
};

type Attachment = {
  files: File[];
  kind: "photo" | "pdf" | "excel";
  photos?: string[];
  scanId: string;
};
type Review = {
  task: AssistantTask;
  result: AssistantBusinessResult;
  page: number;
  photo?: string;
};
type ImportMode = "catalog" | "purchase";
type AttachmentPurpose = "message" | "resume" | ImportMode;
type ProductWrite = AssistantProductFields & {
  operationId: string;
  scanId?: string;
  photoBase64?: string;
  createSeparate?: boolean;
};
type Pdf = { bytes: Uint8Array; name: string };

const noCatalog: SupplierCatalogSnapshot = {
  suppliers: [],
  catalogs: [],
  items: [],
};
const resetMemory: Partial<AssistantMemory> = {
  lastTask: undefined,
  lastInventory: undefined,
  lastResult: undefined,
  productDraft: undefined,
  lastExecution: undefined,
  selectedProducts: [],
  selectedInventory: [],
  taskStatus: "cancelled",
};

export function useConversation({
  open,
  access,
  authorize,
  revoke,
  onClose,
  openPicker,
}: {
  open: boolean;
  access: AssistantCapabilities;
  authorize(): Promise<boolean>;
  revoke(): void;
  onClose(): void;
  openPicker(): void;
}) {
  const { request, user, business, policy, licenseStore } = useWorkspace();
  const currency = business?.moneda || "Bs.";
  const canImport = access.fileImports === true && policy.company;
  const writable = policy.writable;
  const [activeId, setActiveId] = useState<string | null>(null),
    [showHistory, setShowHistory] = useState(false);
  const [draft, setDraft] = useState(""),
    [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null),
    [sent, setSent] = useState<Attachment | null>(null);
  const [sentTurn, setSentTurn] = useState<number | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [completion, setCompletion] = useState<AssistantCompleted | null>(null),
    [pdf, setPdf] = useState<Pdf | null>(null);
  const [workflow, setWorkflow] = useState<AssistantWorkflow | undefined>();
  const [productReview, setProductReview] =
    useState<AssistantProductReview | null>(null);
  const [productFields, setProductFields] = useState({
    name: "",
    price: "",
    existing: "",
    photoIndex: 1,
  });
  const [pendingWrite, setPendingWrite] = useState<{
    id: string;
    task: AssistantWrite;
  } | null>(null);
  const [pendingProduct, setPendingProduct] = useState<ProductWrite | null>(
    null,
  );
  const [importReview, setImportReview] =
    useState<AssistantImportReview | null>(null);
  const [importFiles, setImportFiles] = useState<File[]>([]);
  const [catalogs, setCatalogs] = useState(noCatalog.catalogs);
  const [pendingImport, setPendingImport] = useState<{
    id: string;
    revision: number;
    operationId: string;
  } | null>(null);
  const [importNotice, setImportNotice] = useState("");
  const [paused, setPaused] = useState(false);
  const operation = useRef<AbortController | null>(null),
    reading = useRef<AbortController | null>(null);
  const purpose = useRef<AttachmentPurpose>("message");
  const onFork = useCallback((oldId: string, newId: string) => {
    setActiveId((id) => (id === oldId ? newId : id));
  }, []);
  const history = useHistory(
    request,
    !!access.historySync,
    open && !busy,
    revoke,
    onFork,
  );
  const thread = history.threads.find((item) => item.id === activeId);
  const turns = thread?.turns ?? [];
  const productDraft = thread?.memory.productDraft;
  const selected = thread?.memory.selectedProducts ?? [];
  const inventory = thread?.memory.selectedInventory ?? [];
  const importId = thread?.memory.importId;
  const voice = useVoice(
    request,
    (text) =>
      setDraft((current) =>
        (current + (current.trim() ? " " : "") + text).slice(0, 1000),
      ),
    (cause) => {
      if (isAssistantRevoked(cause)) revoke();
      else setError(errorMessage(cause));
    },
  );
  const run = (
    label: string,
    action: (signal: AbortSignal) => Promise<void>,
    onFailure?: (cause: unknown) => void,
  ) => {
    if (operation.current) return;
    const controller = new AbortController(),
      { signal } = controller;
    operation.current = controller;
    setBusy(label);
    setError("");
    void action(signal)
      .catch((cause) => {
        if (signal.aborted) return;
        if (isAssistantRevoked(cause)) revoke();
        else {
          setError(chatError(cause));
          onFailure?.(cause);
        }
      })
      .finally(() => {
        if (operation.current === controller) {
          operation.current = null;
          setBusy("");
          void history.sync();
        }
      });
  };
  useEffect(
    () => () => {
      operation.current?.abort();
      reading.current?.abort();
    },
    [],
  );

  function commit(
    id: string,
    patch?: Partial<AssistantMemory>,
    messages?: AssistantStoredTurn[],
  ) {
    const previous = history.read(id);
    const entry = assistantThread(
      previous,
      id,
      messages ?? previous?.turns ?? [],
      patch,
    );
    history.commit(entry);
    return entry;
  }
  function append(id: string, text: string, patch?: Partial<AssistantMemory>) {
    return commit(id, patch, [
      ...(history.read(id)?.turns ?? []),
      { role: "assistant", text },
    ]);
  }
  async function assertAccess() {
    if (!(await authorize()))
      throw Error(
        "Conéctate para verificar tu acceso al asistente antes de guardar.",
      );
  }
  const notifyMutation = () => {
    window.dispatchEvent(new Event("lumis:assistant-changed"));
    void licenseStore.refresh();
  };
  function openDocument(link: AssistantDocument) {
    close();
    if (link.kind === "delivery")
      router.push({
        pathname: "/pos/[id]/preview",
        params: { id: String(link.id), type: "delivery" },
      });
    else
      router.push({
        pathname:
          link.kind === "quote"
            ? link.preview
              ? "/quotes/[id]/preview"
              : "/quotes/[id]"
            : link.preview
              ? "/pos/[id]/preview"
              : "/pos/[id]",
        params: { id: String(link.id) },
      });
  }
  function openCatalog(id: string) {
    close();
    router.push({
      pathname: "/mi-catalogo",
      params: { catalog: id, pdf: "1" },
    });
  }
  async function prepare(
    task: AssistantTask,
    id: string,
    signal: AbortSignal,
    page = 1,
    photo?: string,
  ) {
    setBusy("Consultando…");
    const snapshot =
      task.kind === "compare_catalog"
        ? (
            await request<{ snapshot: SupplierCatalogSnapshot }>(
              "/api/catalog/snapshot",
              { signal },
            )
          ).data.snapshot
        : noCatalog;
    const entry = history.read(id);
    const result = await prepareAssistantBusinessTask(task, {
      selected: entry?.memory.selectedProducts ?? [],
      page,
      admin: user.role === "admin",
      money: (value) => money(value, currency),
      catalog: snapshot,
      createId: () => crypto.randomUUID(),
      sheetPhoto: photo ? { base64: photo } : undefined,
      read: async <T>(target: string) => {
        const response = await request<T>(target, { signal });
        return { data: response.data, version: versionOf(response.headers) };
      },
    });
    signal.throwIfAborted();
    setReview({ task, result, page, photo });
    const message = result.message.slice(0, 350);
    const status = result.write || result.sheet ? "ready" : "needs_input";
    const patch: Partial<AssistantMemory> = {
      lastTask: task,
      taskStatus: "review",
      lastExecution: { action: task.kind, status, message },
    };
    if (task.kind === "find_inventory" || task.kind === "edit_inventory") {
      patch.lastInventory = {
        source: task.inventory?.source ?? null,
        query: task.inventory?.query ?? task.query ?? null,
        message,
        status: result.write
          ? "ready"
          : result.inventoryProducts?.length
            ? "found"
            : result.inventoryProducts
              ? "empty"
              : "needs_input",
        products: (result.inventoryProducts ?? [])
          .slice(0, 8)
          .map(({ source, id, name }) => ({
            source,
            id,
            name: name.slice(0, 150),
          })),
      };
    } else if (task.kind === "find_products" || task.kind === "change_prices") {
      patch.lastResult = {
        kind: task.kind,
        source: "articles",
        query: task.query ?? null,
        message,
        status: result.write
          ? "ready"
          : result.products?.length
            ? "found"
            : result.products
              ? "empty"
              : "needs_input",
        products: (result.products ?? [])
          .slice(0, 8)
          .map(({ id, name, price }) => ({
            id,
            name: name.slice(0, 150),
            price,
          })),
      };
    }
    const log = (history.read(id)?.turns ?? []).slice();
    const last = log.at(-1);
    const context = [message, ...(result.lines?.slice(0, 5) ?? [])]
      .join(" · ")
      .slice(0, 350);
    if (last?.role === "assistant") log[log.length - 1] = { ...last, context };
    commit(id, patch, log);
  }
  function rememberFailure(id: string, action: string, cause: unknown) {
    if (history.read(id))
      commit(id, {
        lastExecution: {
          action,
          status: "failed",
          message: errorMessage(cause).slice(0, 350),
        },
      });
  }
  async function nextStep(
    id: string,
    signal: AbortSignal,
    artifact?: AssistantWorkflowArtifact,
  ) {
    if (!workflow) return;
    const flow = advanceAssistantWorkflow(workflow, artifact);
    setWorkflow(flow);
    if (flow.completed < flow.total) {
      const step = resolveAssistantWorkflowStep(flow.steps[0], flow.artifacts);
      try {
        await prepare(step, id, signal);
      } catch (cause) {
        if (signal.aborted || isAssistantRevoked(cause)) throw cause;
        setError("El paso anterior quedó confirmado. " + errorMessage(cause));
        rememberFailure(id, step.kind, cause);
      }
    }
  }
  function confirmTask() {
    if (!activeId || !review) return;
    const id = activeId;
    if (review.result.sheet) {
      run("Generando ficha…", async (signal) => {
        await assertAccess();
        if (!business) throw Error("Vuelve a cargar los datos de tu empresa.");
        const proposal = review.result.sheet!;
        const { assistantSheet } = await import("../../lib/assistantSheet");
        const output = await assistantSheet(
          request,
          proposal,
          business,
          signal,
          review.photo,
        );
        setPdf(output);
        setReview(null);
        append(id, "Ficha técnica lista para revisar y compartir.", {
          taskStatus: "completed",
        });
        await nextStep(
          id,
          signal,
          proposal.product.source === "products"
            ? { kind: "product", id: Number(proposal.product.id) }
            : undefined,
        );
      });
      return;
    }
    if (!review.result.write) return;
    const queued = pendingWrite ?? {
      id: crypto.randomUUID(),
      task: review.result.write,
    };
    if (
      !writable &&
      !(queued.task.kind === "delivery" && queued.task.delivered)
    )
      return;
    run(
      "Confirmando…",
      async (signal) => {
        await assertAccess();
        setPendingWrite(queued);
        const result = await executeAssistantWrite(
          request,
          queued.task,
          queued.id,
          signal,
        );
        signal.throwIfAborted();
        setPendingWrite(null);
        setReview(null);
        setCompletion(result);
        append(id, result.message, {
          taskStatus: "completed",
          lastExecution: {
            action: queued.task.kind,
            status: "saved",
            message: result.message,
          },
        });
        notifyMutation();
        await nextStep(id, signal, result.artifact);
      },
      (cause) => {
        const unknown = uncertainAssistantWrite(cause);
        if (!unknown) setPendingWrite(null);
        else
          setError(
            "El servidor aún no confirmó el resultado. Pulsa «Verificar confirmación» para consultar el mismo envío.",
          );
        commit(id, {
          lastExecution: {
            action: queued.task.kind,
            status: unknown ? "outcome_unknown" : "failed",
            message: errorMessage(cause).slice(0, 350),
          },
        });
      },
    );
  }
  function showProduct(result: AssistantProductReview, photoIndex: number) {
    setProductReview(result);
    setProductFields({
      name: result.name ?? "",
      price: result.price == null ? "" : String(result.price),
      existing: result.candidates[0] ? String(result.candidates[0].id) : "",
      photoIndex,
    });
  }
  async function productSaved(
    id: string,
    product: { id: number; name: string },
    signal: AbortSignal,
    existing = false,
  ) {
    const current = history.read(id)?.memory.productDraft;
    append(
      id,
      (existing ? "El artículo ya existe: " : "Artículo registrado: ") +
        product.name +
        ".",
      {
        taskStatus: "completed",
        ...(current
          ? {
              productDraft: {
                ...current,
                status: "saved",
                productId: product.id,
              },
            }
          : {}),
        lastExecution: {
          action: "create_product",
          status: "saved",
          message: product.name,
        },
      },
    );
    setPendingProduct(null);
    setProductReview(null);
    if (!existing) notifyMutation();
    await nextStep(id, signal, { kind: "product", id: product.id });
  }
  async function prepareProduct(
    id: string,
    fields: AssistantProductFields | undefined,
    photoIndex: number,
    media: Attachment | null,
    signal: AbortSignal,
  ) {
    const old = history.read(id)?.memory.productDraft;
    let candidate: AssistantProductDraft =
      old && old.status !== "saved"
        ? {
            ...old,
            fields: mergeAssistantProductFields(old.fields, fields),
            photoIndex,
          }
        : {
            id: crypto.randomUUID(),
            fields: fields ?? {},
            receiptRead: false,
            status: "collecting",
            photoIndex,
          };
    if (media?.photos?.length && candidate.scanId !== media.scanId)
      candidate = {
        ...candidate,
        id: crypto.randomUUID(),
        scanId: media.scanId,
        receiptRead: false,
      };
    commit(id, { productDraft: candidate, taskStatus: "review" });
    if (media?.photos?.length && !candidate.receiptRead) {
      setBusy("Leyendo fotos del producto…");
      await request(assistantPath + "/product-sheet", {
        method: "POST",
        signal,
        timeoutMs: 85000,
        body: {
          scanId: media.scanId,
          base64: media.photos[0],
          additionalPhotos: media.photos.slice(1),
        },
      });
      void licenseStore.refresh();
      candidate = { ...candidate, receiptRead: true };
      commit(id, { productDraft: candidate });
    }
    const result = await request<AssistantProductResponse>(
      assistantPath + "/products",
      {
        method: "POST",
        signal,
        body: {
          ...candidate.fields,
          operationId: candidate.id,
          scanId: candidate.receiptRead ? candidate.scanId : undefined,
          preview: true,
        },
      },
    );
    if (result.data.state === "saved") {
      await productSaved(id, result.data.product, signal);
      return;
    }
    showProduct(result.data, photoIndex);
    commit(id, {
      productDraft: {
        ...candidate,
        fields: mergeAssistantProductFields(
          candidate.fields,
          result.data.fields ?? {
            name: result.data.name,
            price: result.data.price,
          },
        ),
        status: "review",
      },
      lastExecution: {
        action: "create_product",
        status: "ready",
        message: "Revisa el artículo y confirma para registrarlo.",
      },
    });
  }
  function confirmProduct() {
    if (!activeId || !productDraft || !writable || user.role !== "admin")
      return;
    const id = activeId;
    const existing =
      !pendingProduct &&
      productReview?.candidates.find(
        (item) => item.id === Number(productFields.existing),
      );
    if (existing) {
      run("Seleccionando artículo…", (signal) =>
        productSaved(id, existing, signal, true),
      );
      return;
    }
    const name = productFields.name.trim(),
      rawPrice = productFields.price.trim().replace(",", ".");
    if (
      !pendingProduct &&
      (!name || !/^\d{1,10}(?:\.\d{1,2})?$/.test(rawPrice))
    ) {
      setError("Completa el nombre y el precio de venta.");
      return;
    }
    const payload = pendingProduct ?? {
      ...productDraft.fields,
      name,
      price: Number(rawPrice),
      operationId: productDraft.id,
      scanId: productDraft.receiptRead ? productDraft.scanId : undefined,
      photoBase64: sent?.photos?.[productFields.photoIndex - 1],
      createSeparate: !!productReview?.candidates.length,
    };
    run(
      "Registrando artículo…",
      async (signal) => {
        await assertAccess();
        setPendingProduct(payload);
        commit(id, {
          productDraft: {
            ...productDraft,
            status: "saving",
            photoIndex: productFields.photoIndex,
          },
        });
        const { data } = await request<AssistantProductResponse>(
          assistantPath + "/products",
          { method: "POST", signal, body: payload, timeoutMs: 45000 },
        );
        if (data.state !== "saved") {
          setPendingProduct(null);
          showProduct(data, productFields.photoIndex);
          commit(id, { productDraft: { ...productDraft, status: "review" } });
          return;
        }
        await productSaved(id, data.product, signal);
      },
      (cause) => {
        const unknown = uncertainAssistantWrite(cause);
        if (!unknown) setPendingProduct(null);
        else
          setError(
            "El resultado está pendiente. Usa «Verificar registro» para retomar el mismo envío.",
          );
        commit(id, {
          productDraft: {
            ...productDraft,
            status: unknown ? "outcome_unknown" : "failed",
          },
          lastExecution: {
            action: "create_product",
            status: unknown ? "outcome_unknown" : "failed",
            message: errorMessage(cause).slice(0, 350),
          },
        });
      },
    );
  }
  async function loadImport(id: string, signal: AbortSignal, page = 1) {
    const { data } = await request<AssistantImportReview>(
      importPath(id) + "?page=" + page,
      { signal, timeoutMs: 20000 },
    );
    setImportReview(data);
    return data;
  }
  async function readImport(
    id: string,
    starting: AssistantImportReview,
    files: File[],
    signal: AbortSignal,
  ) {
    const controller = new AbortController();
    reading.current = controller;
    setPaused(false);
    setImportNotice("");
    try {
      const warnings = await readAssistantImport(
        request,
        starting,
        files,
        AbortSignal.any([signal, controller.signal]),
        setBusy,
      );
      const result = await loadImport(starting.id, signal);
      const message = result.total
        ? "Lectura completada. Revisa los " +
          result.total +
          " productos antes de guardar."
        : "La lectura terminó sin identificar productos. Puedes elegir otro archivo.";
      setImportNotice([message, ...warnings].join(" "));
      append(id, message, { importId: result.id });
    } catch (cause) {
      if (signal.aborted || isAssistantRevoked(cause)) throw cause;
      const result = await loadImport(starting.id, signal).catch(
        () => starting,
      );
      if (controller.signal.aborted) {
        setImportNotice(
          "Lectura pausada. Puedes continuar desde la próxima página confirmada.",
        );
      } else {
        const message = errorMessage(cause);
        setImportNotice(
          message +
            (result.total
              ? " Se conservaron " + result.total + " productos para revisar."
              : " Puedes reintentar la página."),
        );
      }
    } finally {
      if (reading.current === controller) reading.current = null;
      void licenseStore.refresh();
    }
  }
  async function beginImport(
    id: string,
    files: File[],
    mode: ImportMode,
    signal: AbortSignal,
    reply?: AssistantChatReply,
  ) {
    await assertAccess();
    if (!canImport)
      throw Error(
        "Esta cuenta necesita permisos de administrador y un plan activo para importar.",
      );
    setBusy("Abriendo archivo…");
    const newImport = crypto.randomUUID(),
      sourceName = importSourceName(files);
    await request(assistantPath + "/imports", {
      method: "POST",
      signal,
      body: { id: newImport, mode, sourceName, currency },
    });
    commit(id, { importId: newImport });
    let result = await loadImport(newImport, signal);
    setImportFiles(files);
    setPendingImport(null);
    if (reply?.pricing) {
      await request(importPath(newImport), {
        method: "PATCH",
        signal,
        body: {
          revision: result.revision,
          intent: { settings: { pricing: reply.pricing } },
        },
      });
      result = await loadImport(newImport, signal);
    }
    void request<{ snapshot: SupplierCatalogSnapshot }>(
      "/api/catalog/snapshot",
      { signal },
    )
      .then(({ data }) => {
        if (!signal.aborted) setCatalogs(data.snapshot.catalogs);
      })
      .catch(() => {});
    await readImport(id, result, files, signal);
  }
  async function patchImport(
    intent: AssistantImportIntent,
    signal: AbortSignal,
  ) {
    if (!importReview || !canImport || pendingImport) return;
    await request(importPath(importReview.id), {
      signal,
      method: "PATCH",
      body: { revision: importReview.revision, intent },
    });
    await loadImport(importReview.id, signal, importReview.page);
    setImportNotice("");
  }
  function continueImport(files = importFiles) {
    if (!activeId || !importReview || !canImport) return;
    if (!files.length) {
      pick("resume");
      return;
    }
    const id = activeId;
    run("Reanudando lectura…", async (signal) => {
      const result = await loadImport(importReview.id, signal);
      if (result.saved || result.complete) return;
      if (importSourceName(files) !== result.sourceName)
        throw Error(
          "Para continuar, elige el archivo original «" +
            result.sourceName +
            "».",
        );
      setImportFiles(files);
      await readImport(id, result, files, signal);
    });
  }
  function saveImport() {
    if (
      !activeId ||
      !importReview ||
      !canImport ||
      !(importReview.ready || pendingImport)
    )
      return;
    const id = activeId;
    const pending = pendingImport ?? {
      id: importReview.id,
      revision: importReview.revision,
      operationId: crypto.randomUUID(),
    };
    run(
      "Confirmando importación…",
      async (signal) => {
        await assertAccess();
        setPendingImport(pending);
        const { id: importId, ...body } = pending;
        try {
          await request(importPath(importId) + "/confirm", {
            method: "POST",
            signal,
            timeoutMs: 65000,
            body,
          });
        } catch (cause) {
          if (!uncertainAssistantWrite(cause)) throw cause;
          const stored = await loadImport(importId, signal).catch(() => null);
          if (stored?.saved?.operationId !== pending.operationId) throw cause;
        }
        const result = await loadImport(importId, signal);
        if (!result.saved)
          throw new WebApiError(
            0,
            "El resultado aún está pendiente.",
            "IMPORT_OUTCOME_UNKNOWN",
          );
        setPendingImport(null);
        setImportNotice("");
        append(
          id,
          "Importación guardada. " +
            result.saved.created +
            " nuevos, " +
            result.saved.updated +
            " actualizados y " +
            result.saved.kept +
            " conservados.",
        );
        notifyMutation();
      },
      (cause) => {
        if (!uncertainAssistantWrite(cause)) setPendingImport(null);
        else
          setError(
            "El resultado aún está pendiente. Usa «Verificar guardado» para revisar el mismo envío.",
          );
      },
    );
  }
  function pick(mode: AttachmentPurpose) {
    if (busy || voice.stage !== "idle") return;
    purpose.current = mode;
    openPicker();
  }
  function attach(files: File[]) {
    if (!files.length) return;
    let kind: Attachment["kind"];
    try {
      const detected = attachmentKind(files);
      if (!detected || files.length > ASSISTANT_PHOTO_LIMIT)
        throw Error("Puedes adjuntar hasta seis fotos.");
      kind = detected;
    } catch (cause) {
      setError(errorMessage(cause));
      return;
    }
    const mode = purpose.current;
    if (mode === "resume") {
      continueImport(files);
      return;
    }
    if (mode !== "message") {
      const id = activeId ?? crypto.randomUUID();
      run("Preparando importación…", async (signal) => {
        if (importReview && !importReview.saved)
          throw Error(
            "Ya hay una importación abierta. Puedes continuar esa lectura o iniciar un chat nuevo.",
          );
        setShowHistory(false);
        setActiveId(id);
        setAttachment(null);
        setSent(null);
        setSentTurn(null);
        setReview(null);
        setCompletion(null);
        commit(id, { ...resetMemory, taskStatus: undefined }, [
          ...(history.read(id)?.turns ?? []),
          {
            role: "user",
            text:
              mode === "purchase"
                ? "Leer el archivo de compras"
                : "Importar en Mi catálogo",
            attachmentLabel: importSourceName(files),
          },
          {
            role: "assistant",
            text: "Voy a leer el archivo. Después podrás revisar los productos antes de guardarlos.",
          },
        ]);
        await beginImport(id, files, mode, signal);
      });
      return;
    }
    run("Preparando adjuntos…", async (signal) => {
      const combined =
        kind === "photo" && attachment?.kind === "photo"
          ? [...attachment.files, ...files]
          : files;
      if (combined.length > ASSISTANT_PHOTO_LIMIT)
        throw Error("Puedes adjuntar hasta seis fotos.");
      if (
        combined.some(
          (file) =>
            !file.size ||
            file.size >
              (kind === "pdf"
                ? 100_000_000
                : kind === "excel"
                  ? 5_000_000
                  : 20_000_000),
        )
      )
        throw Error(
          "El adjunto está vacío o supera el tamaño que admite este tipo de archivo.",
        );
      const photos: string[] = [];
      if (kind === "photo")
        for (const file of combined) {
          signal.throwIfAborted();
          photos.push(await catalogJpeg(file, 500_000));
        }
      signal.throwIfAborted();
      setAttachment({
        files: combined,
        kind,
        scanId: crypto.randomUUID(),
        ...(photos.length ? { photos } : {}),
      });
    });
  }
  function send() {
    if (
      (!draft.trim() && !attachment) ||
      voice.stage !== "idle" ||
      pendingProduct ||
      pendingWrite ||
      pendingImport
    )
      return;
    const id = activeId ?? crypto.randomUUID(),
      media = attachment ?? sent;
    const text =
      draft.trim() ||
      (attachment?.kind === "photo"
        ? "Te envío estas fotos."
        : "Te envío este archivo.");
    const messages: AssistantStoredTurn[] = [
      ...turns,
      {
        role: "user",
        text,
        ...(attachment
          ? { attachmentLabel: importSourceName(attachment.files) }
          : {}),
      },
    ];
    run("Pensando…", async (signal) => {
      const { data } = await request<AssistantChatReply>(
        assistantPath + "/chat",
        {
          method: "POST",
          signal,
          timeoutMs: 90000,
          body: {
            ...companionContext(thread, messages),
            attachment: media?.kind ?? null,
            ...(access.stateful ? { stateful: true } : {}),
            ...(access.businessTools
              ? { businessTools: true, selectedProducts: selected }
              : {}),
            ...(access.inventoryTools
              ? {
                  inventoryTools: true,
                  selectedInventory: inventory,
                  inventoryPhotoAvailable: media?.kind === "photo",
                }
              : {}),
            ...(access.documentTools ? { documentTools: true } : {}),
            ...(access.productSheets ? { productSheets: true } : {}),
            ...(access.workflows
              ? {
                  workflows: true,
                  ...(workflow && workflow.completed < workflow.total
                    ? { workflowContext: workflow }
                    : {}),
                }
              : {}),
            ...(canImport
              ? { fileImports: true, ...(importId ? { importId } : {}) }
              : {}),
            ...(media?.photos?.length
              ? access.stateful
                ? { photos: media.photos }
                : { photoBase64: media.photos[0] }
              : {}),
          },
        },
      );
      signal.throwIfAborted();
      setActiveId(id);
      setDraft("");
      setCompletion(null);
      if (attachment) {
        setSent(attachment);
        setSentTurn(Math.min(messages.length, 39) - 1);
        setAttachment(null);
      }
      const transcript = [...messages, replyTurn(data)];
      const patch: Partial<AssistantMemory> = data.cancelTask
        ? resetMemory
        : data.task
          ? {
              lastTask: data.task,
              taskStatus: "review",
              lastResult: undefined,
              lastInventory: undefined,
            }
          : {};
      if (data.photoIndex) patch.selectedPhotoIndex = data.photoIndex;
      commit(id, patch, transcript);
      if (data.cancelTask || data.task || data.action !== "none") {
        setReview(null);
        setProductReview(null);
        setWorkflow(
          access.workflows && !data.cancelTask
            ? createAssistantWorkflow(data.nextSteps)
            : undefined,
        );
      }
      if (data.cancelTask) return;
      try {
        if (data.fileImport && importReview && !importReview.saved)
          await patchImport(data.fileImport, signal);
        else if (data.exportPdf && importReview?.saved?.catalogId)
          openCatalog(importReview.saved.catalogId);
        else if (data.action === "catalog") {
          if (!media || !canImport) {
            append(
              id,
              media
                ? "Tu cuenta no tiene permiso para importar este archivo."
                : "Adjunta el archivo o las fotos que quieres importar.",
            );
            return;
          }
          if (importReview && !importReview.saved)
            throw Error(
              "Ya hay una importación abierta. Puedes retomarla aquí o iniciar un chat nuevo.",
            );
          const mode = /\b(compras?|factura|recepci[oó]n|art[ií]culos)\b/i.test(
            text,
          )
            ? "purchase"
            : "catalog";
          await beginImport(id, media.files, mode, signal, data);
          setSent(null);
          setSentTurn(null);
        } else if (data.action === "product") {
          if (user.role !== "admin" || !writable) {
            append(
              id,
              "Tu cuenta necesita permiso de administrador y un plan activo para registrar artículos.",
            );
            return;
          }
          if (!access.stateful && !media?.photos) {
            append(id, "Adjunta una foto para preparar el artículo.");
            return;
          }
          await prepareProduct(
            id,
            data.product,
            data.photoIndex ?? thread?.memory.selectedPhotoIndex ?? 1,
            media,
            signal,
          );
        } else if (data.task && access.businessTools) {
          const photo =
            media?.photos?.[
              (data.photoIndex ?? thread?.memory.selectedPhotoIndex ?? 1) - 1
            ];
          await prepare(data.task, id, signal, 1, photo);
        }
      } catch (cause) {
        if (signal.aborted || isAssistantRevoked(cause)) throw cause;
        rememberFailure(id, data.task?.kind ?? data.action, cause);
        throw cause;
      }
    });
  }
  function cancelReview() {
    if (!activeId || pendingWrite || pendingProduct) return;
    setProductReview(null);
    setReview(null);
    setWorkflow(undefined);
    append(activeId, "Revisión cancelada.", resetMemory);
    void history.sync();
  }
  function restoreReview() {
    if (!activeId || !thread) return;
    const id = activeId;
    run("Recuperando revisión…", async (signal) => {
      const product = thread.memory.productDraft;
      if (product && product.status !== "saved") {
        await prepareProduct(
          id,
          product.fields,
          product.photoIndex ?? 1,
          sent,
          signal,
        );
      } else if (thread.memory.lastTask) {
        await prepare(thread.memory.lastTask, id, signal);
      }
    });
  }
  function changeSelection(type: "products", value: AssistantReference): void;
  function changeSelection(
    type: "inventory",
    value: AssistantInventoryReference,
  ): void;
  function changeSelection(
    type: "products" | "inventory",
    value: AssistantReference | AssistantInventoryReference,
  ) {
    if (!activeId) return;
    if (type === "products" && typeof value.id === "number") {
      const exists = selected.some((item) => item.id === value.id);
      if (!exists && selected.length >= 16) {
        setError("Selecciona hasta 16 productos.");
        return;
      }
      commit(activeId, {
        selectedProducts: exists
          ? selected.filter((item) => item.id !== value.id)
          : [...selected, { id: value.id, name: value.name.slice(0, 150) }],
      });
    } else if ("source" in value) {
      const exists = (item: AssistantInventoryReference) =>
        item.id === value.id && item.source === value.source;
      if (!inventory.some(exists) && inventory.length >= 16) {
        setError("Selecciona hasta 16 productos.");
        return;
      }
      commit(activeId, {
        selectedInventory: inventory.some(exists)
          ? inventory.filter((item) => !exists(item))
          : [...inventory, { ...value, name: value.name.slice(0, 150) }],
      });
    }
    void history.sync();
  }
  function selectThread(id: string | null) {
    if (busy || pendingWrite || pendingProduct || pendingImport) return;
    setShowHistory(false);
    if (id === activeId) return;
    history.select(id);
    setActiveId(id);
    setDraft("");
    setAttachment(null);
    setSent(null);
    setSentTurn(null);
    setReview(null);
    setPdf(null);
    setProductReview(null);
    setError("");
    setCompletion(null);
    setWorkflow(undefined);
    setImportReview(null);
    setImportFiles([]);
    setImportNotice("");
    const previous = id ? history.read(id) : undefined;
    const file = previous?.memory.importId;
    if (canImport && file)
      run("Recuperando importación…", async (signal) => {
        const [, { data }] = await Promise.all([
          loadImport(file, signal),
          request<{ snapshot: SupplierCatalogSnapshot }>(
            "/api/catalog/snapshot",
            { signal },
          ),
        ]);
        if (!signal.aborted) setCatalogs(data.snapshot.catalogs);
      });
  }
  function pause() {
    reading.current?.abort();
    setPaused(true);
  }
  function close() {
    if (reading.current) pause();
    voice.cancel();
    onClose();
  }
  return {
    accountName: user.name,
    currency,
    history,
    activeId,
    turns,
    showHistory,
    setShowHistory,
    selectThread,
    draft,
    setDraft,
    busy,
    error,
    setError,
    attachment,
    setAttachment,
    sent,
    sentTurn,
    pick,
    attach,
    send,
    voice,
    pause,
    close,
    paused,
    canImport,
    writable,
    review,
    productReview,
    productFields,
    setProductFields,
    pendingWrite,
    pendingProduct,
    completion,
    pdf,
    setPdf,
    confirmTask,
    confirmProduct,
    cancelReview,
    restoreReview,
    selected,
    inventory,
    changeSelection,
    workflow,
    openDocument,
    more: () => {
      if (activeId && review)
        run("Buscando más resultados…", (signal) =>
          prepare(review.task, activeId, signal, review.page + 1, review.photo),
        );
    },
    restorable:
      !review &&
      !productReview &&
      thread?.memory.taskStatus === "review" &&
      !!(
        thread.memory.lastTask ||
        (productDraft && productDraft.status !== "saved")
      ),
    importReview,
    importNotice,
    pendingImport,
    catalogs,
    saveImport,
    continueImport,
    openCatalog,
    patchImport: (intent: AssistantImportIntent) =>
      run("Actualizando revisión…", (signal) => patchImport(intent, signal)),
    importPage: (page: number) => {
      if (importReview)
        run("Cargando productos…", async (signal) => {
          await loadImport(importReview.id, signal, page);
        });
    },
  };
}
