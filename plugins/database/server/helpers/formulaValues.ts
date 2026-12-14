import {
  DatabasePropertyType,
  type DatabaseFormulaValue,
  type DatabaseRelatedDocument,
} from "@shared/types";
import type { DatabaseCsvLookups } from "@shared/utils/DatabaseCsvHelper";
import {
  evaluateFormula,
  findFormulaProperty,
  formulaReferences,
  orderFormulas,
  parseFormula,
  toFormulaInput,
  type FormulaInput,
  type FormulaNode,
} from "@shared/utils/formula";
import { User, type DatabaseProperty } from "@server/models";
import type { Context } from "@server/types";

/** A row that formulas are calculated for. */
export type FormulaRow = {
  /** The id of the document of the row. */
  id: string;
  /** The collection of the row. */
  collectionId?: string | null;
  /** The title of the row. */
  title: string;
  /** When the row was created. */
  createdAt: Date;
  /** When the row was last updated. */
  updatedAt: Date;
  /** The user that created the row. */
  createdById: string;
  /** The user that last modified the row. */
  lastModifiedById: string | null;
};

/** The value of a formula property for a row, in the shape of a stored value. */
export type FormulaPropertyValue = {
  id: string;
  documentId: string;
  propertyId: string;
  collectionId?: string | null;
  value: DatabaseFormulaValue | null;
  updatedById: null;
  updatedAt: Date;
};

/** A value of a row, as far as formulas read it. */
export type FormulaSourceValue = {
  documentId: string;
  propertyId: string;
  value: unknown;
  /** The ids a person or relation value holds, as stored values have. */
  valueIds?: string[] | null;
};

/** The formulas of a collection, read once to be calculated for many rows. */
export type FormulaPlan = {
  /** The properties of the collection. */
  properties: DatabaseProperty[];
  /** The formula properties that can be calculated, in calculation order. */
  ordered: { property: DatabaseProperty; ast: FormulaNode | null }[];
  /** The result of the formulas that cannot be calculated, by property id. */
  failed: Map<string, DatabaseFormulaValue>;
  /** The properties the formulas read, by id. */
  referenced: Map<string, DatabaseProperty>;
};

/**
 * Reads the formulas of a collection. Each formula is parsed once, so that
 * calculating it for many rows does not parse it again.
 *
 * @param properties the properties of the collection.
 * @returns the plan to calculate the formulas by.
 */
export function planFormulas(properties: DatabaseProperty[]): FormulaPlan {
  const { order, cyclic } = orderFormulas(properties);
  const byId = new Map(properties.map((property) => [property.id, property]));
  const failed = new Map<string, DatabaseFormulaValue>();
  const referenced = new Map<string, DatabaseProperty>();
  const ordered: FormulaPlan["ordered"] = [];

  for (const id of cyclic) {
    failed.set(id, {
      kind: "error",
      message: "Formula refers to itself",
    });
  }
  for (const id of order) {
    const property = byId.get(id);
    if (!property) {
      continue;
    }
    const source = property.options?.formula;
    if (!source) {
      ordered.push({ property, ast: null });
      continue;
    }
    const parsed = parseFormula(source);
    if ("error" in parsed) {
      failed.set(id, { kind: "error", message: parsed.error.message });
      continue;
    }
    for (const key of formulaReferences(parsed.ast)) {
      const target = findFormulaProperty(key, properties);
      if (target) {
        referenced.set(target.id, target);
      }
    }
    ordered.push({ property, ast: parsed.ast });
  }
  return { properties, ordered, failed, referenced };
}

/**
 * Reads the value of a property that comes from the row itself.
 *
 * @param row the row.
 * @param type the type of the property.
 * @returns the value, undefined if the type is not computed from the row.
 */
function rowValue(row: FormulaRow, type: DatabasePropertyType): unknown {
  switch (type) {
    case DatabasePropertyType.CreatedTime:
      return row.createdAt.toISOString();
    case DatabasePropertyType.UpdatedTime:
      return row.updatedAt.toISOString();
    case DatabasePropertyType.CreatedBy:
      return row.createdById;
    case DatabasePropertyType.UpdatedBy:
      return row.lastModifiedById;
    default:
      return undefined;
  }
}

/**
 * Calculates the formula properties of rows. A formula is calculated from
 * the values of the same row, after the formulas it reads.
 *
 * @param plan the formulas, as read by planFormulas.
 * @param rows the rows to calculate the formulas of.
 * @param values the stored values of the rows and the values of their
 * rollups.
 * @param lookups the names of the users and documents that values refer to.
 * @param now the time now() and today() read, and the time zone to read dates
 * in.
 * @returns the value of every formula property for every row, null when the
 * formula gives no value.
 */
export function applyFormulaValues(
  plan: FormulaPlan,
  rows: FormulaRow[],
  values: FormulaSourceValue[],
  lookups: DatabaseCsvLookups,
  now: { date: Date; timeZone?: string }
): FormulaPropertyValue[] {
  const { properties, ordered, failed } = plan;
  if (!rows.length || (!ordered.length && !failed.size)) {
    return [];
  }

  const valuesByKey = new Map<string, unknown>(
    values.map((item) => [`${item.documentId}:${item.propertyId}`, item.value])
  );

  return rows.flatMap((row) => {
    const results = new Map<string, DatabaseFormulaValue | null>(failed);

    const getValue = (key: string): FormulaInput => {
      if (key.trim().toLowerCase() === "title") {
        return toFormulaInput("title", row.title);
      }
      const property = findFormulaProperty(key, properties);
      if (!property) {
        return { kind: "error", message: "Property not found" };
      }
      if (property.type === DatabasePropertyType.Formula) {
        return toFormulaInput(property, results.get(property.id), lookups);
      }
      return toFormulaInput(
        property,
        rowValue(row, property.type) ??
          valuesByKey.get(`${row.id}:${property.id}`),
        lookups
      );
    };

    for (const { property, ast } of ordered) {
      results.set(
        property.id,
        ast
          ? evaluateFormula(ast, {
              getValue,
              now: now.date,
              timeZone: now.timeZone,
            })
          : null
      );
    }

    return properties
      .filter((property) => property.type === DatabasePropertyType.Formula)
      .map((property) => ({
        id: `${row.id}:${property.id}`,
        documentId: row.id,
        propertyId: property.id,
        collectionId: row.collectionId,
        value: results.get(property.id) ?? null,
        updatedById: null,
        updatedAt: row.updatedAt,
      }));
  });
}

/**
 * Computes the formula properties of rows read by a request. The names that
 * formulas read for people are loaded, only when a formula reads such a
 * property.
 *
 * @param ctx the context with the user the formulas are computed for.
 * @param properties the properties of the collection of the rows.
 * @param rows the rows to compute the formulas of.
 * @param values the stored values of the rows, followed by their rollup
 * values.
 * @param related the documents that relation values of the rows refer to,
 * which relation properties are read as the titles of.
 * @returns the value of every formula property for every row.
 */
export async function loadFormulaValues(
  ctx: Context,
  properties: DatabaseProperty[],
  rows: FormulaRow[],
  values: FormulaSourceValue[],
  related: DatabaseRelatedDocument[] = []
): Promise<FormulaPropertyValue[]> {
  if (!rows.length) {
    return [];
  }
  const plan = planFormulas(properties);
  if (!plan.ordered.length && !plan.failed.size) {
    return [];
  }

  const readTypes = new Set<DatabasePropertyType>(
    [...plan.referenced.values()].map((property) => property.type)
  );
  const readByIds = new Set(
    [...plan.referenced.values()]
      .filter((property) => property.type === DatabasePropertyType.Person)
      .map((property) => property.id)
  );

  const userIds = new Set<string>();
  for (const item of values) {
    if (readByIds.has(item.propertyId)) {
      item.valueIds?.forEach((id) => userIds.add(id));
    }
  }
  for (const row of rows) {
    if (readTypes.has(DatabasePropertyType.CreatedBy)) {
      userIds.add(row.createdById);
    }
    if (readTypes.has(DatabasePropertyType.UpdatedBy) && row.lastModifiedById) {
      userIds.add(row.lastModifiedById);
    }
  }
  const users = userIds.size
    ? await User.findAll({
        attributes: ["id", "name", "email"],
        where: { id: [...userIds], teamId: ctx.auth.user.teamId },
      })
    : [];
  const lookups: DatabaseCsvLookups = {
    users: Object.fromEntries(
      users.map((item) => [item.id, { name: item.name, email: item.email }])
    ),
    documents: Object.fromEntries(
      related.map((document) => [document.id, document.title])
    ),
  };

  return applyFormulaValues(plan, rows, values, lookups, {
    date: new Date(),
    timeZone: ctx.auth.user.timezone ?? undefined,
  });
}
