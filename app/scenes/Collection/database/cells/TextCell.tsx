import { useRef, useState } from "react";
import { DatabasePropertyType } from "@shared/types";
import { CellButton, CellInput } from "./cellStyles";
import type { CellProps } from "./CellProps";
import { formatNumber } from "./formatNumber";

/** The link a value of a url, email or phone property is displayed as. */
function linkOf(type: DatabasePropertyType, text: string) {
  switch (type) {
    case DatabasePropertyType.Url:
      return /^https?:\/\//i.test(text) ? text : undefined;
    case DatabasePropertyType.Email:
      return `mailto:${text}`;
    case DatabasePropertyType.Phone:
      return `tel:${text}`;
    default:
      return undefined;
  }
}

/**
 * Displays a text, number, url, email or phone value. Clicking it turns the
 * cell into an input, that saves on Enter or when it loses focus and is
 * discarded on Escape.
 */
export function TextCell({ property, value, readOnly, onChange }: CellProps) {
  const isNumber = property.type === DatabasePropertyType.Number;
  const stored =
    typeof value === "string" || typeof value === "number" ? String(value) : "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(stored);
  const cancelled = useRef(false);

  const startEditing = () => {
    cancelled.current = false;
    setDraft(stored);
    setEditing(true);
  };

  const commit = () => {
    setEditing(false);
    if (cancelled.current) {
      return;
    }
    const text = draft.trim();
    if (text === stored) {
      return;
    }
    if (text === "") {
      onChange(null);
    } else if (isNumber) {
      const number = Number(text);
      if (Number.isFinite(number)) {
        onChange(number);
      }
    } else {
      onChange(text);
    }
  };

  if (editing && !readOnly) {
    return (
      <CellInput
        $number={isNumber}
        autoFocus
        type={
          property.type === DatabasePropertyType.Email
            ? "email"
            : property.type === DatabasePropertyType.Phone
              ? "tel"
              : "text"
        }
        inputMode={isNumber ? "decimal" : undefined}
        value={draft}
        aria-label={property.name}
        onChange={(ev) => setDraft(ev.target.value)}
        onBlur={commit}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") {
            ev.currentTarget.blur();
          } else if (ev.key === "Escape") {
            cancelled.current = true;
            ev.currentTarget.blur();
          }
        }}
      />
    );
  }

  const href = stored ? linkOf(property.type, stored) : undefined;
  const editable = !readOnly;

  return (
    <CellButton
      $number={isNumber}
      $editable={editable}
      role={editable ? "button" : undefined}
      tabIndex={editable ? 0 : undefined}
      aria-label={editable ? property.name : undefined}
      onClick={editable ? startEditing : undefined}
      onKeyDown={
        editable
          ? (ev) => {
              if (ev.key === "Enter" && ev.target === ev.currentTarget) {
                ev.preventDefault();
                startEditing();
              }
            }
          : undefined
      }
    >
      {href ? (
        <a
          href={href}
          target={
            property.type === DatabasePropertyType.Url ? "_blank" : undefined
          }
          rel="noopener noreferrer"
          onClick={(ev) => ev.stopPropagation()}
        >
          {stored}
        </a>
      ) : (
        formatNumber(property, stored)
      )}
    </CellButton>
  );
}
