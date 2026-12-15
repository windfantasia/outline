import type { Transaction } from "sequelize";
import { QueryTypes } from "sequelize";
import {
  DatabaseChartGroupTypes,
  DatabaseFeatureValidation,
  DatabaseNoValueGroupId,
  DatabaseOtherGroupId,
  DatabasePropertyType,
  type DatabaseChartConfig,
  type DatabaseChartGroup,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { User, type DatabaseProperty } from "@server/models";
import { sequelize } from "@server/storage/database";

/** The id of the only group of a chart that does not group rows. */
export const ChartAllGroupId = "all";

type DateUnit = NonNullable<DatabaseChartConfig["dateUnit"]>;
type Calculation = NonNullable<DatabaseChartConfig["calculation"]>;
type ChartSort = NonNullable<DatabaseChartConfig["sort"]>;

const dateUnits: readonly DateUnit[] = [
  "day",
  "week",
  "month",
  "quarter",
  "year",
];

/** The settings of a chart that were checked against the properties. */
export type ChartSettings = {
  /** The property rows are grouped by, none when all rows form one group. */
  groupProperty?: DatabaseProperty;
  /** The period dates are grouped by. */
  dateUnit: DateUnit;
  /** The calculation applied to each group. */
  calculation: Calculation;
  /** The number property that is calculated, none when counting. */
  valueProperty?: DatabaseProperty;
  /** The order of the groups. */
  sort: ChartSort;
  /** The time zone that times are grouped in, an IANA name. */
  timezone: string;
};

/** The aggregation of the rows of a chart. */
export type ChartAggregation = {
  /** The groups in the order of the chart, at most the maximum allowed. */
  groups: DatabaseChartGroup[];
  /** The number of rows that match the conditions, each counted once. */
  total: number;
  /** The ids of the groups that were combined into the other group. */
  otherGroupIds: string[];
};

/** A group with what is needed to merge it with others. */
type Bucket = {
  id: string;
  name: string;
  color: string | null;
  /** The number of rows. */
  count: number;
  /** The number of rows that have a number to calculate. */
  valueCount: number;
  sum: number | null;
  min: number | null;
  max: number | null;
  /** The position of the choice the group stands for, if it is a choice. */
  position?: number;
};

type AggregateRow = {
  key: string | null;
  count: string;
  valueCount: string | null;
  sum: number | null;
  min: number | null;
  max: number | null;
};

const escape = (value: string | number) => sequelize.escape(value);

const collator = new Intl.Collator("en");

/**
 * Checks that a time zone name is known.
 *
 * @param timezone the name to check.
 * @returns true if the name is an IANA time zone.
 */
function isTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the settings of a chart view against the properties of the
 * database. A setting that refers to a property that was deleted, or that
 * cannot be used, falls back to its default instead of failing.
 *
 * @param config the settings saved on the view, if any.
 * @param propertiesById the properties of the database, by id.
 * @param timezone the time zone of the user, if known.
 * @returns the settings to aggregate by.
 */
export function resolveChartSettings(
  config: DatabaseChartConfig | undefined,
  propertiesById: Map<string, DatabaseProperty>,
  timezone?: string | null
): ChartSettings {
  const groupProperty = config?.groupPropertyId
    ? propertiesById.get(config.groupPropertyId)
    : undefined;
  const valueProperty = config?.valuePropertyId
    ? propertiesById.get(config.valuePropertyId)
    : undefined;
  const usableValue =
    valueProperty?.type === DatabasePropertyType.Number
      ? valueProperty
      : undefined;

  return {
    groupProperty:
      groupProperty && DatabaseChartGroupTypes.includes(groupProperty.type)
        ? groupProperty
        : undefined,
    dateUnit:
      config?.dateUnit && dateUnits.includes(config.dateUnit)
        ? config.dateUnit
        : "month",
    calculation: usableValue ? (config?.calculation ?? "count") : "count",
    valueProperty: usableValue,
    sort: config?.sort ?? "group",
    timezone: timezone && isTimezone(timezone) ? timezone : "UTC",
  };
}

const valueJoin = (alias: string, propertyId: string) =>
  `LEFT JOIN "document_property_values" AS "${alias}" ON "${alias}"."documentId" = "document"."id" AND "${alias}"."propertyId" = ${escape(
    propertyId
  )}`;

/**
 * Builds the expression of the start of the period of a time as YYYY-MM-DD.
 *
 * @param column the SQL of the time.
 * @param settings the settings of the chart.
 * @param timezone the time zone to cut the period in.
 * @returns the SQL expression, which is null for a null time.
 */
function periodStart(
  column: string,
  settings: ChartSettings,
  timezone: string
): string {
  // The unit is one of a fixed list, it is not text of the request.
  return `to_char(date_trunc('${settings.dateUnit}', ${column} AT TIME ZONE ${escape(
    timezone
  )}), 'YYYY-MM-DD')`;
}

/**
 * Builds the joins and the expression that give the group of a row. A row
 * without a value has a null group, and a row with several values, such as a
 * multi-select, has a group for each of them.
 *
 * @param settings the settings of the chart.
 * @returns the SQL joins and key, none when rows are not grouped.
 */
function groupSql(
  settings: ChartSettings
): { joins: string; key: string } | undefined {
  const property = settings.groupProperty;
  if (!property) {
    return undefined;
  }
  const { id } = property;
  const values = valueJoin("v", id);

  switch (property.type) {
    case DatabasePropertyType.Select:
    case DatabasePropertyType.Status:
    case DatabasePropertyType.MultiSelect:
    case DatabasePropertyType.Person: {
      // Choices that were deleted from the property have no group.
      const allowed =
        property.type === DatabasePropertyType.Person
          ? undefined
          : (property.options?.choices ?? [])
              .map((choice) => choice.id)
              .filter((choiceId) => DatabasePropertyHelper.isUUID(choiceId));
      const condition = allowed
        ? ` WHERE ${
            allowed.length
              ? `"x"."id" = ANY(ARRAY[${allowed
                  .map((choiceId) => escape(choiceId))
                  .join(", ")}]::uuid[])`
              : "FALSE"
          }`
        : "";
      return {
        joins: `${values} LEFT JOIN LATERAL (SELECT DISTINCT "x"."id" FROM unnest(COALESCE("v"."valueIds", ARRAY[]::uuid[])) AS "x"("id")${condition}) AS "g" ON TRUE`,
        key: `"g"."id"::text`,
      };
    }
    case DatabasePropertyType.Checkbox:
      return {
        joins: values,
        key: `CASE WHEN "v"."valueBoolean" IS TRUE THEN 'true' ELSE 'false' END`,
      };
    case DatabasePropertyType.Date:
      // A date without a time is stored at midnight UTC, so moving it to
      // another time zone would move it to another day.
      return {
        joins: values,
        key: periodStart(
          `"v"."valueDateStart"`,
          settings,
          property.options?.includeTime ? settings.timezone : "UTC"
        ),
      };
    case DatabasePropertyType.CreatedTime:
    case DatabasePropertyType.UpdatedTime:
      return {
        joins: "",
        key: periodStart(
          property.type === DatabasePropertyType.CreatedTime
            ? `"document"."createdAt"`
            : `"document"."updatedAt"`,
          settings,
          settings.timezone
        ),
      };
    case DatabasePropertyType.CreatedBy:
      return { joins: "", key: `"document"."createdById"::text` };
    case DatabasePropertyType.UpdatedBy:
      return { joins: "", key: `"document"."lastModifiedById"::text` };
    case DatabasePropertyType.Text:
    case DatabasePropertyType.Url:
    case DatabasePropertyType.Email:
    case DatabasePropertyType.Phone:
      return { joins: values, key: `NULLIF("v"."valueText", '')` };
    default:
      return undefined;
  }
}

/**
 * Builds the condition that selects the rows of a group.
 *
 * @param settings the settings of the chart.
 * @param groupId the id of the group, as in the result of the aggregation.
 * @param otherGroupIds the ids of the groups combined into the other group.
 * @returns the SQL condition, undefined for all rows, or "FALSE" for none.
 */
function groupCondition(
  settings: ChartSettings,
  groupId: string,
  otherGroupIds: string[]
): string | undefined {
  const grouping = groupSql(settings);
  if (!grouping) {
    return groupId === ChartAllGroupId ? undefined : "FALSE";
  }
  const { key } = grouping;

  if (groupId === DatabaseNoValueGroupId) {
    return `${key} IS NULL`;
  }
  if (groupId === DatabaseOtherGroupId) {
    const ids = otherGroupIds.filter((id) => id !== DatabaseNoValueGroupId);
    const parts = ids.map((id) => escape(id));
    const hasNone = otherGroupIds.includes(DatabaseNoValueGroupId);
    const conditions = [
      ...(parts.length ? [`${key} IN (${parts.join(", ")})`] : []),
      ...(hasNone ? [`${key} IS NULL`] : []),
    ];
    return conditions.length ? `(${conditions.join(" OR ")})` : "FALSE";
  }
  return `${key} = ${escape(groupId)}`;
}

/**
 * Looks up how the groups are named and colored.
 *
 * @param settings the settings of the chart.
 * @param keys the ids of the groups.
 * @param teamId the team the users must belong to.
 * @returns the name and color of each group, by group id.
 */
async function describeGroups(
  settings: ChartSettings,
  keys: string[],
  teamId: string
): Promise<Map<string, { name: string; color: string | null }>> {
  const described = new Map<string, { name: string; color: string | null }>();
  const property = settings.groupProperty;
  if (!property) {
    return described;
  }

  switch (property.type) {
    case DatabasePropertyType.Select:
    case DatabasePropertyType.Status:
    case DatabasePropertyType.MultiSelect:
      for (const choice of property.options?.choices ?? []) {
        described.set(choice.id, {
          name: choice.name,
          color: choice.color ?? null,
        });
      }
      break;
    case DatabasePropertyType.Person:
    case DatabasePropertyType.CreatedBy:
    case DatabasePropertyType.UpdatedBy: {
      const ids = keys.filter((key) => DatabasePropertyHelper.isUUID(key));
      const users = ids.length
        ? await User.findAll({
            attributes: ["id", "name"],
            where: { id: ids, teamId },
            paranoid: false,
          })
        : [];
      for (const user of users) {
        described.set(user.id, { name: user.name, color: null });
      }
      break;
    }
    default:
      for (const key of keys) {
        described.set(key, { name: key, color: null });
      }
  }
  return described;
}

function valueOf(bucket: Bucket, calculation: Calculation): number | null {
  switch (calculation) {
    case "sum":
      return bucket.sum;
    case "average":
      return bucket.sum !== null && bucket.valueCount > 0
        ? bucket.sum / bucket.valueCount
        : null;
    case "min":
      return bucket.min;
    case "max":
      return bucket.max;
    default:
      return bucket.count;
  }
}

/**
 * Combines groups into one, so the result is the same as if the rows of all
 * of them were in one group: counts and sums add up, and an average is
 * calculated again from the sum and the number of values.
 *
 * @param buckets the groups to combine.
 * @param bucket the group to combine them into.
 * @returns the combined group.
 */
function combine(buckets: Bucket[], bucket: Bucket): Bucket {
  const present = <T>(value: T | null): value is T => value !== null;
  const sums = buckets.map((item) => item.sum).filter(present);
  const mins = buckets.map((item) => item.min).filter(present);
  const maxes = buckets.map((item) => item.max).filter(present);
  return {
    ...bucket,
    count: buckets.reduce((total, item) => total + item.count, 0),
    valueCount: buckets.reduce((total, item) => total + item.valueCount, 0),
    sum: sums.length ? sums.reduce((total, item) => total + item, 0) : null,
    min: mins.length ? Math.min(...mins) : null,
    max: maxes.length ? Math.max(...maxes) : null,
  };
}

/**
 * Orders groups as the settings of the chart ask for. A group without a
 * value is last when ordering by group.
 *
 * @param buckets the groups to order, which are not changed.
 * @param settings the settings of the chart.
 * @returns the groups in order.
 */
function sortBuckets(buckets: Bucket[], settings: ChartSettings): Bucket[] {
  const type = settings.groupProperty?.type;
  const byName =
    type === DatabasePropertyType.Text ||
    type === DatabasePropertyType.Url ||
    type === DatabasePropertyType.Email ||
    type === DatabasePropertyType.Phone ||
    type === DatabasePropertyType.Person ||
    type === DatabasePropertyType.CreatedBy ||
    type === DatabasePropertyType.UpdatedBy;

  const byGroup = (a: Bucket, b: Bucket) => {
    if (a.id === DatabaseNoValueGroupId || b.id === DatabaseNoValueGroupId) {
      return (
        Number(a.id === DatabaseNoValueGroupId) -
        Number(b.id === DatabaseNoValueGroupId)
      );
    }
    if (a.position !== undefined && b.position !== undefined) {
      return a.position - b.position;
    }
    if (byName) {
      return collator.compare(a.name, b.name) || collator.compare(a.id, b.id);
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  };

  if (settings.sort === "group") {
    return [...buckets].sort(byGroup);
  }

  const direction = settings.sort === "desc" ? -1 : 1;
  return [...buckets].sort((a, b) => {
    const left = valueOf(a, settings.calculation);
    const right = valueOf(b, settings.calculation);
    if (left === null || right === null) {
      return Number(left === null) - Number(right === null) || byGroup(a, b);
    }
    return (left - right) * direction || byGroup(a, b);
  });
}

/**
 * Aggregates the rows that match a condition into the groups of a chart.
 * The rows are grouped and calculated by the database, so the result does
 * not depend on how many rows there are.
 *
 * When there are more groups than DatabaseFeatureValidation.maxChartGroups,
 * the last ones in order are combined into a single group with the id
 * DatabaseOtherGroupId.
 *
 * @param options.settings the settings of the chart.
 * @param options.condition the SQL condition on documents, as "document".
 * @param options.teamId the team of the user, whose users are named.
 * @param options.transaction the transaction to read in, if any.
 * @returns the groups, the number of rows and the groups that were combined.
 */
export async function aggregateChart(options: {
  settings: ChartSettings;
  condition: string;
  teamId: string;
  transaction?: Transaction | null;
}): Promise<ChartAggregation> {
  const { settings, condition, teamId, transaction } = options;
  const grouping = groupSql(settings);
  const key = grouping?.key ?? `'${ChartAllGroupId}'`;
  const valueId = settings.valueProperty?.id;
  const numbers = valueId ? valueJoin("n", valueId) : "";

  const select = `SELECT ${key} AS "key", COUNT(*) AS "count", ${
    valueId
      ? `COUNT("n"."valueNumber") AS "valueCount", SUM("n"."valueNumber") AS "sum", MIN("n"."valueNumber") AS "min", MAX("n"."valueNumber") AS "max"`
      : `0 AS "valueCount", NULL::float8 AS "sum", NULL::float8 AS "min", NULL::float8 AS "max"`
  } FROM "documents" AS "document" ${grouping?.joins ?? ""} ${numbers} WHERE ${condition}${
    grouping ? " GROUP BY 1" : ""
  }`;
  const totalSelect = `SELECT COUNT(*) AS "count" FROM "documents" AS "document" WHERE ${condition}`;

  const [rows, totals] = await Promise.all([
    sequelize.query<AggregateRow>(select, {
      type: QueryTypes.SELECT,
      transaction,
    }),
    sequelize.query<{ count: string }>(totalSelect, {
      type: QueryTypes.SELECT,
      transaction,
    }),
  ]);
  const total = Number(totals[0]?.count ?? 0);

  const described = await describeGroups(
    settings,
    rows.flatMap((row) => (row.key === null ? [] : [row.key])),
    teamId
  );
  const choices =
    settings.groupProperty?.options?.choices?.map((choice) => choice.id) ?? [];

  const buckets: Bucket[] = rows.map((row) => {
    const id = row.key ?? DatabaseNoValueGroupId;
    const found = row.key === null ? undefined : described.get(row.key);
    const position = choices.indexOf(id);
    return {
      id,
      name: found?.name ?? "",
      color: found?.color ?? null,
      count: Number(row.count),
      valueCount: Number(row.valueCount ?? 0),
      sum: row.sum === null ? null : Number(row.sum),
      min: row.min === null ? null : Number(row.min),
      max: row.max === null ? null : Number(row.max),
      position:
        settings.groupProperty &&
        (settings.groupProperty.type === DatabasePropertyType.Select ||
          settings.groupProperty.type === DatabasePropertyType.Status ||
          settings.groupProperty.type === DatabasePropertyType.MultiSelect) &&
        position >= 0
          ? position
          : undefined,
    };
  });
  if (!grouping && !buckets.length) {
    buckets.push({
      id: ChartAllGroupId,
      name: "",
      color: null,
      count: 0,
      valueCount: 0,
      sum: null,
      min: null,
      max: null,
    });
  }

  let sorted = sortBuckets(buckets, settings);
  let otherGroupIds: string[] = [];
  const { maxChartGroups } = DatabaseFeatureValidation;
  if (sorted.length > maxChartGroups) {
    const rest = sorted.slice(maxChartGroups - 1);
    otherGroupIds = rest.map((bucket) => bucket.id);
    sorted = [
      ...sorted.slice(0, maxChartGroups - 1),
      combine(rest, {
        id: DatabaseOtherGroupId,
        name: "",
        color: null,
        count: 0,
        valueCount: 0,
        sum: null,
        min: null,
        max: null,
      }),
    ];
  }

  return {
    groups: sorted.map((bucket) => ({
      id: bucket.id,
      name: bucket.name,
      color: bucket.color,
      value: valueOf(bucket, settings.calculation),
      count: bucket.count,
    })),
    total,
    otherGroupIds,
  };
}

/**
 * Finds the rows of one group of a chart, the most recently updated first.
 *
 * @param options.settings the settings of the chart.
 * @param options.condition the SQL condition on documents, as "document".
 * @param options.groupId the id of the group, as in the aggregation.
 * @param options.otherGroupIds the groups that the aggregation combined into
 * the other group.
 * @param options.limit the maximum number of rows.
 * @param options.transaction the transaction to read in, if any.
 * @returns the ids of the rows.
 */
export async function findChartRowIds(options: {
  settings: ChartSettings;
  condition: string;
  groupId: string;
  otherGroupIds: string[];
  limit: number;
  transaction?: Transaction | null;
}): Promise<string[]> {
  const { settings, condition, groupId, otherGroupIds, limit, transaction } =
    options;
  const grouping = groupSql(settings);
  const inGroup = groupCondition(settings, groupId, otherGroupIds);

  const rows = await sequelize.query<{ id: string }>(
    `SELECT "document"."id" FROM "documents" AS "document" ${
      grouping?.joins ?? ""
    } WHERE ${condition}${
      inGroup ? ` AND ${inGroup}` : ""
    } GROUP BY "document"."id" ORDER BY MAX("document"."updatedAt") DESC, "document"."id" ASC LIMIT ${escape(
      limit
    )}`,
    { type: QueryTypes.SELECT, transaction }
  );
  return rows.map((row) => row.id);
}
