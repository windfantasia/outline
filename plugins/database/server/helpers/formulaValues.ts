import {
  DatabasePropertyType,
  type DatabaseFormulaValue,
  type DatabaseRelatedDocument,
} from "@shared/types";
import type { DatabaseCsvLookups } from "@shared/utils/DatabaseCsvHelper";
import {
  evaluateFormula,
  findFormulaProperty,
  formulaReadsRelatedRows,
  formulaReferences,
  orderFormulas,
  parseFormula,
  toFormulaInput,
  toFormulaListInput,
  type FormulaInput,
  type FormulaNode,
} from "@shared/utils/formula";
import {
  DatabaseProperty,
  Document,
  DocumentPropertyValue,
  User,
} from "@server/models";
import type { Context } from "@server/types";
import { databaseIdsOf } from "./databaseScope";

/** A row that formulas are calculated for. */
export type FormulaRow = {
  /** The id of the document of the row. */
  id: string;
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
  /** The database of the formula property, and so of the row. */
  databaseId: string;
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

/** The formulas of a database, read once to be calculated for many rows. */
export type FormulaPlan = {
  /** The properties of the database. */
  properties: DatabaseProperty[];
  /** The formula properties that can be calculated, in calculation order. */
  ordered: { property: DatabaseProperty; ast: FormulaNode | null }[];
  /** The result of the formulas that cannot be calculated, by property id. */
  failed: Map<string, DatabaseFormulaValue>;
  /** The properties the formulas read, by id. */
  referenced: Map<string, DatabaseProperty>;
  /** Whether a formula reads properties of related rows, as current.prop(). */
  readsRelated: boolean;
};

/**
 * Reads the properties of related rows, by the id of the row. The function of
 * a row takes the id of a property of its database, or "title", and gives the
 * value. Only rows the user can read are present.
 */
export type FormulaRelatedRows = Map<string, (key: string) => FormulaInput>;

/** The types of the properties of related rows that formulas read as empty. */
const unreadableRelatedTypes = new Set<DatabasePropertyType>([
  DatabasePropertyType.Formula,
  DatabasePropertyType.Rollup,
  DatabasePropertyType.Relation,
  DatabasePropertyType.Button,
]);

/**
 * Reads the formulas of a database. Each formula is parsed once, so that
 * calculating it for many rows does not parse it again.
 *
 * @param properties the properties of the database.
 * @returns the plan to calculate the formulas by.
 */
export function planFormulas(properties: DatabaseProperty[]): FormulaPlan {
  const { order, cyclic } = orderFormulas(properties);
  const byId = new Map(properties.map((property) => [property.id, property]));
  const failed = new Map<string, DatabaseFormulaValue>();
  const referenced = new Map<string, DatabaseProperty>();
  const ordered: FormulaPlan["ordered"] = [];
  let readsRelated = false;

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
    readsRelated ||= formulaReadsRelatedRows(parsed.ast);
    ordered.push({ property, ast: parsed.ast });
  }
  return { properties, ordered, failed, referenced, readsRelated };
}

/**
 * Reads the value of a property that comes from the row itself.
 *
 * @param row the row.
 * @param type the type of the property.
 * @returns the value, undefined if the type is not computed from the row.
 */
function rowValue(
  row: Omit<FormulaRow, "title">,
  type: DatabasePropertyType
): unknown {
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
 * @param relatedRows the properties of the related rows that formulas read
 * with current.prop(). Without them such reads are empty.
 * @returns the value of every formula property for every row, null when the
 * formula gives no value.
 */
export function applyFormulaValues(
  plan: FormulaPlan,
  rows: FormulaRow[],
  values: FormulaSourceValue[],
  lookups: DatabaseCsvLookups,
  now: { date: Date; timeZone?: string },
  relatedRows?: FormulaRelatedRows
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
      return toFormulaListInput(
        property,
        rowValue(row, property.type) ??
          valuesByKey.get(`${row.id}:${property.id}`),
        lookups
      );
    };
    const getRelatedValue = (rowId: string, key: string): FormulaInput =>
      relatedRows?.get(rowId)?.(key) ?? { kind: "empty" };

    for (const { property, ast } of ordered) {
      results.set(
        property.id,
        ast
          ? evaluateFormula(ast, {
              getValue,
              getRelatedValue,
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
        databaseId: property.databaseId,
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
 * @param properties the properties of the database of the rows.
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
  const relatedRows = plan.readsRelated
    ? await loadRelatedRows(ctx, plan, values)
    : undefined;
  relatedRows?.userIds.forEach((id) => userIds.add(id));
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

  return applyFormulaValues(
    plan,
    rows,
    values,
    lookups,
    {
      date: new Date(),
      timeZone: ctx.auth.user.timezone ?? undefined,
    },
    relatedRows?.build(lookups)
  );
}

/**
 * Loads the related rows whose properties formulas read with current.prop().
 * Only rows the user can read are loaded, with their titles, the fields of
 * the document and their stored values. The formulas and rollups of related
 * rows are not calculated, and their relations are not followed, so a formula
 * reads one level of related rows only. All rows are read with a fixed number
 * of queries, whatever the number of rows.
 *
 * @param ctx the context with the user the formulas are computed for.
 * @param plan the formulas, as read by planFormulas.
 * @param values the stored values of the rows.
 * @returns the users that the values of the related rows refer to, and a
 * function that makes the readers of the related rows once the names of the
 * users are known.
 */
async function loadRelatedRows(
  ctx: Context,
  plan: FormulaPlan,
  values: FormulaSourceValue[]
): Promise<{
  userIds: Set<string>;
  build: (lookups: DatabaseCsvLookups) => FormulaRelatedRows;
}> {
  const { teamId } = ctx.auth.user;
  const relationIds = new Set(
    [...plan.referenced.values()]
      .filter((property) => property.type === DatabasePropertyType.Relation)
      .map((property) => property.id)
  );
  const ids = new Set<string>();
  for (const item of values) {
    if (relationIds.has(item.propertyId)) {
      item.valueIds?.forEach((id) => ids.add(id));
    }
  }
  if (!ids.size) {
    return { userIds: new Set(), build: () => new Map() };
  }

  // The policy of documents decides which related rows can be read.
  const documents = await Document.findAllWithCtx(ctx, {
    attributes: [
      "id",
      "title",
      "createdAt",
      "updatedAt",
      "createdById",
      "lastModifiedById",
    ],
    where: { id: [...ids], teamId, template: false },
    includeViews: false,
  });
  const readableIds = documents.map((document) => document.id);
  const databaseOf = await databaseIdsOf(readableIds);
  const databaseIds = [
    ...new Set(
      [...databaseOf.values()].filter((id): id is string => id !== null)
    ),
  ];
  const [properties, stored] = await Promise.all([
    databaseIds.length
      ? DatabaseProperty.findAll({
          where: { databaseId: databaseIds, teamId },
        })
      : [],
    readableIds.length
      ? DocumentPropertyValue.findAll({
          attributes: ["documentId", "propertyId", "value", "valueIds"],
          where: { documentId: readableIds, teamId },
        })
      : [],
  ]);

  const propertiesOf = new Map<string, DatabaseProperty[]>();
  for (const property of properties) {
    propertiesOf.set(property.databaseId, [
      ...(propertiesOf.get(property.databaseId) ?? []),
      property,
    ]);
  }
  const propertiesById = new Map(
    properties.map((property) => [property.id, property])
  );
  const storedByKey = new Map<string, unknown>(
    stored.map((item) => [`${item.documentId}:${item.propertyId}`, item.value])
  );

  // The users that the people and authors of related rows refer to.
  const userIds = new Set<string>();
  for (const item of stored) {
    if (
      propertiesById.get(item.propertyId)?.type === DatabasePropertyType.Person
    ) {
      item.valueIds?.forEach((id) => userIds.add(id));
    }
  }
  for (const document of documents) {
    userIds.add(document.createdById);
    if (document.lastModifiedById) {
      userIds.add(document.lastModifiedById);
    }
  }

  const build = (lookups: DatabaseCsvLookups): FormulaRelatedRows =>
    new Map(
      documents.map((document) => {
        const databaseId = databaseOf.get(document.id);
        const read = (key: string): FormulaInput => {
          if (key.trim().toLowerCase() === "title") {
            return toFormulaInput("title", document.title);
          }
          const property = databaseId
            ? findFormulaProperty(key, propertiesOf.get(databaseId) ?? [])
            : undefined;
          if (!property || unreadableRelatedTypes.has(property.type)) {
            return { kind: "empty" };
          }
          return toFormulaListInput(
            property,
            rowValue(document, property.type) ??
              storedByKey.get(`${document.id}:${property.id}`),
            lookups
          );
        };
        return [document.id, read];
      })
    );
  return { userIds, build };
}
