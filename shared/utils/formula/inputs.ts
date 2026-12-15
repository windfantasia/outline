import {
  DatabasePropertyType,
  type DatabaseDateValue,
  type DatabaseFormulaValue,
  type DatabasePropertyOptions,
  type DatabaseRollupValue,
} from "../../types";
import {
  formatCsvValue,
  type DatabaseCsvLookups,
  type DatabaseCsvProperty,
} from "../DatabaseCsvHelper";
import type { FormulaInput } from "./types";
import { numberToText } from "./values";

const emptyInput: FormulaInput = { kind: "empty" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function dateInput(value: unknown): FormulaInput {
  if (!isRecord(value) || typeof value.start !== "string") {
    return emptyInput;
  }
  const date: DatabaseDateValue = {
    start: value.start,
    ...(typeof value.end === "string" ? { end: value.end } : {}),
    ...(value.time ? { time: true } : {}),
  };
  return { kind: "date", value: date };
}

function momentInput(value: unknown): FormulaInput {
  const date =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(value)
        : undefined;
  return date && !isNaN(date.getTime())
    ? { kind: "date", value: { start: date.toISOString(), time: true } }
    : emptyInput;
}

function rollupInput(value: unknown): FormulaInput {
  if (!isRecord(value)) {
    return emptyInput;
  }
  const rollup = value as DatabaseRollupValue;
  switch (rollup.kind) {
    case "number":
    case "percent":
      return typeof rollup.value === "number" && Number.isFinite(rollup.value)
        ? { kind: "number", value: rollup.value }
        : emptyInput;
    case "date":
      return dateInput(rollup.value);
    case "items": {
      const text = (Array.isArray(rollup.items) ? rollup.items : [])
        .map((item) => item?.text)
        .filter((item): item is string => typeof item === "string" && !!item)
        .join(", ");
      return text ? { kind: "text", value: text } : emptyInput;
    }
    default:
      return emptyInput;
  }
}

function formulaInput(value: unknown): FormulaInput {
  if (!isRecord(value)) {
    return emptyInput;
  }
  const result = value as DatabaseFormulaValue;
  switch (result.kind) {
    case "number":
    case "text":
    case "boolean":
      return result;
    case "date":
      return dateInput(result.value);
    case "error":
      return { kind: "error", message: String(result.message) };
    default:
      return emptyInput;
  }
}

/**
 * Converts the value of a property to the value a formula reads. The values
 * are those the server stores, with created and updated times as ISO
 * timestamps and created and updated by as user ids, the same as for a CSV
 * export.
 *
 * @param property the property the value belongs to, or "title" for the title
 * of the row.
 * @param value the value, undefined when the row has none. The value of a
 * rollup is a DatabaseRollupValue or null, that of a formula a
 * DatabaseFormulaValue or null.
 * @param lookups the names of the users and documents the value refers to.
 * @returns the value to read, empty when there is none. An unchecked checkbox
 * reads as false.
 */
export function toFormulaInput(
  property: DatabaseCsvProperty | "title",
  value: unknown,
  lookups: DatabaseCsvLookups = {}
): FormulaInput {
  if (property === "title") {
    return typeof value === "string" && value !== ""
      ? { kind: "text", value }
      : emptyInput;
  }

  switch (property.type) {
    case DatabasePropertyType.Number:
    case DatabasePropertyType.UniqueId:
      return typeof value === "number" && Number.isFinite(value)
        ? { kind: "number", value }
        : emptyInput;

    case DatabasePropertyType.Checkbox:
      return { kind: "boolean", value: value === true };

    case DatabasePropertyType.Date:
      return dateInput(value);

    case DatabasePropertyType.CreatedTime:
    case DatabasePropertyType.UpdatedTime:
      return momentInput(value);

    case DatabasePropertyType.Rollup:
      return rollupInput(value);

    case DatabasePropertyType.Formula:
      return formulaInput(value);

    case DatabasePropertyType.Text:
    case DatabasePropertyType.Url:
    case DatabasePropertyType.Email:
    case DatabasePropertyType.Phone:
      return typeof value === "string" && value !== ""
        ? { kind: "text", value }
        : emptyInput;

    default: {
      // Choices, people, relations, files and authors read as their names.
      const text = formatCsvValue(property, value, lookups);
      return text ? { kind: "text", value: text } : emptyInput;
    }
  }
}

function idsOf(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }
  return typeof value === "string" && value !== "" ? [value] : [];
}

function textItems(names: Array<string | undefined>): FormulaInput[] {
  return names
    .filter((name): name is string => !!name)
    .map((name) => ({ kind: "text", value: name }));
}

/**
 * Converts the value of a property to the value a formula reads, as
 * toFormulaInput does, except that people, the choices of a multi-select,
 * related rows and the original values of a rollup are read as a list. The
 * list reads as the same text as toFormulaInput gives where text is expected.
 *
 * @param property the property the value belongs to, or "title" for the title
 * of the row.
 * @param value the value, undefined when the row has none.
 * @param lookups the names of the users and documents the value refers to.
 * Related rows are those whose titles the lookups have, the rows the user can
 * read.
 * @returns the value to read.
 */
export function toFormulaListInput(
  property: DatabaseCsvProperty | "title",
  value: unknown,
  lookups: DatabaseCsvLookups = {}
): FormulaInput {
  const input = toFormulaInput(property, value, lookups);
  if (property === "title") {
    return input;
  }
  const text = input.kind === "text" ? input.value : "";

  switch (property.type) {
    case DatabasePropertyType.MultiSelect: {
      const choices = property.options?.choices ?? [];
      const items = textItems(
        idsOf(value).map(
          (id) => choices.find((choice) => choice.id === id)?.name
        )
      );
      return { kind: "list", items, text };
    }

    case DatabasePropertyType.Person: {
      const items = textItems(
        idsOf(value).map((id) => lookups.users?.[id]?.name)
      );
      return { kind: "list", items, text };
    }

    case DatabasePropertyType.Relation: {
      const items = idsOf(value).flatMap<FormulaInput>((id) => {
        const title = lookups.documents?.[id];
        return title === undefined ? [] : [{ kind: "row", id, title }];
      });
      return { kind: "list", items, text };
    }

    case DatabasePropertyType.Rollup: {
      if (!isRecord(value) || value.kind !== "items") {
        return input;
      }
      const rollup = value as Extract<DatabaseRollupValue, { kind: "items" }>;
      const items = textItems(
        (Array.isArray(rollup.items) ? rollup.items : []).map((item) =>
          typeof item?.text === "string" ? item.text : undefined
        )
      );
      return { kind: "list", items, text };
    }

    default:
      return input;
  }
}

/**
 * Writes the result of a formula as text, as it is shown in a cell or
 * written to a CSV file.
 *
 * @param value the result of the formula.
 * @param property the formula property, whose number format is applied to a
 * number.
 * @returns the text, empty for an error or no result. A checkbox is "true" or
 * "false".
 */
export function formatFormulaValue(
  value: DatabaseFormulaValue | null | undefined,
  property?: { options?: DatabasePropertyOptions | null } | null
): string {
  if (!value) {
    return "";
  }
  switch (value.kind) {
    case "number": {
      const rounded = Number(value.value.toPrecision(15));
      switch (property?.options?.numberFormat) {
        case "comma":
          return rounded.toLocaleString("en-US", { maximumFractionDigits: 15 });
        case "percent":
          return `${numberToText(rounded)}%`;
        default:
          return numberToText(rounded);
      }
    }
    case "text":
      return value.value;
    case "boolean":
      return value.value ? "true" : "false";
    case "date": {
      const { start, end } = value.value;
      return end && end !== start ? `${start} → ${end}` : start;
    }
    default:
      return "";
  }
}
