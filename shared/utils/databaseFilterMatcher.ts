import {
  DatabaseFilterOperator as Operator,
  DatabasePropertyType,
  DatabaseRowField,
  type DatabaseFilter,
  type DatabaseFilterItem,
} from "../types";
import { DatabasePropertyHelper } from "./DatabasePropertyHelper";

/** The property a condition refers to, as far as matching needs it. */
export interface DatabaseFilterProperty {
  /** The id of the property. */
  id: string;
  /** The type of the property. */
  type: DatabasePropertyType;
}

/** A row as far as matching it against conditions needs it. */
export interface DatabaseFilterRow {
  /** The title of the row document. */
  title: string;
  /** When the row document was created, as an ISO 8601 string or a date. */
  createdAt: string | Date;
  /** When the row document was last updated, as an ISO 8601 string or a date. */
  updatedAt: string | Date;
  /** The user who created the row document, if known. */
  createdById?: string | null;
  /** The user who last changed the row document, if known. */
  updatedById?: string | null;
  /**
   * Returns the stored value of a property of the row, in the shape the API
   * sends values in.
   *
   * @param propertyId the property.
   * @returns the value, or undefined when the row has none.
   */
  value: (propertyId: string) => unknown;
}

/** A period of time that both ends are part of, in milliseconds. */
interface Period {
  start: number;
  end: number;
}

/** Thrown for a condition the server would reject. */
class InvalidCondition extends Error {}

const invalid = () => new InvalidCondition();

/**
 * Parses a day or timestamp of a condition into the period it covers, as the
 * server does: a day covers up to its last millisecond, a timestamp a single
 * moment.
 *
 * @param value the day as YYYY-MM-DD or an ISO 8601 timestamp.
 * @returns the period.
 * @throws InvalidCondition if the value is neither.
 */
function parsePeriod(value: unknown): Period {
  const day = DatabasePropertyHelper.parseDay(value);
  if (day) {
    const start = day.getTime();
    return { start, end: start + 24 * 60 * 60 * 1000 - 1 };
  }
  const moment = DatabasePropertyHelper.parseTimestamp(value);
  if (moment) {
    return { start: moment.getTime(), end: moment.getTime() };
  }
  throw invalid();
}

/**
 * Parses a range of a condition into one period, as the server does.
 *
 * @param value the range with a start and an end.
 * @returns the period.
 * @throws InvalidCondition if the range is not valid.
 */
function parseRange(value: unknown): Period {
  if (typeof value !== "object" || value === null) {
    throw invalid();
  }
  const start = "start" in value ? value.start : undefined;
  const end = "end" in value ? value.end : undefined;
  const period = { start: parsePeriod(start).start, end: parsePeriod(end).end };
  if (period.end < period.start) {
    throw invalid();
  }
  return period;
}

/**
 * Reads the period a stored date value covers, as the server stores it: the
 * start and end are the moments the days or timestamps begin at.
 *
 * @param value the stored value.
 * @returns the period, or undefined when the value is not a date.
 */
function storedPeriod(value: unknown): Period | undefined {
  if (typeof value !== "object" || value === null || !("start" in value)) {
    return undefined;
  }
  const time = "time" in value && value.time === true;
  const parse = (part: unknown) =>
    time
      ? DatabasePropertyHelper.parseTimestamp(part)
      : DatabasePropertyHelper.parseDay(part);
  const start = parse(value.start);
  if (!start) {
    return undefined;
  }
  const endValue = "end" in value ? value.end : undefined;
  const end = endValue ? parse(endValue) : start;
  return end ? { start: start.getTime(), end: end.getTime() } : undefined;
}

const overlaps = (stored: Period, period: Period) =>
  stored.start <= period.end && stored.end >= period.start;

const toTime = (value: string | Date) =>
  value instanceof Date ? value.getTime() : new Date(value).getTime();

const containsText = (text: string, query: string) =>
  text.toLowerCase().includes(query.toLowerCase());

function assertString(value: unknown): string {
  if (typeof value !== "string") {
    throw invalid();
  }
  return value;
}

function assertNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw invalid();
  }
  return value;
}

function assertBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw invalid();
  }
  return value;
}

function assertId(value: unknown): string {
  if (!DatabasePropertyHelper.isUUID(value)) {
    throw invalid();
  }
  return value.toLowerCase();
}

/** Compares a user id of the row with an id, where a missing id never matches. */
const sameUser = (id: string | null | undefined, other: string) =>
  !!id && id.toLowerCase() === other;

/** The ids a stored value of a choice, person or relation property holds. */
function storedIds(value: unknown): string[] {
  if (typeof value === "string") {
    return [value.toLowerCase()];
  }
  return Array.isArray(value)
    ? value
        .filter((id): id is string => typeof id === "string")
        .map((id) => id.toLowerCase())
    : [];
}

function matchesField(filter: DatabaseFilter, row: DatabaseFilterRow): boolean {
  const { operator, value } = filter;

  switch (filter.field) {
    case DatabaseRowField.Title:
      switch (operator) {
        case Operator.IsEmpty:
          return row.title === "";
        case Operator.IsNotEmpty:
          return row.title !== "";
        case Operator.Is:
          return row.title === assertString(value);
        case Operator.IsNot:
          return row.title !== assertString(value);
        case Operator.Contains:
          return containsText(row.title, assertString(value));
        default:
          throw invalid();
      }

    case DatabaseRowField.CreatedAt:
    case DatabaseRowField.UpdatedAt: {
      const time = toTime(
        filter.field === DatabaseRowField.CreatedAt
          ? row.createdAt
          : row.updatedAt
      );
      switch (operator) {
        case Operator.Before:
          return time < parsePeriod(value).start;
        case Operator.After:
          return time > parsePeriod(value).end;
        case Operator.Is:
        case Operator.Within: {
          const period =
            operator === Operator.Is ? parsePeriod(value) : parseRange(value);
          return time >= period.start && time <= period.end;
        }
        default:
          throw invalid();
      }
    }

    case DatabaseRowField.CreatedBy: {
      const id = assertId(value);
      switch (operator) {
        case Operator.Is:
          return sameUser(row.createdById, id);
        case Operator.IsNot:
          // A missing id compares as unknown, which matches neither.
          return !!row.createdById && !sameUser(row.createdById, id);
        default:
          throw invalid();
      }
    }

    default:
      throw invalid();
  }
}

function matchesProperty(
  property: DatabaseFilterProperty,
  filter: DatabaseFilter,
  row: DatabaseFilterRow
): boolean {
  const { operator, value } = filter;

  // Properties computed from the document itself have no stored values.
  switch (property.type) {
    case DatabasePropertyType.CreatedTime:
    case DatabasePropertyType.UpdatedTime:
      if (operator === Operator.IsEmpty || operator === Operator.IsNotEmpty) {
        throw invalid();
      }
      return matchesField(
        {
          field:
            property.type === DatabasePropertyType.CreatedTime
              ? DatabaseRowField.CreatedAt
              : DatabaseRowField.UpdatedAt,
          operator,
          value,
        },
        row
      );
    case DatabasePropertyType.CreatedBy:
    case DatabasePropertyType.UpdatedBy: {
      if (operator !== Operator.Is && operator !== Operator.IsNot) {
        throw invalid();
      }
      const id = assertId(value);
      const userId =
        property.type === DatabasePropertyType.CreatedBy
          ? row.createdById
          : row.updatedById;
      return operator === Operator.Is
        ? sameUser(userId, id)
        : !!userId && !sameUser(userId, id);
    }
    // A rollup or formula is calculated when it is read, and a button holds
    // no value, so the server has nothing to filter it by.
    case DatabasePropertyType.Rollup:
    case DatabasePropertyType.Formula:
    case DatabasePropertyType.Button:
      throw invalid();
    default:
  }

  const stored = row.value(property.id);
  const isEmpty = DatabasePropertyHelper.isEmpty(stored);

  if (operator === Operator.IsEmpty) {
    return isEmpty;
  }
  if (operator === Operator.IsNotEmpty) {
    return !isEmpty;
  }

  switch (property.type) {
    case DatabasePropertyType.Text:
    case DatabasePropertyType.Url:
    case DatabasePropertyType.Email:
    case DatabasePropertyType.Phone: {
      const text = assertString(value);
      const current = typeof stored === "string" ? stored : undefined;
      switch (operator) {
        case Operator.Is:
          return current === text;
        case Operator.IsNot:
          return current !== text;
        case Operator.Contains:
          return current !== undefined && containsText(current, text);
        default:
          throw invalid();
      }
    }

    case DatabasePropertyType.Number:
    case DatabasePropertyType.UniqueId: {
      const number = assertNumber(value);
      const current = typeof stored === "number" ? stored : undefined;
      switch (operator) {
        case Operator.Is:
          return current === number;
        case Operator.IsNot:
          return current !== number;
        case Operator.GreaterThan:
          return current !== undefined && current > number;
        case Operator.LessThan:
          return current !== undefined && current < number;
        default:
          throw invalid();
      }
    }

    case DatabasePropertyType.Checkbox: {
      // A row without a value is treated as unchecked.
      const checked = assertBoolean(value);
      const isChecked = stored === true;
      switch (operator) {
        case Operator.Is:
          return checked ? isChecked : !isChecked;
        case Operator.IsNot:
          return checked ? !isChecked : isChecked;
        default:
          throw invalid();
      }
    }

    case DatabasePropertyType.Select:
    case DatabasePropertyType.Status:
    case DatabasePropertyType.MultiSelect:
    case DatabasePropertyType.Person:
    case DatabasePropertyType.Relation: {
      const id = assertId(value);
      const contains = storedIds(stored).includes(id);
      switch (operator) {
        case Operator.Is:
        case Operator.Contains:
          return contains;
        case Operator.IsNot:
          return !contains;
        default:
          throw invalid();
      }
    }

    case DatabasePropertyType.Date: {
      const current = storedPeriod(stored);
      switch (operator) {
        case Operator.Is: {
          const period = parsePeriod(value);
          return !!current && overlaps(current, period);
        }
        case Operator.IsNot: {
          const period = parsePeriod(value);
          return !current || !overlaps(current, period);
        }
        case Operator.Before: {
          const period = parsePeriod(value);
          return !!current && current.start < period.start;
        }
        case Operator.After: {
          const period = parsePeriod(value);
          return !!current && current.end > period.end;
        }
        case Operator.Within: {
          const period = parseRange(value);
          return !!current && overlaps(current, period);
        }
        default:
          throw invalid();
      }
    }

    default:
      throw invalid();
  }
}

/**
 * Tells whether a row matches one condition, or undefined when the condition
 * refers to a property that does not exist.
 */
function matchesCondition(
  filter: DatabaseFilter,
  row: DatabaseFilterRow,
  properties: ReadonlyMap<string, DatabaseFilterProperty>
): boolean | undefined {
  if (!filter.propertyId) {
    return matchesField(filter, row);
  }
  const property = properties.get(filter.propertyId);
  return property ? matchesProperty(property, filter, row) : undefined;
}

/**
 * Combines the results of a list of filters, skipping conditions on missing
 * properties and groups that are left without conditions.
 *
 * @returns the result, or undefined when nothing in the list applies.
 */
function matchesItems(
  items: DatabaseFilterItem[],
  operator: "and" | "or",
  row: DatabaseFilterRow,
  properties: ReadonlyMap<string, DatabaseFilterProperty>
): boolean | undefined {
  const results = items.flatMap((item) => {
    const result = DatabasePropertyHelper.isFilterGroup(item)
      ? matchesItems(item.filters, item.operator, row, properties)
      : matchesCondition(item, row, properties);
    return result === undefined ? [] : [result];
  });
  if (!results.length) {
    return undefined;
  }
  // Every condition is evaluated, so that an invalid one is found wherever
  // it is in the list.
  return operator === "or"
    ? results.some((result) => result)
    : results.every((result) => result);
}

/**
 * Tells whether a row matches a list of filters, with the meaning the server
 * gives them when it queries rows of a saved view: conditions that refer to a
 * property that no longer exists are skipped, groups left without conditions
 * are skipped, and a list without conditions matches every row.
 *
 * A condition the server would reject, such as an operator that does not
 * apply to the type of its property or a value of the wrong kind, makes the
 * whole list match no row, as the server would return none.
 *
 * @param filters the conditions and groups of conditions.
 * @param row the row to match.
 * @param properties the properties of the database, by id.
 * @param operator how the top level filters are combined, and by default.
 * @returns true if the row matches.
 */
export function matchesDatabaseFilters(
  filters: DatabaseFilterItem[],
  row: DatabaseFilterRow,
  properties: ReadonlyMap<string, DatabaseFilterProperty>,
  operator: "and" | "or" = "and"
): boolean {
  try {
    return matchesItems(filters, operator, row, properties) ?? true;
  } catch (err) {
    if (err instanceof InvalidCondition) {
      return false;
    }
    throw err;
  }
}

/**
 * Tells whether a row matches a single condition, such as that of a color
 * rule, with the meaning the server gives it. A condition that refers to a
 * property that does not exist, or that the server would reject, matches no
 * row.
 *
 * @param filter the condition.
 * @param row the row to match.
 * @param properties the properties of the database, by id.
 * @returns true if the row matches.
 */
export function matchesDatabaseFilter(
  filter: DatabaseFilter,
  row: DatabaseFilterRow,
  properties: ReadonlyMap<string, DatabaseFilterProperty>
): boolean {
  try {
    return matchesCondition(filter, row, properties) ?? false;
  } catch (err) {
    if (err instanceof InvalidCondition) {
      return false;
    }
    throw err;
  }
}
