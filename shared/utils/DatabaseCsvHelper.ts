import {
  DatabasePropertyType,
  type DatabaseDateValue,
  type DatabasePropertyChoice,
  type DatabasePropertyOptions,
} from "../types";
import { DatabasePropertyHelper } from "./DatabasePropertyHelper";

/** The part of a property that decides how its values are read and written. */
export type DatabaseCsvProperty = {
  /** The type of the property. */
  type: DatabasePropertyType;
  /** The options of the property, such as the choices of a select. */
  options?: DatabasePropertyOptions | null;
};

/** The names that ids in values are shown as, and found by when importing. */
export type DatabaseCsvLookups = {
  /** The users that person values can refer to, by user id. */
  users?: Record<string, { name: string; email?: string | null }>;
  /** The titles of the documents that relation values refer to, by id. */
  documents?: Record<string, string>;
};

/** The result of reading a value from a CSV cell. */
export type DatabaseCsvParsedValue = {
  /**
   * The value to store, in the format the property type is written in. Not
   * set when the cell is empty or cannot be read as the property type.
   */
  value?: unknown;
  /**
   * The names of choices that the cell uses and the property does not have
   * yet. Once the choices are created, parsing the cell again gives a value.
   */
  newChoices?: string[];
};

const rangeSeparators = [" → ", "→", " ~ "];

const truthy = new Set(["true", "yes", "y", "1", "checked", "✓"]);
const falsy = new Set(["false", "no", "n", "0", "unchecked"]);

const dayPattern = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;

const pad = (value: string) => value.padStart(2, "0");

/** Implements formatCsvValue and parseCsvValue. */
class DatabaseCsvConverter {
  /**
   * Converts the value of a property to the text of a CSV cell. Created and
   * updated times are expected as ISO timestamps and created and updated by
   * as user ids, as the server provides them for computed properties.
   *
   * @param property the property the value belongs to.
   * @param value the stored value, undefined when the row has none.
   * @param lookups the names of the users and documents the value refers to.
   * @returns the text of the cell, empty when there is no value.
   */
  static format(
    property: DatabaseCsvProperty,
    value: unknown,
    lookups: DatabaseCsvLookups = {}
  ): string {
    if (property.type === DatabasePropertyType.Checkbox) {
      return value === true ? "true" : "false";
    }
    if (value === null || value === undefined || value === "") {
      return "";
    }

    switch (property.type) {
      case DatabasePropertyType.Select:
      case DatabasePropertyType.Status:
      case DatabasePropertyType.MultiSelect: {
        const choices = property.options?.choices ?? [];
        return this.toList(value)
          .map((id) => choices.find((choice) => choice.id === id)?.name)
          .filter((name): name is string => !!name)
          .join(", ");
      }

      case DatabasePropertyType.Person:
        return this.toList(value)
          .map((id) => lookups.users?.[id]?.name)
          .filter((name): name is string => !!name)
          .join(", ");

      case DatabasePropertyType.CreatedBy:
      case DatabasePropertyType.UpdatedBy:
        return typeof value === "string"
          ? (lookups.users?.[value]?.name ?? "")
          : "";

      case DatabasePropertyType.Relation:
        return this.toList(value)
          .map((id) => lookups.documents?.[id])
          .filter((title): title is string => !!title)
          .join(", ");

      case DatabasePropertyType.Date:
        return this.formatDate(value);

      case DatabasePropertyType.File:
        return Array.isArray(value)
          ? value
              .map((file) => {
                const name =
                  typeof file === "object" && file !== null
                    ? (file as { name?: unknown }).name
                    : undefined;
                return typeof name === "string" ? name : "";
              })
              .filter(Boolean)
              .join(", ")
          : "";

      case DatabasePropertyType.UniqueId: {
        const prefix = property.options?.prefix;
        const number = typeof value === "number" ? String(value) : "";
        return prefix && number ? `${prefix}-${number}` : number;
      }

      case DatabasePropertyType.CreatedTime:
      case DatabasePropertyType.UpdatedTime:
        return value instanceof Date
          ? value.toISOString()
          : typeof value === "string"
            ? value
            : "";

      default:
        return typeof value === "object"
          ? ""
          : String(value as string | number | boolean);
    }
  }

  /**
   * Converts the text of a CSV cell to the value of a property. Cells of
   * relation, file and computed properties are never imported.
   *
   * @param property the property to read the cell as.
   * @param text the text of the cell.
   * @param lookups the users that person cells are matched against.
   * @returns the value to store, and the names of choices to create first.
   */
  static parse(
    property: DatabaseCsvProperty,
    text: string,
    lookups: DatabaseCsvLookups = {}
  ): DatabaseCsvParsedValue {
    const trimmed = text.trim();
    if (!trimmed) {
      return {};
    }

    switch (property.type) {
      case DatabasePropertyType.Text:
      case DatabasePropertyType.Url:
      case DatabasePropertyType.Email:
      case DatabasePropertyType.Phone:
        return { value: trimmed };

      case DatabasePropertyType.Number: {
        const number = Number(trimmed.replace(/[,%\s]/g, ""));
        return Number.isFinite(number) ? { value: number } : {};
      }

      case DatabasePropertyType.Checkbox: {
        const key = trimmed.toLowerCase();
        if (truthy.has(key)) {
          return { value: true };
        }
        return falsy.has(key) ? { value: false } : {};
      }

      case DatabasePropertyType.Date:
        return this.parseDate(property.options, trimmed);

      case DatabasePropertyType.Select:
      case DatabasePropertyType.Status:
        return this.parseChoices(property.options, [trimmed], true);

      case DatabasePropertyType.MultiSelect:
        return this.parseChoices(property.options, this.splitList(trimmed));

      case DatabasePropertyType.Person: {
        const users = Object.entries(lookups.users ?? {});
        const ids = new Set<string>();
        for (const part of this.splitList(trimmed)) {
          const key = part.toLowerCase();
          const match = users.find(
            ([, user]) =>
              user.name.trim().toLowerCase() === key ||
              user.email?.trim().toLowerCase() === key
          );
          if (match) {
            ids.add(match[0]);
          }
        }
        return ids.size ? { value: [...ids] } : {};
      }

      default:
        return {};
    }
  }

  private static toList(value: unknown): string[] {
    if (Array.isArray(value)) {
      return value.filter((item): item is string => typeof item === "string");
    }
    return typeof value === "string" ? [value] : [];
  }

  private static splitList(text: string): string[] {
    return text
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
  }

  private static formatDate(value: unknown): string {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return "";
    }
    const { start, end } = value as DatabaseDateValue;
    if (typeof start !== "string") {
      return "";
    }
    return typeof end === "string" && end !== start
      ? `${start} → ${end}`
      : start;
  }

  /**
   * Reads one moment of a date cell. A day is accepted as yyyy-MM-dd,
   * yyyy/MM/dd or yyyy.MM.dd, a moment as an ISO 8601 timestamp.
   */
  private static parseMoment(
    text: string,
    includeTime: boolean
  ): { text: string; time: boolean } | undefined {
    const day = dayPattern.exec(text);
    if (day) {
      const normalized = `${day[1]}-${pad(day[2])}-${pad(day[3])}`;
      return DatabasePropertyHelper.parseDay(normalized)
        ? { text: normalized, time: false }
        : undefined;
    }

    const moment = DatabasePropertyHelper.parseTimestamp(
      text.replace(/^(\d{4}-\d{2}-\d{2}) (?=\d)/, "$1T")
    );
    if (!moment) {
      return undefined;
    }
    // Without a time of day in the property, only the day is kept.
    return includeTime
      ? { text: moment.toISOString(), time: true }
      : { text: moment.toISOString().slice(0, 10), time: false };
  }

  private static parseDate(
    options: DatabasePropertyOptions | null | undefined,
    text: string
  ): DatabaseCsvParsedValue {
    const includeTime = !!options?.includeTime;
    const separator = rangeSeparators.find((item) => text.includes(item));
    const [startText, endText] = separator
      ? [
          text.slice(0, text.indexOf(separator)),
          text.slice(text.indexOf(separator) + separator.length),
        ]
      : [text, undefined];

    const start = this.parseMoment(startText.trim(), includeTime);
    if (!start) {
      return {};
    }
    let end = start;
    if (endText !== undefined && options?.allowRange !== false) {
      const parsed = this.parseMoment(endText.trim(), includeTime);
      if (!parsed || parsed.time !== start.time) {
        return {};
      }
      end = parsed;
    }

    // A range that ends before it starts cannot be stored.
    if (end.text < start.text) {
      return {};
    }
    return { value: { start: start.text, end: end.text, time: start.time } };
  }

  private static parseChoices(
    options: DatabasePropertyOptions | null | undefined,
    names: string[],
    single = false
  ): DatabaseCsvParsedValue {
    const choices: DatabasePropertyChoice[] = options?.choices ?? [];
    const ids: string[] = [];
    const newChoices: string[] = [];

    for (const name of names) {
      const key = name.toLowerCase();
      const match = choices.find(
        (choice) => choice.name.trim().toLowerCase() === key
      );
      if (match) {
        if (!ids.includes(match.id)) {
          ids.push(match.id);
        }
      } else if (!newChoices.some((item) => item.toLowerCase() === key)) {
        newChoices.push(name);
      }
    }

    const result: DatabaseCsvParsedValue = {};
    if (ids.length) {
      result.value = single ? ids[0] : ids;
    }
    if (newChoices.length) {
      result.newChoices = newChoices;
    }
    return result;
  }
}

/**
 * Converts the value of a property to the text of a CSV cell. Created and
 * updated times are expected as ISO timestamps and created and updated by as
 * user ids, as the server provides them for computed properties. Pure, shared
 * by the server that exports and the client that imports.
 *
 * @param property the property the value belongs to.
 * @param value the stored value, undefined when the row has none.
 * @param lookups the names of the users and documents the value refers to.
 * @returns the text of the cell, empty when there is no value.
 */
export function formatCsvValue(
  property: DatabaseCsvProperty,
  value: unknown,
  lookups: DatabaseCsvLookups = {}
): string {
  return DatabaseCsvConverter.format(property, value, lookups);
}

/**
 * Converts the text of a CSV cell to the value of a property. Cells of
 * relation, file and computed properties are never imported, and cells that
 * cannot be read give no value. Names of choices the property does not have
 * are returned as newChoices, and parsing again with the choices created
 * gives the value.
 *
 * @param property the property to read the cell as.
 * @param text the text of the cell.
 * @param lookups the users that person cells are matched against.
 * @returns the value to store, and the names of choices to create first.
 */
export function parseCsvValue(
  property: DatabaseCsvProperty,
  text: string,
  lookups: DatabaseCsvLookups = {}
): DatabaseCsvParsedValue {
  return DatabaseCsvConverter.parse(property, text, lookups);
}
