import { addDays } from "date-fns";
import type { Order } from "sequelize";
import { Sequelize } from "sequelize";
import type { Literal } from "sequelize/types/utils";
import {
  DatabaseFilterOperator as Operator,
  DatabasePropertyType,
  DatabaseRowField,
  type DatabaseFilter,
  type DatabaseFilterGroup,
  type DatabaseFilterItem,
  type DatabaseSort,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { ValidationError } from "@server/errors";
import type { DatabaseProperty } from "@server/models";
import { sequelize } from "@server/storage/database";
import { QueryHelper } from "@server/storage/QueryHelper";

type Properties = Map<string, DatabaseProperty>;

/** A period of time that both ends are part of. */
type Period = { start: Date; end: Date };

const escape = (value: string | number) => sequelize.escape(value);

const timestamp = (date: Date) => `${escape(date.toISOString())}::timestamptz`;

/**
 * Builds a correlated subquery over the values of one property for the
 * document of the outer query.
 *
 * @param propertyId the property to read values of.
 * @param select the expression to select.
 * @param condition an additional condition on the value, if any.
 * @returns the SQL of the subquery, without parentheses.
 */
function valueSubquery(propertyId: string, select: string, condition?: string) {
  return `SELECT ${select} FROM "document_property_values" AS "v" WHERE "v"."documentId" = "document"."id" AND "v"."propertyId" = ${escape(
    propertyId
  )}${condition ? ` AND ${condition}` : ""}`;
}

const exists = (propertyId: string, condition?: string) =>
  `EXISTS (${valueSubquery(propertyId, "1", condition)})`;

const notExists = (propertyId: string, condition?: string) =>
  `NOT ${exists(propertyId, condition)}`;

/**
 * Parses a day or timestamp sent in a filter into the period it covers. A day
 * covers up to its last millisecond, a timestamp covers a single moment.
 *
 * @param value the day as YYYY-MM-DD or an ISO 8601 timestamp.
 * @returns the period covered.
 * @throws ValidationError if the value is neither.
 */
function parsePeriod(value: unknown): Period {
  const day = DatabasePropertyHelper.parseDay(value);
  if (day) {
    return { start: day, end: new Date(addDays(day, 1).getTime() - 1) };
  }
  const moment = DatabasePropertyHelper.parseTimestamp(value);
  if (moment) {
    return { start: moment, end: moment };
  }
  throw ValidationError(
    "Filter value must be a date formatted as YYYY-MM-DD or an ISO 8601 timestamp"
  );
}

/**
 * Parses a range sent as two days or timestamps into one period.
 *
 * @param value the range with a start and an end.
 * @returns the period covered.
 * @throws ValidationError if the range is not valid.
 */
export function parseRange(value: unknown): Period {
  if (typeof value !== "object" || value === null) {
    throw ValidationError("Range must be an object with a start and an end");
  }
  const { start, end } = value as { start?: unknown; end?: unknown };
  const period = { start: parsePeriod(start).start, end: parsePeriod(end).end };
  if (period.end.getTime() < period.start.getTime()) {
    throw ValidationError("Range end must not be before start");
  }
  return period;
}

const overlaps = (period: Period) =>
  `"v"."valueDateStart" <= ${timestamp(period.end)} AND "v"."valueDateEnd" >= ${timestamp(
    period.start
  )}`;

const unsupported = (operator: Operator, type: string) =>
  ValidationError(`The ${operator} filter cannot be used with ${type}`);

function assertValue<T extends "string" | "number" | "boolean">(
  value: unknown,
  type: T
): T extends "string" ? string : T extends "number" ? number : boolean {
  if (typeof value !== type || (type === "number" && !Number.isFinite(value))) {
    throw ValidationError(`Filter value must be a ${type}`);
  }
  return value as never;
}

function propertyCondition(
  property: DatabaseProperty,
  filter: DatabaseFilter
): string {
  const { operator, value } = filter;
  const id = property.id;

  // Properties computed from the document itself have no stored values.
  switch (property.type) {
    case DatabasePropertyType.CreatedTime:
    case DatabasePropertyType.UpdatedTime:
      if (operator === Operator.IsEmpty || operator === Operator.IsNotEmpty) {
        throw unsupported(operator, property.type);
      }
      return fieldCondition({
        field:
          property.type === DatabasePropertyType.CreatedTime
            ? DatabaseRowField.CreatedAt
            : DatabaseRowField.UpdatedAt,
        operator,
        value,
      });
    case DatabasePropertyType.CreatedBy:
    case DatabasePropertyType.UpdatedBy: {
      if (operator !== Operator.Is && operator !== Operator.IsNot) {
        throw unsupported(operator, property.type);
      }
      if (!DatabasePropertyHelper.isUUID(value)) {
        throw ValidationError("Filter value must be an id");
      }
      const column =
        property.type === DatabasePropertyType.CreatedBy
          ? "createdById"
          : "lastModifiedById";
      return `"document"."${column}" ${
        operator === Operator.Is ? "=" : "!="
      } ${escape(value)}`;
    }
    // A rollup or formula is calculated when it is read, and a button holds
    // no value, so they have nothing to filter by.
    case DatabasePropertyType.Rollup:
    case DatabasePropertyType.Formula:
    case DatabasePropertyType.Button:
      throw unsupported(operator, property.type);
    default:
  }

  if (operator === Operator.IsEmpty) {
    return notExists(id);
  }
  if (operator === Operator.IsNotEmpty) {
    return exists(id);
  }

  switch (property.type) {
    case DatabasePropertyType.Text:
    case DatabasePropertyType.Url:
    case DatabasePropertyType.Email:
    case DatabasePropertyType.Phone: {
      const text = assertValue(value, "string");
      switch (operator) {
        case Operator.Is:
          return exists(id, `"v"."valueText" = ${escape(text)}`);
        case Operator.IsNot:
          return notExists(id, `"v"."valueText" = ${escape(text)}`);
        case Operator.Contains:
          return exists(
            id,
            `"v"."valueText" ILIKE ${escape(QueryHelper.likeContains(text))}`
          );
        default:
          throw unsupported(operator, property.type);
      }
    }

    case DatabasePropertyType.Number:
    case DatabasePropertyType.UniqueId: {
      const number = escape(assertValue(value, "number"));
      switch (operator) {
        case Operator.Is:
          return exists(id, `"v"."valueNumber" = ${number}`);
        case Operator.IsNot:
          return notExists(id, `"v"."valueNumber" = ${number}`);
        case Operator.GreaterThan:
          return exists(id, `"v"."valueNumber" > ${number}`);
        case Operator.LessThan:
          return exists(id, `"v"."valueNumber" < ${number}`);
        default:
          throw unsupported(operator, property.type);
      }
    }

    case DatabasePropertyType.Checkbox: {
      // A document without a value is treated as unchecked.
      const checked = assertValue(value, "boolean");
      const isChecked = exists(id, `"v"."valueBoolean" = true`);
      const isUnchecked = notExists(id, `"v"."valueBoolean" = true`);
      switch (operator) {
        case Operator.Is:
          return checked ? isChecked : isUnchecked;
        case Operator.IsNot:
          return checked ? isUnchecked : isChecked;
        default:
          throw unsupported(operator, property.type);
      }
    }

    case DatabasePropertyType.Select:
    case DatabasePropertyType.Status:
    case DatabasePropertyType.MultiSelect:
    case DatabasePropertyType.Person:
    case DatabasePropertyType.Relation: {
      if (!DatabasePropertyHelper.isUUID(value)) {
        throw ValidationError("Filter value must be an id");
      }
      const contains = `"v"."valueIds" @> ARRAY[${escape(value)}]::uuid[]`;
      switch (operator) {
        case Operator.Is:
        case Operator.Contains:
          return exists(id, contains);
        case Operator.IsNot:
          return notExists(id, contains);
        default:
          throw unsupported(operator, property.type);
      }
    }

    case DatabasePropertyType.Date: {
      switch (operator) {
        case Operator.Is:
          return exists(id, overlaps(parsePeriod(value)));
        case Operator.IsNot:
          return notExists(id, overlaps(parsePeriod(value)));
        case Operator.Before:
          return exists(
            id,
            `"v"."valueDateStart" < ${timestamp(parsePeriod(value).start)}`
          );
        case Operator.After:
          return exists(
            id,
            `"v"."valueDateEnd" > ${timestamp(parsePeriod(value).end)}`
          );
        case Operator.Within:
          return exists(id, overlaps(parseRange(value)));
        default:
          throw unsupported(operator, property.type);
      }
    }

    default:
      throw unsupported(operator, property.type);
  }
}

function fieldCondition({ field, operator, value }: DatabaseFilter): string {
  switch (field) {
    case DatabaseRowField.Title: {
      const column = `"document"."title"`;
      switch (operator) {
        case Operator.IsEmpty:
          return `${column} = ''`;
        case Operator.IsNotEmpty:
          return `${column} != ''`;
        case Operator.Is:
          return `${column} = ${escape(assertValue(value, "string"))}`;
        case Operator.IsNot:
          return `${column} != ${escape(assertValue(value, "string"))}`;
        case Operator.Contains:
          return `${column} ILIKE ${escape(
            QueryHelper.likeContains(assertValue(value, "string"))
          )}`;
        default:
          throw unsupported(operator, "title");
      }
    }

    case DatabaseRowField.CreatedAt:
    case DatabaseRowField.UpdatedAt: {
      const column = `"document"."${field}"`;
      switch (operator) {
        case Operator.Before:
          return `${column} < ${timestamp(parsePeriod(value).start)}`;
        case Operator.After:
          return `${column} > ${timestamp(parsePeriod(value).end)}`;
        case Operator.Is:
        case Operator.Within: {
          const period =
            operator === Operator.Is ? parsePeriod(value) : parseRange(value);
          return `${column} BETWEEN ${timestamp(period.start)} AND ${timestamp(
            period.end
          )}`;
        }
        default:
          throw unsupported(operator, field);
      }
    }

    case DatabaseRowField.CreatedBy: {
      if (!DatabasePropertyHelper.isUUID(value)) {
        throw ValidationError("Filter value must be an id");
      }
      switch (operator) {
        case Operator.Is:
          return `"document"."createdById" = ${escape(value)}`;
        case Operator.IsNot:
          return `"document"."createdById" != ${escape(value)}`;
        default:
          throw unsupported(operator, "createdById");
      }
    }

    default:
      throw ValidationError("Filter must name a property or a field");
  }
}

function findProperty(properties: Properties, propertyId: string) {
  const property = properties.get(propertyId);
  if (!property) {
    throw ValidationError(`Property ${propertyId} does not exist`);
  }
  return property;
}

function filterCondition(
  filter: DatabaseFilter,
  properties: Properties
): string {
  return filter.propertyId
    ? propertyCondition(findProperty(properties, filter.propertyId), filter)
    : fieldCondition(filter);
}

/**
 * Removes the conditions that refer to a property that no longer exists, such
 * as those saved on a view before the property was deleted. Groups that are
 * left without conditions are removed too.
 *
 * @param items the filters to clean up.
 * @param properties the properties of the database, by id.
 * @returns the filters that can still be applied.
 */
export function skipMissingProperties(
  items: DatabaseFilterItem[],
  properties: Properties
): DatabaseFilterItem[] {
  return items.flatMap<DatabaseFilterItem>((item) => {
    if (!DatabasePropertyHelper.isFilterGroup(item)) {
      return !item.propertyId || properties.has(item.propertyId) ? [item] : [];
    }
    const filters = skipMissingProperties(item.filters, properties);
    return filters.length ? [{ ...item, filters }] : [];
  });
}

/**
 * Builds the parenthesized condition of a group, whose filters can be groups
 * themselves.
 *
 * @param group the group of filters.
 * @param properties the properties of the database, by id.
 * @returns the SQL condition, or undefined if the group has no conditions.
 * @throws ValidationError if a filter is not valid for its property.
 */
function groupCondition(
  group: DatabaseFilterGroup,
  properties: Properties
): string | undefined {
  const parts = group.filters.flatMap((item) => {
    if (!DatabasePropertyHelper.isFilterGroup(item)) {
      return [filterCondition(item, properties)];
    }
    const condition = groupCondition(item, properties);
    return condition ? [condition] : [];
  });
  return parts.length
    ? `(${parts.join(group.operator === "or" ? " OR " : " AND ")})`
    : undefined;
}

/**
 * Builds the conditions that documents must match for a list of filters. The
 * conditions refer to the documents table as "document" and are meant to be
 * combined with AND.
 *
 * A group becomes a single parenthesized condition that joins its filters
 * with the operator of the group, nested groups are handled the same way, and
 * empty groups are skipped. When the top
 * level operator is "or", all conditions are joined into one condition.
 *
 * @param filters the filters and groups of filters to apply.
 * @param properties the properties of the database, by id.
 * @param operator how the top level filters are combined.
 * @returns the SQL conditions, none if there are no filters.
 * @throws ValidationError if a filter is not valid for its property.
 */
export function buildFilterConditions(
  filters: DatabaseFilterItem[],
  properties: Properties,
  operator: "and" | "or" = "and"
): Literal[] {
  const conditions = filters.flatMap((item) => {
    if (!DatabasePropertyHelper.isFilterGroup(item)) {
      return [filterCondition(item, properties)];
    }
    const condition = groupCondition(item, properties);
    return condition ? [condition] : [];
  });

  if (!conditions.length) {
    return [];
  }
  if (operator === "or" && conditions.length > 1) {
    return [Sequelize.literal(`(${conditions.join(" OR ")})`)];
  }
  return conditions.map((condition) => Sequelize.literal(condition));
}

/** The types of properties whose stored text is searched. */
const searchedTextTypes: DatabasePropertyType[] = [
  DatabasePropertyType.Text,
  DatabasePropertyType.Url,
  DatabasePropertyType.Email,
  DatabasePropertyType.Phone,
];

/** The types of properties whose choice names are searched. */
const searchedChoiceTypes: DatabasePropertyType[] = [
  DatabasePropertyType.Select,
  DatabasePropertyType.Status,
  DatabasePropertyType.MultiSelect,
];

/**
 * Builds the condition that selects documents matching a search of a
 * database: the title, the value of a text, url, email or phone property, or
 * the name of a chosen select, status or multi-select choice contains the
 * query, ignoring case. Wildcards in the query match only themselves.
 *
 * @param query the text to search for.
 * @param properties the properties of the database.
 * @returns the SQL condition, or undefined when the query is blank.
 */
export function buildSearchCondition(
  query: string | undefined,
  properties: DatabaseProperty[]
): Literal | undefined {
  const text = query?.trim();
  if (!text) {
    return undefined;
  }

  const matches = `ILIKE ${escape(QueryHelper.likeContains(text))} ESCAPE '\\'`;
  const lowerText = text.toLowerCase();
  const parts = [`"document"."title" ${matches}`];

  const textPropertyIds = properties
    .filter((property) => searchedTextTypes.includes(property.type))
    .map((property) => escape(property.id));
  if (textPropertyIds.length) {
    parts.push(
      `EXISTS (SELECT 1 FROM "document_property_values" AS "v" WHERE "v"."documentId" = "document"."id" AND "v"."propertyId" IN (${textPropertyIds.join(
        ", "
      )}) AND "v"."valueText" ${matches})`
    );
  }

  // Values hold the ids of choices, so the choices whose name matches are
  // found first and the values are searched for their ids.
  for (const property of properties) {
    if (!searchedChoiceTypes.includes(property.type)) {
      continue;
    }
    const choiceIds = (property.options?.choices ?? [])
      .filter(
        (choice) =>
          DatabasePropertyHelper.isUUID(choice.id) &&
          choice.name.toLowerCase().includes(lowerText)
      )
      .map((choice) => escape(choice.id));
    if (choiceIds.length) {
      parts.push(
        exists(
          property.id,
          `"v"."valueIds" && ARRAY[${choiceIds.join(", ")}]::uuid[]`
        )
      );
    }
  }

  return Sequelize.literal(`(${parts.join(" OR ")})`);
}

/**
 * Builds the condition that selects documents by the period their value of a
 * date property covers.
 *
 * @param property the date property.
 * @param options.range the period values must overlap, if any.
 * @param options.withoutDate true to select documents that have no value.
 * @returns the SQL condition.
 * @throws ValidationError if the property is not a date.
 */
export function buildDateCondition(
  property: DatabaseProperty,
  options: { range?: Period; withoutDate?: boolean }
): Literal {
  if (property.type !== DatabasePropertyType.Date) {
    throw ValidationError("datePropertyId must refer to a date property");
  }
  return Sequelize.literal(
    options.withoutDate
      ? notExists(property.id)
      : exists(property.id, options.range ? overlaps(options.range) : undefined)
  );
}

function sortExpression(property: DatabaseProperty): string {
  switch (property.type) {
    case DatabasePropertyType.Text:
    case DatabasePropertyType.Url:
    case DatabasePropertyType.Email:
    case DatabasePropertyType.Phone:
      return `"v"."valueText"`;
    case DatabasePropertyType.Number:
    case DatabasePropertyType.UniqueId:
      return `"v"."valueNumber"`;
    case DatabasePropertyType.Checkbox:
      return `"v"."valueBoolean"`;
    case DatabasePropertyType.Date:
      return `"v"."valueDateStart"`;
    case DatabasePropertyType.Select:
    case DatabasePropertyType.Status: {
      // Sorted by the order of the choices rather than by their names.
      const ids = (property.options?.choices ?? [])
        .map((choice) => choice.id)
        .filter((id) => DatabasePropertyHelper.isUUID(id));
      return ids.length
        ? `array_position(ARRAY[${ids
            .map((id) => escape(id))
            .join(", ")}]::uuid[], "v"."valueIds"[1])`
        : "NULL::int";
    }
    default:
      throw ValidationError(`Rows cannot be sorted by ${property.type}`);
  }
}

/**
 * Builds the order of rows for a list of sorts. Documents without a value are
 * placed last in either direction, and the document id is appended so that
 * the order is stable between pages.
 *
 * @param sorts the sorts to apply, in order of precedence.
 * @param properties the properties of the database, by id.
 * @returns the order to pass to Sequelize.
 * @throws ValidationError if a sort is not valid for its property.
 */
export function buildOrder(
  sorts: DatabaseSort[],
  properties: Properties
): Order {
  const order: (Literal | [string, string])[] = [];

  for (const sort of sorts) {
    const direction = sort.direction === "desc" ? "DESC" : "ASC";

    if (sort.propertyId) {
      const property = findProperty(properties, sort.propertyId);
      if (
        property.type === DatabasePropertyType.CreatedTime ||
        property.type === DatabasePropertyType.UpdatedTime
      ) {
        order.push([
          property.type === DatabasePropertyType.CreatedTime
            ? "createdAt"
            : "updatedAt",
          direction,
        ]);
        continue;
      }
      order.push(
        Sequelize.literal(
          `(${valueSubquery(
            property.id,
            sortExpression(property)
          )}) ${direction} NULLS LAST`
        )
      );
    } else if (
      sort.field &&
      Object.values(DatabaseRowField).includes(sort.field)
    ) {
      order.push([sort.field, direction]);
    } else {
      throw ValidationError("Sort must name a property or a field");
    }
  }

  if (!order.length) {
    order.push(["updatedAt", "DESC"]);
  }
  order.push(["id", "ASC"]);

  return order as Order;
}
