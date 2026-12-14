import {
  DatabasePropertyType,
  type DatabaseDateValue,
  type DatabasePropertyOptions,
  type DatabasePropertyValue,
} from "../types";

/** Limits that apply to database properties, views and values. */
export const DatabaseValidation = {
  /** The maximum length of a property or view name. */
  maxNameLength: 100,
  /** The maximum number of properties on a collection. */
  maxProperties: 50,
  /** The maximum number of views on a collection. */
  maxViews: 30,
  /** The maximum number of choices on a select property. */
  maxChoices: 200,
  /** The maximum length of a text or url value. */
  maxTextLength: 2000,
  /** The maximum number of ids in a multi-select or person value. */
  maxIds: 50,
  /** The maximum number of documents a relation value can refer to. */
  maxRelations: 50,
  /** The maximum number of values written in one request. */
  maxValuesPerUpdate: 50,
  /** The maximum number of filters or sorts on a view. */
  maxConditions: 20,
};

/** The indexed columns a value is stored in, alongside the raw value. */
export type NormalizedPropertyValue = {
  value: DatabasePropertyValue;
  valueText: string | null;
  valueNumber: number | null;
  valueBoolean: boolean | null;
  valueDateStart: Date | null;
  valueDateEnd: Date | null;
  valueIds: string[] | null;
};

const uuidRegex =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const dayRegex = /^(\d{4})-(\d{2})-(\d{2})$/;

const emptyColumns = {
  valueText: null,
  valueNumber: null,
  valueBoolean: null,
  valueDateStart: null,
  valueDateEnd: null,
  valueIds: null,
};

/**
 * Helpers to validate and convert the values of database properties. Shared
 * by the server, which stores values, and the client, which edits them.
 */
export class DatabasePropertyHelper {
  /**
   * Whether the given string is a UUID.
   *
   * @param value the string to check.
   * @returns true if the string is a UUID.
   */
  static isUUID(value: unknown): value is string {
    return typeof value === "string" && uuidRegex.test(value);
  }

  /**
   * Parses a calendar day into the UTC midnight that starts it. Days are
   * stored without a timezone so that they do not shift between viewers.
   *
   * @param value the day as YYYY-MM-DD.
   * @returns the date, or undefined if the string is not a valid day.
   */
  static parseDay(value: unknown): Date | undefined {
    if (typeof value !== "string") {
      return undefined;
    }
    const match = dayRegex.exec(value);
    if (!match) {
      return undefined;
    }
    const [year, month, day] = [
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
    ];
    const date = new Date(Date.UTC(year, month - 1, day));

    // Rejects days that overflow into the next month, such as 2026-02-30.
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return undefined;
    }
    return date;
  }

  /**
   * Formats a date stored at UTC midnight as a calendar day.
   *
   * @param date the date to format.
   * @returns the day as YYYY-MM-DD.
   */
  static formatDay(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  /**
   * Parses a timestamp with a time of day.
   *
   * @param value the timestamp as an ISO 8601 string.
   * @returns the date, or undefined if the string is not a valid timestamp.
   */
  static parseTimestamp(value: unknown): Date | undefined {
    if (typeof value !== "string" || dayRegex.test(value)) {
      return undefined;
    }
    const date = new Date(value);
    return isNaN(date.getTime()) ? undefined : date;
  }

  /**
   * Whether a value clears the property rather than setting it.
   *
   * @param value the value sent by a client.
   * @returns true if the stored value should be removed.
   */
  static isEmpty(value: unknown): boolean {
    return (
      value === null ||
      value === undefined ||
      value === "" ||
      (Array.isArray(value) && value.length === 0)
    );
  }

  /**
   * Validates a value against the type and options of its property, and
   * converts it to the columns it is stored in.
   *
   * @param type the type of the property.
   * @param options the options of the property.
   * @param raw the value sent by a client.
   * @returns the columns to store, or null if the value clears the property.
   * @throws Error with a message for the client if the value is not valid.
   */
  static normalize(
    type: DatabasePropertyType,
    options: DatabasePropertyOptions | null | undefined,
    raw: unknown
  ): NormalizedPropertyValue | null {
    if (this.isEmpty(raw)) {
      return null;
    }

    switch (type) {
      case DatabasePropertyType.Text: {
        const text = this.assertString(raw);
        return { ...emptyColumns, value: text, valueText: text };
      }

      case DatabasePropertyType.Url: {
        const text = this.assertString(raw);
        let url: URL;
        try {
          url = new URL(text);
        } catch {
          throw new Error("Value must be a valid URL");
        }
        if (url.protocol !== "http:" && url.protocol !== "https:") {
          throw new Error("Value must be an http or https URL");
        }
        return { ...emptyColumns, value: text, valueText: text };
      }

      case DatabasePropertyType.Number: {
        if (typeof raw !== "number" || !Number.isFinite(raw)) {
          throw new Error("Value must be a finite number");
        }
        return { ...emptyColumns, value: raw, valueNumber: raw };
      }

      case DatabasePropertyType.Checkbox: {
        if (typeof raw !== "boolean") {
          throw new Error("Value must be a boolean");
        }
        return { ...emptyColumns, value: raw, valueBoolean: raw };
      }

      case DatabasePropertyType.Select: {
        const id = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
        if (!this.isUUID(id)) {
          throw new Error("Value must be the id of a choice");
        }
        this.assertChoices(options, [id]);
        return { ...emptyColumns, value: id, valueIds: [id] };
      }

      case DatabasePropertyType.MultiSelect: {
        const ids = this.assertIds(raw);
        this.assertChoices(options, ids);
        return { ...emptyColumns, value: ids, valueIds: ids };
      }

      case DatabasePropertyType.Person: {
        const ids = this.assertIds(raw);
        return { ...emptyColumns, value: ids, valueIds: ids };
      }

      case DatabasePropertyType.Relation: {
        const ids = this.assertIds(raw, DatabaseValidation.maxRelations);
        return { ...emptyColumns, value: ids, valueIds: ids };
      }

      case DatabasePropertyType.Date:
        return this.normalizeDate(options, raw);

      default:
        throw new Error("Unsupported property type");
    }
  }

  /**
   * Validates the options of a property for its type, dropping settings that
   * do not apply to the type.
   *
   * @param type the type of the property.
   * @param options the options sent by a client.
   * @returns the options to store.
   * @throws Error with a message for the client if the options are not valid.
   */
  static normalizeOptions(
    type: DatabasePropertyType,
    options: DatabasePropertyOptions | null | undefined
  ): DatabasePropertyOptions {
    const input = options ?? {};

    switch (type) {
      case DatabasePropertyType.Select:
      case DatabasePropertyType.MultiSelect: {
        const choices = input.choices ?? [];
        if (choices.length > DatabaseValidation.maxChoices) {
          throw new Error(
            `A property cannot have more than ${DatabaseValidation.maxChoices} choices`
          );
        }
        const ids = new Set<string>();
        const names = new Set<string>();
        for (const choice of choices) {
          if (!this.isUUID(choice.id)) {
            throw new Error("Choice id must be a UUID");
          }
          const name = choice.name?.trim();
          if (!name || name.length > DatabaseValidation.maxNameLength) {
            throw new Error(
              `Choice name must be between 1 and ${DatabaseValidation.maxNameLength} characters`
            );
          }
          if (ids.has(choice.id) || names.has(name.toLowerCase())) {
            throw new Error("Choices must be unique");
          }
          ids.add(choice.id);
          names.add(name.toLowerCase());
        }
        return {
          choices: choices.map((choice) => ({
            id: choice.id,
            name: choice.name.trim(),
            ...(choice.color ? { color: choice.color } : {}),
          })),
        };
      }

      case DatabasePropertyType.Number:
        return { numberFormat: input.numberFormat ?? "plain" };

      case DatabasePropertyType.Date:
        return {
          includeTime: !!input.includeTime,
          allowRange: input.allowRange ?? true,
        };

      default:
        return {};
    }
  }

  private static normalizeDate(
    options: DatabasePropertyOptions | null | undefined,
    raw: unknown
  ): NormalizedPropertyValue {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new Error("Value must be an object with a start date");
    }

    const input = raw as Partial<DatabaseDateValue>;
    const time = !!input.time;

    if (time && !options?.includeTime) {
      throw new Error("This property does not allow a time of day");
    }

    const parse = (value: unknown) =>
      time ? this.parseTimestamp(value) : this.parseDay(value);

    const start = parse(input.start);
    if (!start) {
      throw new Error(
        time
          ? "start must be an ISO 8601 timestamp"
          : "start must be a date formatted as YYYY-MM-DD"
      );
    }

    let end = start;
    if (input.end !== undefined && input.end !== null && input.end !== "") {
      const parsed = parse(input.end);
      if (!parsed) {
        throw new Error(
          time
            ? "end must be an ISO 8601 timestamp"
            : "end must be a date formatted as YYYY-MM-DD"
        );
      }
      end = parsed;
    }

    if (end.getTime() < start.getTime()) {
      throw new Error("end must not be before start");
    }
    if (end.getTime() !== start.getTime() && options?.allowRange === false) {
      throw new Error("This property does not allow a date range");
    }

    const format = (date: Date) =>
      time ? date.toISOString() : this.formatDay(date);

    return {
      ...emptyColumns,
      value: { start: format(start), end: format(end), time },
      valueDateStart: start,
      valueDateEnd: end,
    };
  }

  private static assertString(raw: unknown): string {
    if (typeof raw !== "string") {
      throw new Error("Value must be a string");
    }
    const text = raw.trim();
    if (text.length > DatabaseValidation.maxTextLength) {
      throw new Error(
        `Value must be ${DatabaseValidation.maxTextLength} characters or less`
      );
    }
    return text;
  }

  private static assertIds(
    raw: unknown,
    max: number = DatabaseValidation.maxIds
  ): string[] {
    if (!Array.isArray(raw) || !raw.every((id) => this.isUUID(id))) {
      throw new Error("Value must be an array of ids");
    }
    const ids = [...new Set(raw as string[])];
    if (ids.length > max) {
      throw new Error(`Value cannot contain more than ${max} ids`);
    }
    return ids;
  }

  private static assertChoices(
    options: DatabasePropertyOptions | null | undefined,
    ids: string[]
  ) {
    const known = new Set((options?.choices ?? []).map((choice) => choice.id));
    if (!ids.every((id) => known.has(id))) {
      throw new Error("Value must be the id of a choice of this property");
    }
  }
}
