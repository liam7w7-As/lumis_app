import { useEffect, useRef } from "react";
import { assistantFirstName } from "../../../../api/src/contracts/assistantChat";
import { assistantWorkflowLabel } from "../../../../mobile/src/lib/assistantWorkflow";
import { jpegUrl } from "../../lib/catalogMedia";
import { money } from "../../lib/commerce";
import {
  assistantAttachmentAccept,
  type AssistantCapabilities,
} from "../../lib/assistant";
import { Icon } from "../Icon";
import { Modal } from "../Feedback";
import { Field, Select } from "../catalog/Fields";
import { AssistantAvatar, type Appearance } from "./AssistantHost";
import { DocumentLinks, TaskCard } from "./TaskCard";
import { ImportCard } from "./ImportCard";
import { useConversation } from "./useConversation";

function ChatPdf({
  pdf,
  close,
}: {
  pdf: { name: string; bytes: Uint8Array };
  close(): void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const save = () => {
    const url = URL.createObjectURL(
      new Blob([pdf.bytes.slice().buffer], { type: "application/pdf" }),
    );
    const link = document.createElement("a");
    link.download = pdf.name;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  const share = async () => {
    const file = new File([pdf.bytes.slice().buffer], pdf.name, {
      type: "application/pdf",
    });
    try {
      if (navigator.canShare?.({ files: [file] }))
        await navigator.share({ files: [file], title: pdf.name });
      else save();
    } catch (cause) {
      if (!(cause instanceof DOMException) || cause.name !== "AbortError")
        save();
    }
  };
  return (
    <Modal
      title="Vista previa de la ficha"
      onClose={close}
      footer={
        <>
          <button className="button secondary" onClick={save}>
            Descargar PDF
          </button>
          <button className="button primary" onClick={() => void share()}>
            Compartir
          </button>
        </>
      }
    >
      <iframe
        className="catalog-pdf-frame"
        title="Ficha técnica PDF"
        src="/pdf/viewer.html"
        ref={frame}
        onLoad={() => {
          const bytes = pdf.bytes.slice().buffer;
          frame.current?.contentWindow?.postMessage(
            { type: "lumis-pdf", bytes },
            location.origin,
            [bytes],
          );
        }}
      />
    </Modal>
  );
}

type Props = {
  open: boolean;
  onClose(): void;
  revoke(): void;
  access: AssistantCapabilities;
  authorize(): Promise<boolean>;
  appearance: Appearance;
  setAppearance(mode: Appearance): void;
};

function MessageText({ text }: { text: string }) {
  return (
    <p>
      {text
        .split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)
        .map((part, index) =>
          part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
            <strong key={index}>{part.slice(2, -2)}</strong>
          ) : part.startsWith("`") && part.endsWith("`") && part.length > 2 ? (
            <code key={index}>{part.slice(1, -1)}</code>
          ) : (
            part
          ),
        )}
    </p>
  );
}

export default function Conversation(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null),
    scroll = useRef<HTMLDivElement>(null);
  const chat = useConversation({
    ...props,
    openPicker: () => {
      if (picker.current) {
        picker.current.value = "";
        picker.current.click();
      }
    },
  });
  const firstName = assistantFirstName(chat.accountName);
  const voiceInUse = chat.voice.stage !== "idle";
  const working = !!chat.busy || voiceInUse;
  const pending = !!(
    chat.pendingWrite ||
    chat.pendingProduct ||
    chat.pendingImport
  );
  useEffect(() => {
    const element = dialog.current;
    if (!props.open || !element) return;
    if (!element.open) element.showModal();
    return () => {
      if (element.open) element.close();
    };
  }, [props.open]);
  const {
    turns,
    activeId,
    busy,
    review,
    productReview,
    importReview,
    showHistory,
  } = chat;
  useEffect(() => {
    if (!showHistory && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [
    activeId,
    turns.length,
    busy,
    review,
    productReview,
    importReview,
    showHistory,
  ]);
  const photos = chat.attachment?.photos;
  return (
    <>
      <dialog
        ref={dialog}
        className="assistant-dialog"
        aria-labelledby="lumis-assistant-title"
        onCancel={(event) => {
          event.preventDefault();
          chat.close();
        }}
      >
        <header className="assistant-header">
          <AssistantAvatar appearance={props.appearance} />
          <h2 id="lumis-assistant-title">
            Asistente Lumis <span>· Beta</span>
          </h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Cerrar asistente"
            onClick={chat.close}
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="assistant-toolbar">
          {chat.canImport && (
            <>
              <button
                type="button"
                className="button secondary"
                disabled={working || pending}
                onClick={() => chat.pick("catalog")}
              >
                <Icon name="catalog" /> Mi catálogo
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={working || pending}
                onClick={() => chat.pick("purchase")}
              >
                <Icon name="sale" /> Compras
              </button>
            </>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label="Historial de chats"
            aria-pressed={chat.showHistory}
            disabled={working || pending}
            onClick={() => {
              chat.setShowHistory(!chat.showHistory);
              if (!chat.showHistory) void chat.history.sync(true);
            }}
          >
            <Icon name="clock" />
          </button>
        </div>
        <input
          hidden
          ref={picker}
          type="file"
          multiple
          accept={assistantAttachmentAccept}
          aria-label="Adjuntar archivos al asistente"
          onChange={(event) =>
            chat.attach(Array.from(event.currentTarget.files ?? []))
          }
        />
        {chat.showHistory ? (
          <section className="assistant-history">
            <div className="assistant-history-head">
              <h3>Historial de chats</h3>
              <button
                type="button"
                className="button primary"
                onClick={() => chat.selectThread(null)}
              >
                <Icon name="plus" /> Nuevo chat
              </button>
            </div>
            <label className="check-row">
              Mostrar mascota
              <input
                type="checkbox"
                checked={props.appearance === "mascot"}
                onChange={(event) =>
                  props.setAppearance(event.target.checked ? "mascot" : "icon")
                }
              />
            </label>
            {chat.history.notice && (
              <p className="small muted" role="status">
                {chat.history.notice}{" "}
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void chat.history.sync(true)}
                >
                  Reintentar
                </button>
              </p>
            )}
            {chat.history.threads.length ? (
              chat.history.threads.map((thread) => (
                <button
                  className="assistant-history-row"
                  type="button"
                  key={thread.id}
                  aria-current={
                    thread.id === chat.activeId ? "true" : undefined
                  }
                  onClick={() => chat.selectThread(thread.id)}
                >
                  <Icon name="chat" />
                  <span>
                    <strong>{thread.title}</strong>
                    <small>
                      {new Date(thread.updatedAt).toLocaleDateString("es-BO")}
                    </small>
                  </span>
                  <Icon name="chevron" />
                </button>
              ))
            ) : (
              <p className="muted">Tus conversaciones aparecerán aquí.</p>
            )}
          </section>
        ) : (
          <>
            <div
              className="assistant-log"
              ref={scroll}
              role="log"
              aria-live="polite"
              aria-label="Conversación"
            >
              {!chat.turns.length && (
                <div className="assistant-welcome">
                  <AssistantAvatar appearance={props.appearance} />
                  <strong>
                    {firstName ? "Hola, " + firstName + "." : "Hola."}
                  </strong>
                  <p>
                    Puedes pedirme una cotización, buscar un producto o adjuntar
                    una ficha.
                  </p>
                </div>
              )}
              {chat.turns.map((turn, index) => (
                <article
                  key={index}
                  className={"assistant-bubble " + turn.role}
                >
                  {turn.attachmentLabel && (
                    <div className="assistant-attachment-label">
                      <Icon name="clip" />
                      {turn.attachmentLabel}
                    </div>
                  )}
                  {index === chat.sentTurn && chat.sent?.photos && (
                    <div className="assistant-thumbs">
                      {chat.sent.photos.map((photo, i) => (
                        <img
                          src={jpegUrl(photo)}
                          key={i}
                          alt={"Foto adjunta " + (i + 1)}
                        />
                      ))}
                    </div>
                  )}
                  <MessageText text={turn.text} />
                  {turn.context &&
                    (index < chat.turns.length - 1 || !chat.review) && (
                      <small>{turn.context}</small>
                    )}
                </article>
              ))}
              {chat.workflow &&
                chat.workflow.completed < chat.workflow.total && (
                  <section className="assistant-card compact">
                    <strong>
                      Paso {chat.workflow.completed + 1} de{" "}
                      {chat.workflow.total}
                    </strong>
                    {chat.workflow.steps.length > 0 && (
                      <ul className="assistant-lines">
                        {chat.workflow.steps.map((step, i) => (
                          <li key={i}>{assistantWorkflowLabel(step.task)}</li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}
              {chat.review && (
                <TaskCard
                  task={chat.review.result}
                  busy={working}
                  writable={chat.writable}
                  retry={!!chat.pendingWrite}
                  currency={chat.currency}
                  selected={chat.selected}
                  inventory={chat.inventory}
                  onSelect={(item) => chat.changeSelection("products", item)}
                  onInventory={(item) =>
                    chat.changeSelection("inventory", item)
                  }
                  onOpen={chat.openDocument}
                  onReview={chat.confirmTask}
                  onPage={chat.more}
                  onCancel={chat.cancelReview}
                />
              )}
              {chat.productReview && (
                <section className="assistant-card">
                  <strong>Revisar artículo</strong>
                  {chat.productReview.fields?.description && (
                    <p className="small muted">
                      {chat.productReview.fields.description}
                    </p>
                  )}
                  {(chat.productReview.fields?.purchasePrice != null ||
                    chat.productReview.fields?.supplierName) && (
                    <p className="small muted">
                      {[
                        chat.productReview.fields.supplierName,
                        chat.productReview.fields.purchasePrice == null
                          ? ""
                          : "Costo de referencia " +
                            money(
                              chat.productReview.fields.purchasePrice,
                              chat.currency,
                            ),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                  <fieldset disabled={working || !!chat.pendingProduct}>
                    {chat.productReview.candidates.length > 0 && (
                      <Select
                        label="Ya hay un artículo parecido"
                        value={chat.productFields.existing}
                        onChange={(event) =>
                          chat.setProductFields({
                            ...chat.productFields,
                            existing: event.target.value,
                          })
                        }
                      >
                        {chat.productReview.candidates.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name} · {money(item.price, chat.currency)}
                          </option>
                        ))}
                        <option value="">Registrar como nuevo</option>
                      </Select>
                    )}
                    {!chat.productFields.existing && (
                      <>
                        <Field
                          label="Nombre del artículo"
                          maxLength={150}
                          value={chat.productFields.name}
                          onChange={(event) =>
                            chat.setProductFields({
                              ...chat.productFields,
                              name: event.target.value,
                            })
                          }
                        />
                        <Field
                          label="Precio de venta"
                          inputMode="decimal"
                          value={chat.productFields.price}
                          onChange={(event) =>
                            chat.setProductFields({
                              ...chat.productFields,
                              price: event.target.value,
                            })
                          }
                        />
                        {chat.sent?.photos && chat.sent.photos.length > 1 && (
                          <div className="assistant-thumbs">
                            {chat.sent.photos.map((photo, index) => (
                              <button
                                type="button"
                                key={index}
                                aria-label={
                                  "Usar foto " + (index + 1) + " de portada"
                                }
                                aria-pressed={
                                  chat.productFields.photoIndex === index + 1
                                }
                                onClick={() =>
                                  chat.setProductFields({
                                    ...chat.productFields,
                                    photoIndex: index + 1,
                                  })
                                }
                              >
                                <img src={jpegUrl(photo)} alt="" />
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </fieldset>
                  <div className="assistant-pills">
                    {!chat.pendingProduct && (
                      <button
                        className="button secondary"
                        type="button"
                        disabled={working}
                        onClick={chat.cancelReview}
                      >
                        Cancelar
                      </button>
                    )}
                    <button
                      className="button primary"
                      type="button"
                      disabled={working || !chat.writable}
                      onClick={chat.confirmProduct}
                    >
                      {chat.pendingProduct
                        ? "Verificar registro"
                        : chat.productFields.existing
                          ? "Usar artículo existente"
                          : "Confirmar artículo"}
                    </button>
                  </div>
                </section>
              )}
              {chat.restorable && (
                <button
                  type="button"
                  className="button secondary assistant-recover"
                  disabled={working}
                  onClick={chat.restoreReview}
                >
                  Retomar revisión
                </button>
              )}
              {chat.completion?.links && (
                <section className="assistant-card compact">
                  <DocumentLinks
                    links={chat.completion.links}
                    onOpen={chat.openDocument}
                  />
                </section>
              )}
              {chat.importReview && (
                <ImportCard
                  key={
                    chat.importReview.id +
                    ":" +
                    chat.importReview.revision +
                    ":" +
                    chat.importReview.page
                  }
                  review={chat.importReview}
                  catalogs={chat.catalogs}
                  disabled={working || !chat.canImport}
                  pending={!!chat.pendingImport}
                  onPatch={chat.patchImport}
                  onPage={chat.importPage}
                  onContinue={() => chat.continueImport()}
                  onReadOriginal={() => chat.pick("resume")}
                  onSave={chat.saveImport}
                  onOpenCatalog={chat.openCatalog}
                />
              )}
              {chat.importNotice && (
                <p className="assistant-status" role="status">
                  {chat.importNotice}
                </p>
              )}
              {chat.busy && (
                <div className="assistant-status" role="status">
                  <span className="assistant-spinner" />
                  {chat.busy}
                  {chat.importReview &&
                    !chat.importReview.complete &&
                    !chat.paused &&
                    /página|bloque|lectura/i.test(chat.busy) && (
                      <button
                        className="text-button"
                        onClick={chat.pause}
                        type="button"
                      >
                        Pausar
                      </button>
                    )}
                </div>
              )}
            </div>
            <form
              className="assistant-composer"
              onSubmit={(event) => {
                event.preventDefault();
                chat.send();
              }}
            >
              {chat.error && (
                <p role="alert" className="field-error">
                  {chat.error}
                </p>
              )}
              {voiceInUse && (
                <div className="assistant-voice" role="status">
                  {chat.voice.stage === "listening" && (
                    <span className="assistant-wave" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                  {chat.voice.stage === "listening"
                    ? "Escuchando…"
                    : chat.voice.stage === "opening"
                      ? "Abriendo micrófono…"
                      : "Transcribiendo…"}
                  <button
                    type="button"
                    className="text-button"
                    onClick={chat.voice.cancel}
                  >
                    Cancelar
                  </button>
                </div>
              )}
              {chat.attachment && (
                <div className="assistant-attached">
                  {photos ? (
                    <div className="assistant-thumbs">
                      {photos.map((photo, index) => (
                        <img
                          key={index}
                          src={jpegUrl(photo)}
                          alt={"Foto " + (index + 1) + " lista para enviar"}
                        />
                      ))}
                    </div>
                  ) : (
                    <span>
                      <Icon name="clip" />
                      {chat.attachment.files[0].name}
                    </span>
                  )}
                  <button
                    className="icon-button"
                    type="button"
                    aria-label="Quitar adjuntos"
                    disabled={working}
                    onClick={() => chat.setAttachment(null)}
                  >
                    <Icon name="close" />
                  </button>
                </div>
              )}
              <div className="assistant-compose-row">
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Adjuntar fotos o archivo"
                  disabled={working || pending}
                  onClick={() => chat.pick("message")}
                >
                  <Icon name="clip" />
                </button>
                <textarea
                  aria-label="Escribe un mensaje"
                  placeholder="Escribe un mensaje"
                  rows={1}
                  maxLength={1000}
                  value={chat.draft}
                  disabled={pending || !!chat.busy}
                  onChange={(event) => chat.setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      if (!working) chat.send();
                    }
                  }}
                />
                {props.access.voice && chat.voice.supported && (
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={
                      chat.voice.stage === "listening"
                        ? "Terminar dictado"
                        : "Dictar mensaje"
                    }
                    disabled={
                      !!chat.busy ||
                      pending ||
                      chat.voice.stage === "opening" ||
                      chat.voice.stage === "processing"
                    }
                    onClick={() =>
                      chat.voice.stage === "listening"
                        ? chat.voice.stop()
                        : void chat.voice.start()
                    }
                  >
                    <Icon
                      name={chat.voice.stage === "listening" ? "stop" : "mic"}
                    />
                  </button>
                )}
                <button
                  type="submit"
                  className="button primary assistant-send"
                  aria-label="Enviar mensaje"
                  disabled={
                    working ||
                    pending ||
                    (!chat.draft.trim() && !chat.attachment)
                  }
                >
                  <Icon name="send" />
                </button>
              </div>
            </form>
          </>
        )}
      </dialog>
      {props.open && chat.pdf && (
        <ChatPdf pdf={chat.pdf} close={() => chat.setPdf(null)} />
      )}
    </>
  );
}
