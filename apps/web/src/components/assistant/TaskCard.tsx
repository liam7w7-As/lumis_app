import type {
  AssistantBusinessResult,
  AssistantDocument,
  AssistantReference,
} from "../../../../mobile/src/lib/assistantBusiness";
import {
  assistantInventoryLabels,
  type AssistantInventoryReference,
} from "../../../../api/src/contracts/assistantInventory";
import { money } from "../../lib/commerce";

export function DocumentLinks({
  links,
  onOpen,
}: {
  links?: AssistantDocument[];
  onOpen(link: AssistantDocument): void;
}) {
  return links?.length ? (
    <div className="assistant-pills">
      {links.map((link) => (
        <button
          type="button"
          className="button secondary"
          key={[link.kind, link.id, link.label].join(":")}
          onClick={() => onOpen(link)}
        >
          {link.label}
        </button>
      ))}
    </div>
  ) : null;
}
export function TaskCard({
  task,
  busy,
  writable,
  retry,
  currency,
  selected,
  inventory,
  onSelect,
  onInventory,
  onOpen,
  onReview,
  onPage,
  onCancel,
}: {
  task: AssistantBusinessResult;
  busy: boolean;
  writable: boolean;
  retry: boolean;
  currency: string;
  selected: AssistantReference[];
  inventory: AssistantInventoryReference[];
  onSelect(product: AssistantReference): void;
  onInventory(product: AssistantInventoryReference): void;
  onOpen(link: AssistantDocument): void;
  onReview(): void;
  onPage(): void;
  onCancel(): void;
}) {
  const covers =
    task.coverPreviews ?? (task.coverPreview ? [task.coverPreview] : []);
  const isReadOnly =
    !writable &&
    !!task.write &&
    !(task.write.kind === "delivery" && task.write.delivered);
  return (
    <section className="assistant-card">
      <strong>{task.message}</strong>
      {task.lines?.length ? (
        <ul className="assistant-lines">
          {task.lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : null}
      {task.products?.map((product) => (
        <label className="assistant-item assistant-check" key={product.id}>
          <input
            type="checkbox"
            disabled={busy}
            checked={selected.some((item) => item.id === product.id)}
            onChange={() => onSelect({ id: product.id, name: product.name })}
          />
          <span>
            {product.name}
            <small>
              Artículo #{product.id} · {money(product.price, currency)}
            </small>
          </span>
        </label>
      ))}
      {task.inventoryProducts?.map((product) => (
        <label
          className="assistant-item assistant-check"
          key={product.source + ":" + product.id}
        >
          <input
            type="checkbox"
            disabled={busy}
            checked={inventory.some(
              (item) =>
                item.id === product.id && item.source === product.source,
            )}
            onChange={() =>
              onInventory({
                id: product.id,
                name: product.name,
                source: product.source,
              })
            }
          />
          <span>
            {product.name}
            <small>
              {assistantInventoryLabels[product.source]}
              {product.salePrice == null
                ? ""
                : " · " + money(product.salePrice, currency)}
            </small>
          </span>
        </label>
      ))}
      {covers.map((cover, index) => (
        <div className="assistant-cover" key={index}>
          <p>{cover.name}</p>
          <div>
            <figure>
              <img src={cover.before} alt="" />
              <figcaption>Portada actual</figcaption>
            </figure>
            <figure>
              <img src={cover.after} alt="" />
              <figcaption>Nueva portada</figcaption>
            </figure>
          </div>
        </div>
      ))}
      <DocumentLinks links={task.documents} onOpen={onOpen} />
      {task.more && (
        <button
          type="button"
          disabled={busy}
          className="button secondary"
          onClick={onPage}
        >
          Ver más resultados
        </button>
      )}
      {isReadOnly && (
        <p className="small muted">
          Tu plan permite consultar y exportar. Renueva para guardar cambios.
        </p>
      )}
      {(task.write || task.sheet) && (
        <div className="assistant-pills">
          {!retry && (
            <button
              type="button"
              disabled={busy}
              className="button secondary"
              onClick={onCancel}
            >
              Cancelar
            </button>
          )}
          <button
            type="button"
            disabled={busy || isReadOnly}
            className="button primary"
            onClick={onReview}
          >
            {retry
              ? "Verificar confirmación"
              : task.sheet
                ? "Confirmar y generar ficha"
                : "Confirmar"}
          </button>
        </div>
      )}
    </section>
  );
}
