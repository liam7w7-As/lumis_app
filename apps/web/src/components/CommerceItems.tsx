import { useState } from "react";
import { Icon } from "./Icon";
import { itemPayload, money, roundMoney, type Line } from "../lib/commerce";
import { errorMessage } from "./Feedback";
import { UnitOptions } from "./CommercePickers";
import { SwipeButton } from "./SwipeButton";

export function CommerceItem({
  line,
  index,
  currency,
  editable,
  locked,
  busy,
  onSave,
  onDelete,
  onDuplicate,
  onMove,
  onLocked,
}: {
  line: Line;
  index: number;
  currency: string;
  editable: boolean;
  locked?: boolean;
  busy: boolean;
  onSave(value: Line): Promise<void> | void;
  onDelete(): void;
  onDuplicate(): void;
  onMove(direction: -1 | 1): void;
  onLocked(): void;
}) {
  const [open, setOpen] = useState(false),
    [actions, setActions] = useState(false),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false);
  const [fields, setFields] = useState(() => ({
    description: line.description,
    quantity: line.fromScan && line.quantity === 0 ? "" : String(line.quantity),
    unitPrice: String(line.unitPrice),
    unit: line.unit,
    marca: line.marca || "",
    procedencia: line.procedencia || "",
  }));
  const expand = () => {
    if (!editable) {
      onLocked();
      return;
    }
    setFields({
      description: line.description,
      quantity:
        line.fromScan && line.quantity === 0 ? "" : String(line.quantity),
      unitPrice: String(line.unitPrice),
      unit: line.unit,
      marca: line.marca || "",
      procedencia: line.procedencia || "",
    });
    setError("");
    setOpen((v) => !v);
  };
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const value = {
        ...line,
        ...fields,
        quantity: Number(fields.quantity),
        unitPrice: Number(fields.unitPrice || 0),
      };
      itemPayload(value);
      await onSave({
        ...value,
        subtotal: roundMoney(value.quantity * value.unitPrice),
      });
      setOpen(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };
  const disabled = busy || saving;
  return (
    <article
      className={"commerce-item" + (open && editable ? " expanded" : "")}
    >
      <SwipeButton
        className="item-summary"
        onSwipe={setActions}
        onClick={expand}
        aria-expanded={open && editable}
        disabled={disabled}
      >
        <span className="item-index">{index + 1}</span>
        <span className="item-description">
          <strong>{line.description || "Sin descripción"}</strong>
          <small>
            {line.quantity || ""} {line.unit} ×{" "}
            {money(line.unitPrice, currency)}
          </small>
        </span>
        <strong className="item-subtotal">
          {money(line.subtotal, currency)}
        </strong>
        <Icon name={locked ? "lock" : "chevron"} />
      </SwipeButton>
      {open && editable && (
        <div className="item-editor">
          <fieldset disabled={disabled}>
            <label className="inline-field">
              Nombre del artículo
              <input
                maxLength={255}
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
                  step="any"
                  min="0"
                  inputMode="decimal"
                  value={fields.quantity}
                  onChange={(e) =>
                    setFields((p) => ({ ...p, quantity: e.target.value }))
                  }
                />
              </label>
              <label className="inline-field">
                Precio unitario ({currency})
                <input
                  type="number"
                  step="any"
                  min="0"
                  inputMode="decimal"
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
                list="commerce-units"
                maxLength={20}
                value={fields.unit}
                onChange={(e) =>
                  setFields((p) => ({ ...p, unit: e.target.value }))
                }
              />
            </label>
            <div className="item-number-grid">
              {(
                [
                  ["marca", "Marca (opcional)"],
                  ["procedencia", "Procedencia (opcional)"],
                ] as const
              ).map(([key, label]) => (
                <label className="inline-field" key={key}>
                  {label}
                  <input
                    maxLength={100}
                    value={fields[key]}
                    onChange={(e) =>
                      setFields((p) => ({ ...p, [key]: e.target.value }))
                    }
                  />
                </label>
              ))}
            </div>
          </fieldset>
          {error && (
            <p role="alert" className="field-error">
              {error}
            </p>
          )}
          <div className="item-edit-actions">
            <button
              className="button primary"
              disabled={disabled}
              onClick={() => void save()}
            >
              {saving ? "Guardando…" : "Guardar"}
            </button>
            <button
              className="icon-button danger"
              aria-label={"Eliminar " + (line.description || "artículo")}
              disabled={disabled}
              onClick={onDelete}
            >
              <Icon name="trash" />
            </button>
          </div>
        </div>
      )}
      <div className="item-action-toggle">
        <button
          className="text-button"
          aria-expanded={actions}
          aria-label={"Acciones de " + (line.description || "artículo")}
          onClick={() => setActions((v) => !v)}
        >
          •••
        </button>
      </div>
      {actions && (
        <div className="solid-actions">
          <button disabled={disabled} onClick={expand}>
            <Icon name="edit" />
            Editar
          </button>
          <button disabled={disabled || !editable} onClick={onDelete}>
            <Icon name="trash" />
            Eliminar
          </button>
          <button disabled={disabled || !editable} onClick={onDuplicate}>
            <Icon name="plus" />
            Duplicar
          </button>
          <button
            disabled={disabled || !editable || index === 0}
            onClick={() => onMove(-1)}
          >
            ↑ Subir
          </button>
          <button disabled={disabled || !editable} onClick={() => onMove(1)}>
            ↓ Bajar
          </button>
        </div>
      )}
    </article>
  );
}
export function CommerceItems(props: {
  lines: Line[];
  currency: string;
  editable: boolean;
  locked?: boolean;
  busy: boolean;
  onSave(line: Line): Promise<void> | void;
  onDelete(line: Line): void;
  onDuplicate(line: Line): void;
  onMove(line: Line, direction: -1 | 1): void;
  onLocked(): void;
}) {
  return (
    <div className="commerce-items">
      <UnitOptions />
      {props.lines.map((line, index) => (
        <CommerceItem
          {...props}
          key={line.key}
          line={line}
          index={index}
          onDelete={() => props.onDelete(line)}
          onDuplicate={() => props.onDuplicate(line)}
          onMove={(direction) => props.onMove(line, direction)}
        />
      ))}
    </div>
  );
}
