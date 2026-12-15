import {
  DatabaseCalculation,
  DatabaseFeatureValidation,
  DatabasePropertyType,
  type DatabaseDateValue,
  type DatabaseFileValue,
  type DatabaseFilterGroup,
  type DatabaseFilterItem,
  type DatabasePropertyOptions,
  type DatabasePropertyValue,
  type DatabaseRollupCalculation,
  type DatabaseStatusGroup,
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
  /** The maximum depth of nested filter groups, counting the top level. */
  maxFilterDepth: 3,
  /** The maximum length of the prefix of a unique id property. */
  maxPrefixLength: 10,
  /** The maximum length of a phone value. */
  maxPhoneLength: 30,
  /** The maximum number of files in a file value. */
  maxFiles: 20,
  /** The maximum number of rows read from a CSV file. */
  maxImportRows: 1000,
  /** The maximum number of rows created by one import request. */
  maxImportBatch: 100,
  /** The maximum number of rows written to an exported CSV file. */
  maxExportRows: 10000,
  /** The maximum number of row templates on a collection. */
  maxRowTemplates: 50,
  /** The maximum length of the formula of a formula property. */
  maxFormulaLength: 2000,
  /** The maximum nesting depth of a formula expression. */
  maxFormulaDepth: 50,
  /** The maximum depth of formulas that reference other formulas. */
  maxFormulaReferences: 10,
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

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const phoneRegex = /^[0-9+\-() .]+$/;

const prefixRegex = /^[A-Za-z0-9]*$/;

const statusGroups: DatabaseStatusGroup[] = ["todo", "in_progress", "done"];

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
   * Whether an entry of a list of filters is a group of conditions.
   *
   * @param item the entry to check.
   * @returns true if the entry is a group.
   */
  static isFilterGroup(item: DatabaseFilterItem): item is DatabaseFilterGroup {
    return Array.isArray((item as DatabaseFilterGroup).filters);
  }

  /**
   * The calculations that can be applied to a column of the table.
   *
   * @param type the type of the property, or "title" for the title column.
   * @returns the calculations that apply to the column.
   */
  static calculationsFor(
    type: DatabasePropertyType | "title"
  ): DatabaseCalculation[] {
    const {
      CountAll,
      CountValues,
      CountUnique,
      CountEmpty,
      CountNotEmpty,
      PercentEmpty,
      PercentNotEmpty,
      Sum,
      Average,
      Median,
      Min,
      Max,
      Range,
    } = DatabaseCalculation;
    const counts = [
      CountAll,
      CountValues,
      CountUnique,
      CountEmpty,
      CountNotEmpty,
      PercentEmpty,
      PercentNotEmpty,
    ];
    switch (type) {
      case "title":
      case DatabasePropertyType.CreatedBy:
      case DatabasePropertyType.UpdatedBy:
      case DatabasePropertyType.Rollup:
      case DatabasePropertyType.Formula:
      case DatabasePropertyType.Button:
        return [CountAll];
      case DatabasePropertyType.CreatedTime:
      case DatabasePropertyType.UpdatedTime:
        return [CountAll, Min, Max, Range];
      case DatabasePropertyType.File:
        return [
          CountAll,
          CountValues,
          CountEmpty,
          CountNotEmpty,
          PercentEmpty,
          PercentNotEmpty,
        ];
      case DatabasePropertyType.Number:
      case DatabasePropertyType.UniqueId:
        return [...counts, Sum, Average, Median, Min, Max, Range];
      case DatabasePropertyType.Date:
        return [...counts, Min, Max, Range];
      case DatabasePropertyType.Checkbox:
        return [
          CountAll,
          DatabaseCalculation.Checked,
          DatabaseCalculation.Unchecked,
          DatabaseCalculation.PercentChecked,
          DatabaseCalculation.PercentUnchecked,
        ];
      default:
        return counts;
    }
  }

  /**
   * The calculations a rollup can apply to the values of a property of the
   * related rows.
   *
   * @param targetType the type of the property the rollup reads, or "title"
   * for the title of the related rows.
   * @returns show_original followed by the calculations of a column of that type.
   */
  static rollupCalculationsFor(
    targetType: DatabasePropertyType | "title"
  ): DatabaseRollupCalculation[] {
    return [
      "show_original",
      ...DatabasePropertyHelper.calculationsFor(targetType),
    ];
  }

  /**
   * The database whose rows a relation property refers to.
   *
   * @param property the relation property.
   * @returns the database the relation refers to, which is the database of
   * the property itself unless the options name another.
   */
  static relationTarget(property: {
    databaseId: string;
    options?: DatabasePropertyOptions | null;
  }): string {
    return property.options?.relationDatabaseId ?? property.databaseId;
  }

  /**
   * Whether the values of a property type are computed by the server and
   * cannot be written by clients. A button holds no value at all, so it is
   * treated as computed.
   *
   * @param type the type of the property.
   * @returns true if the type is computed.
   */
  static isComputed(type: DatabasePropertyType): boolean {
    return (
      type === DatabasePropertyType.CreatedTime ||
      type === DatabasePropertyType.CreatedBy ||
      type === DatabasePropertyType.UpdatedTime ||
      type === DatabasePropertyType.UpdatedBy ||
      type === DatabasePropertyType.UniqueId ||
      type === DatabasePropertyType.Rollup ||
      type === DatabasePropertyType.Formula ||
      type === DatabasePropertyType.Button
    );
  }

  /**
   * Whether a property type holds a single choice of its options.
   *
   * @param type the type of the property.
   * @returns true for select and status properties.
   */
  static isSingleChoice(type: DatabasePropertyType): boolean {
    return (
      type === DatabasePropertyType.Select ||
      type === DatabasePropertyType.Status
    );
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
    if (this.isComputed(type)) {
      throw new Error("This property is read only");
    }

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

      case DatabasePropertyType.Email: {
        const text = this.assertString(raw);
        if (!emailRegex.test(text)) {
          throw new Error("Value must be a valid email address");
        }
        return { ...emptyColumns, value: text, valueText: text };
      }

      case DatabasePropertyType.Phone: {
        const text = this.assertString(raw);
        if (
          !phoneRegex.test(text) ||
          text.length > DatabaseValidation.maxPhoneLength
        ) {
          throw new Error("Value must be a valid phone number");
        }
        return { ...emptyColumns, value: text, valueText: text };
      }

      case DatabasePropertyType.Status:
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

      case DatabasePropertyType.File: {
        const files = this.assertFiles(raw);
        // The stored value is a list of files, which is not a member of
        // DatabasePropertyValue so that existing consumers of the union are
        // not affected.
        return {
          ...emptyColumns,
          value: files as unknown as DatabasePropertyValue,
          valueText: files.map((file) => file.name).join(" "),
          valueIds: files.map((file) => file.id),
        };
      }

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
      case DatabasePropertyType.Status:
      case DatabasePropertyType.Select:
      case DatabasePropertyType.MultiSelect: {
        const choices = input.choices ?? [];
        if (choices.length > DatabaseValidation.maxChoices) {
          throw new Error(
            `A property cannot have more than ${DatabaseValidation.maxChoices} choices`
          );
        }
        if (type === DatabasePropertyType.Status && choices.length === 0) {
          throw new Error("A status property needs at least one choice");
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
          if (
            type === DatabasePropertyType.Status &&
            choice.group !== undefined &&
            !statusGroups.includes(choice.group)
          ) {
            throw new Error("Choice group must be todo, in_progress or done");
          }
          ids.add(choice.id);
          names.add(name.toLowerCase());
        }
        return {
          choices: choices.map((choice) => ({
            id: choice.id,
            name: choice.name.trim(),
            ...(choice.color ? { color: choice.color } : {}),
            ...(type === DatabasePropertyType.Status
              ? { group: choice.group ?? "todo" }
              : {}),
          })),
        };
      }

      case DatabasePropertyType.UniqueId: {
        const prefix = (input.prefix ?? "").trim();
        if (prefix.length > DatabaseValidation.maxPrefixLength) {
          throw new Error(
            `Prefix must be ${DatabaseValidation.maxPrefixLength} characters or less`
          );
        }
        if (!prefixRegex.test(prefix)) {
          throw new Error("Prefix can only contain letters and numbers");
        }
        return prefix ? { prefix } : {};
      }

      case DatabasePropertyType.Relation: {
        const { relationDatabaseId, relatedPropertyId } = input;
        if (relationDatabaseId !== undefined) {
          if (!this.isUUID(relationDatabaseId)) {
            throw new Error("Relation database must be a UUID");
          }
        }
        if (relatedPropertyId !== undefined) {
          if (!this.isUUID(relatedPropertyId)) {
            throw new Error("Related property must be a UUID");
          }
        }
        return {
          ...(relationDatabaseId ? { relationDatabaseId } : {}),
          ...(relatedPropertyId ? { relatedPropertyId } : {}),
        };
      }

      case DatabasePropertyType.Rollup: {
        const {
          rollupRelationPropertyId,
          rollupTargetPropertyId,
          rollupCalculation,
        } = input;
        if (
          rollupRelationPropertyId !== undefined &&
          !this.isUUID(rollupRelationPropertyId)
        ) {
          throw new Error("Rollup relation must be a property id");
        }
        if (
          rollupTargetPropertyId !== undefined &&
          rollupTargetPropertyId !== "title" &&
          !this.isUUID(rollupTargetPropertyId)
        ) {
          throw new Error("Rollup property must be a property id or title");
        }
        if (
          rollupCalculation !== undefined &&
          rollupCalculation !== "show_original" &&
          !Object.values(DatabaseCalculation).includes(rollupCalculation)
        ) {
          throw new Error("Rollup calculation is not valid");
        }
        return {
          ...(rollupRelationPropertyId ? { rollupRelationPropertyId } : {}),
          ...(rollupTargetPropertyId ? { rollupTargetPropertyId } : {}),
          ...(rollupCalculation ? { rollupCalculation } : {}),
        };
      }

      case DatabasePropertyType.Formula: {
        const { formula } = input;
        if (formula !== undefined && typeof formula !== "string") {
          throw new Error("Formula must be a string");
        }
        if (formula && formula.length > DatabaseValidation.maxFormulaLength) {
          throw new Error(
            `Formula must be ${DatabaseValidation.maxFormulaLength} characters or less`
          );
        }
        return {
          ...(formula ? { formula } : {}),
          numberFormat: input.numberFormat ?? "plain",
        };
      }

      case DatabasePropertyType.Button: {
        const label = input.label?.trim() ?? "";
        if (label.length > DatabaseFeatureValidation.maxButtonLabelLength) {
          throw new Error(
            `Label must be ${DatabaseFeatureValidation.maxButtonLabelLength} characters or less`
          );
        }
        const actions = input.actions ?? [];
        if (actions.length > DatabaseFeatureValidation.maxActions) {
          throw new Error(
            `A button cannot have more than ${DatabaseFeatureValidation.maxActions} actions`
          );
        }
        return { actions, ...(label ? { label } : {}) };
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

  /**
   * Validates the shape of a file value: a list of files without duplicates.
   * The name, type and size are only checked for their type here, the server
   * replaces them with the stored attachment's before saving.
   *
   * @param raw the value sent by a client.
   * @returns the files of the value.
   * @throws Error with a message for the client if the value is not valid.
   */
  static assertFiles(raw: unknown): DatabaseFileValue[] {
    if (!Array.isArray(raw)) {
      throw new Error("Value must be an array of files");
    }
    if (raw.length > DatabaseValidation.maxFiles) {
      throw new Error(
        `Value cannot contain more than ${DatabaseValidation.maxFiles} files`
      );
    }
    const files: DatabaseFileValue[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        throw new Error("Value must be an array of files");
      }
      const { id, name, contentType, size } = item as Record<string, unknown>;
      if (
        !this.isUUID(id) ||
        typeof name !== "string" ||
        typeof contentType !== "string" ||
        typeof size !== "number" ||
        !Number.isFinite(size) ||
        size < 0
      ) {
        throw new Error(
          "Each file must have an attachment id, a name, a content type and a size"
        );
      }
      if (seen.has(id)) {
        throw new Error("A file can only be added once");
      }
      seen.add(id);
      files.push({ id, name, contentType, size });
    }
    return files;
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
