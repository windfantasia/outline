import { observer } from "mobx-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabasePropertyType,
  type DatabaseDateValue,
  type DatabasePropertyValue,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import Time from "~/components/Time";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import useStores from "~/hooks/useStores";

type Props = {
  /** The property the value belongs to. */
  property: DatabaseProperty;
  /** The current value, undefined when the document has none. */
  value: DatabasePropertyValue | undefined;
  /** The document the value belongs to, left out of relation choices. */
  documentId?: string;
  /** Whether the value can be edited. */
  readOnly?: boolean;
  /** Called with the new value, or null to clear it. */
  onChange: (value: DatabasePropertyValue | null) => void;
};

const defaultColor = "#8a94a6";

/**
 * Displays the value of a database property and edits it in place, with an
 * editor that fits the type of the property.
 */
const PropertyValue = observer(function PropertyValue_({
  property,
  value,
  documentId,
  readOnly,
  onChange,
}: Props) {
  if (DatabasePropertyHelper.isComputed(property.type)) {
    return (
      <ComputedValue
        property={property}
        value={value}
        documentId={documentId}
      />
    );
  }

  switch (property.type) {
    case DatabasePropertyType.Checkbox:
      return (
        <input
          type="checkbox"
          checked={value === true}
          disabled={readOnly}
          aria-label={property.name}
          onChange={(ev) => onChange(ev.target.checked ? true : null)}
        />
      );

    case DatabasePropertyType.Select:
    case DatabasePropertyType.Status:
    case DatabasePropertyType.MultiSelect:
    case DatabasePropertyType.Person:
    case DatabasePropertyType.Relation:
      return (
        <IdsValue
          property={property}
          value={value}
          documentId={documentId}
          readOnly={readOnly}
          onChange={onChange}
        />
      );

    case DatabasePropertyType.Date:
      return (
        <DateValue
          property={property}
          value={value}
          readOnly={readOnly}
          onChange={onChange}
        />
      );

    default:
      return (
        <TextValue
          property={property}
          value={value}
          readOnly={readOnly}
          onChange={onChange}
        />
      );
  }
});

/**
 * Displays a value the server maintains, such as creation time or a unique
 * id. These are never editable, they are read from the document itself.
 */
const ComputedValue = observer(function ComputedValue_({
  property,
  value,
  documentId,
}: Pick<Props, "property" | "value" | "documentId">) {
  const { documents } = useStores();
  const document = documentId ? documents.get(documentId) : undefined;

  switch (property.type) {
    case DatabasePropertyType.UniqueId: {
      if (typeof value !== "number") {
        return <ReadOnlyText />;
      }
      const prefix = property.options.prefix;
      return (
        <ReadOnlyText>{prefix ? `${prefix}-${value}` : value}</ReadOnlyText>
      );
    }

    case DatabasePropertyType.CreatedTime:
    case DatabasePropertyType.UpdatedTime: {
      const dateTime =
        property.type === DatabasePropertyType.CreatedTime
          ? document?.createdAt
          : document?.updatedAt;
      return (
        <ReadOnlyText>
          {dateTime ? <Time dateTime={dateTime} addSuffix /> : null}
        </ReadOnlyText>
      );
    }

    case DatabasePropertyType.CreatedBy:
    case DatabasePropertyType.UpdatedBy: {
      const user =
        property.type === DatabasePropertyType.CreatedBy
          ? document?.createdBy
          : document?.updatedBy;
      return (
        <Chips>{user && <Chip $color={defaultColor}>{user.name}</Chip>}</Chips>
      );
    }

    default:
      return <ReadOnlyText />;
  }
});

/** Edits text, url, email, phone and number values, saving when the input loses focus. */
function TextValue({ property, value, readOnly, onChange }: Props) {
  const isNumber = property.type === DatabasePropertyType.Number;
  const stored =
    typeof value === "string" || typeof value === "number" ? String(value) : "";
  const [draft, setDraft] = useState(stored);
  const [previous, setPrevious] = useState(stored);

  // A value changed elsewhere replaces the draft.
  if (previous !== stored) {
    setPrevious(stored);
    setDraft(stored);
  }

  const commit = () => {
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
      } else {
        setDraft(stored);
      }
    } else {
      onChange(text);
    }
  };

  if (readOnly) {
    if (property.type === DatabasePropertyType.Email && stored) {
      return <a href={`mailto:${stored}`}>{stored}</a>;
    }
    if (property.type === DatabasePropertyType.Phone && stored) {
      return <a href={`tel:${stored}`}>{stored}</a>;
    }
    return property.type === DatabasePropertyType.Url && stored ? (
      <a href={stored} target="_blank" rel="noopener noreferrer">
        {stored}
      </a>
    ) : (
      <ReadOnlyText $number={isNumber}>
        {formatNumber(property, stored)}
      </ReadOnlyText>
    );
  }

  return (
    <TextInput
      $number={isNumber}
      type={
        property.type === DatabasePropertyType.Url
          ? "url"
          : property.type === DatabasePropertyType.Email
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
          setDraft(stored);
        }
      }}
    />
  );
}

/**
 * Formats a number as the property is set to display it.
 *
 * @param property the property the number is a value of.
 * @param text the number as text, returned as is for other property types.
 * @returns the text to display.
 */
export function formatNumber(property: DatabaseProperty, text: string) {
  if (property.type !== DatabasePropertyType.Number || text === "") {
    return text;
  }
  const number = Number(text);
  switch (property.options.numberFormat) {
    case "comma":
      return number.toLocaleString();
    case "percent":
      return `${number}%`;
    default:
      return text;
  }
}

/**
 * Edits select, status, multi-select, person and relation values as removable chips.
 */
const IdsValue = observer(function IdsValue_({
  property,
  value,
  documentId,
  readOnly,
  onChange,
}: Props) {
  const { t } = useTranslation();
  const { users, documents } = useStores();
  const single = DatabasePropertyHelper.isSingleChoice(property.type);
  const ids = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? [value]
      : [];

  const choices =
    property.type === DatabasePropertyType.Relation
      ? documents
          .inCollection(property.collectionId)
          .filter((document) => document.id !== documentId)
          .map((document) => ({
            id: document.id,
            name: document.title || t("Untitled"),
            color: undefined,
          }))
      : property.type === DatabasePropertyType.Person
        ? users.orderedData
            .filter((user) => !user.isSuspended)
            .map((user) => ({
              id: user.id,
              name: user.name,
              color: undefined,
            }))
        : (property.options.choices ?? []);
  const byId = new Map(choices.map((choice) => [choice.id, choice]));
  const remaining = choices.filter((choice) => !ids.includes(choice.id));

  const update = (next: string[]) =>
    onChange(next.length === 0 ? null : single ? next[0] : next);

  return (
    <Chips>
      {ids.map((id) => {
        const choice = byId.get(id);
        return (
          <Chip key={id} $color={choice?.color ?? defaultColor}>
            {choice?.name ?? t("Unknown")}
            {!readOnly && (
              <RemoveChip
                type="button"
                aria-label={t("Remove")}
                onClick={() => update(ids.filter((other) => other !== id))}
              >
                ×
              </RemoveChip>
            )}
          </Chip>
        );
      })}
      {!readOnly && remaining.length > 0 && (
        <AddSelect
          value=""
          aria-label={property.name}
          onChange={(ev) => {
            if (ev.target.value) {
              update(single ? [ev.target.value] : [...ids, ev.target.value]);
            }
          }}
        >
          <option value="">{ids.length ? "+" : "—"}</option>
          {remaining.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </AddSelect>
      )}
    </Chips>
  );
});

/** Edits a date as a day, with an end day when the property allows a range. */
function DateValue({ property, value, readOnly, onChange }: Props) {
  const date =
    typeof value === "object" && !Array.isArray(value)
      ? (value as DatabaseDateValue)
      : undefined;
  const start = date?.start.slice(0, 10) ?? "";
  const end = date?.end?.slice(0, 10) ?? start;
  const allowRange = property.options.allowRange !== false;

  if (readOnly) {
    return (
      <ReadOnlyText>
        {start}
        {end && end !== start ? ` → ${end}` : ""}
      </ReadOnlyText>
    );
  }

  const update = (nextStart: string, nextEnd: string) => {
    if (!nextStart) {
      onChange(null);
      return;
    }
    // Moving the start past the end keeps the value a valid single day.
    const validEnd = nextEnd && nextEnd >= nextStart ? nextEnd : nextStart;
    onChange({ start: nextStart, end: validEnd, time: false });
  };

  return (
    <Dates>
      <DateInput
        type="date"
        value={start}
        aria-label={property.name}
        onChange={(ev) => update(ev.target.value, end)}
      />
      {allowRange && start && (
        <>
          <span>→</span>
          <DateInput
            type="date"
            value={end}
            min={start}
            aria-label={`${property.name} end`}
            onChange={(ev) => update(start, ev.target.value)}
          />
        </>
      )}
    </Dates>
  );
}

const TextInput = styled.input<{ $number?: boolean }>`
  width: 100%;
  min-width: 0;
  border: 0;
  outline: 0;
  padding: 4px 6px;
  border-radius: 4px;
  background: transparent;
  color: ${s("text")};
  font-size: 14px;
  text-align: ${(props) => (props.$number ? "right" : "left")};

  &:hover,
  &:focus {
    background: ${s("backgroundSecondary")};
  }
`;

const ReadOnlyText = styled.span<{ $number?: boolean }>`
  display: block;
  padding: 4px 6px;
  font-size: 14px;
  color: ${s("text")};
  text-align: ${(props) => (props.$number ? "right" : "left")};
`;

const Chips = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 2px 4px;
`;

const Chip = styled.span<{ $color: string }>`
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 8px;
  border-radius: 10px;
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  color: ${s("text")};
  background: ${(props) => `${props.$color}33`};
  border: 1px solid ${(props) => `${props.$color}66`};
`;

const RemoveChip = styled.button`
  border: 0;
  padding: 0 0 0 2px;
  background: none;
  color: ${s("textTertiary")};
  cursor: var(--pointer);
  font-size: 14px;
  line-height: 1;

  &:hover {
    color: ${s("text")};
  }
`;

const AddSelect = styled.select`
  border: 0;
  background: transparent;
  color: ${s("textTertiary")};
  font-size: 13px;
  max-width: 44px;
  cursor: var(--pointer);
  border-radius: 4px;

  &:hover,
  &:focus {
    background: ${s("backgroundSecondary")};
  }
`;

const Dates = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 4px;
  color: ${s("textTertiary")};
`;

const DateInput = styled.input`
  border: 0;
  background: transparent;
  color: ${s("text")};
  font-size: 13px;
  padding: 3px 2px;
  border-radius: 4px;
  color-scheme: light dark;

  &:hover,
  &:focus {
    background: ${s("backgroundSecondary")};
  }
`;

export default PropertyValue;
