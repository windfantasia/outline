import {
  DatabasePropertyType,
  type DatabasePropertyValue,
  type DatabaseRollupCalculation,
  type DatabaseRollupValue,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { DatabaseRollupHelper } from "@shared/utils/DatabaseRollupHelper";
import {
  DatabaseProperty,
  Document,
  DocumentPropertyValue,
  User,
} from "@server/models";
import type { Context } from "@server/types";
import { assignUniqueIds } from "../commands/uniqueIdAssigner";
import { databaseIdsOf } from "./databaseScope";
import { loadRelatedDocuments } from "./relatedDocuments";

/** A row that rollups are computed for. */
export type RollupRow = {
  /** The id of the document of the row. */
  id: string;
  /** When the row was last updated. */
  updatedAt: Date;
};

/** The value of a rollup property for a row, in the shape of a stored value. */
export type RollupPropertyValue = {
  id: string;
  documentId: string;
  propertyId: string;
  /** The database of the rollup property, and so of the row. */
  databaseId: string;
  value: DatabaseRollupValue | null;
  updatedById: null;
  updatedAt: Date;
};

/** What a configured rollup reads, once its properties are found. */
type RollupConfig = {
  rollup: DatabaseProperty;
  relation: DatabaseProperty;
  /** The database the related rows belong to. */
  targetDatabaseId: string;
  /** The property read from the related rows, "title" for their titles. */
  target: DatabaseProperty | "title";
  calculation: DatabaseRollupCalculation;
};

/** The types of properties that a rollup cannot read. */
const unreadableTypes = new Set<DatabasePropertyType>([
  DatabasePropertyType.Rollup,
  DatabasePropertyType.Relation,
  DatabasePropertyType.Formula,
  DatabasePropertyType.Button,
]);

/** The fields of a document that computed properties are read from. */
type DocumentFields = {
  createdAt: Date;
  updatedAt: Date;
  createdById: string;
  lastModifiedById: string | null;
};

/**
 * Reads the value of a computed property from the document itself.
 *
 * @param fields the fields of the document.
 * @param type the type of the property.
 * @returns the value, undefined if the type is not computed from the document.
 */
function computedValue(
  fields: DocumentFields | undefined,
  type: DatabasePropertyType
): unknown {
  if (!fields) {
    return undefined;
  }
  switch (type) {
    case DatabasePropertyType.CreatedTime:
      return fields.createdAt.toISOString();
    case DatabasePropertyType.UpdatedTime:
      return fields.updatedAt.toISOString();
    case DatabasePropertyType.CreatedBy:
      return fields.createdById;
    case DatabasePropertyType.UpdatedBy:
      return fields.lastModifiedById;
    default:
      return undefined;
  }
}

/**
 * Finds the properties each rollup reads. A rollup whose relation or target
 * property was deleted, or is not valid, is left out and has no value.
 *
 * @param user the user the rollups are computed for.
 * @param properties the properties of the database of the rows.
 * @returns the configured rollups.
 */
async function loadConfigs(
  user: User,
  properties: DatabaseProperty[]
): Promise<RollupConfig[]> {
  const byId = new Map(properties.map((property) => [property.id, property]));
  const candidates = properties.flatMap((rollup) => {
    const {
      rollupRelationPropertyId,
      rollupTargetPropertyId,
      rollupCalculation,
    } = rollup.options ?? {};
    const relation = rollupRelationPropertyId
      ? byId.get(rollupRelationPropertyId)
      : undefined;
    if (
      rollup.type !== DatabasePropertyType.Rollup ||
      relation?.type !== DatabasePropertyType.Relation ||
      !rollupTargetPropertyId ||
      !rollupCalculation
    ) {
      return [];
    }
    return [{ rollup, relation, rollupTargetPropertyId, rollupCalculation }];
  });

  // The target properties of all rollups are read with one query.
  const targetIds = candidates
    .map((candidate) => candidate.rollupTargetPropertyId)
    .filter((id) => id !== "title");
  const targets = targetIds.length
    ? await DatabaseProperty.findAll({
        where: { id: targetIds, teamId: user.teamId },
      })
    : [];
  const targetsById = new Map(targets.map((target) => [target.id, target]));

  return candidates.flatMap<RollupConfig>((candidate) => {
    const { rollup, relation, rollupTargetPropertyId, rollupCalculation } =
      candidate;
    const targetDatabaseId = DatabasePropertyHelper.relationTarget(relation);
    if (rollupTargetPropertyId === "title") {
      return [
        {
          rollup,
          relation,
          targetDatabaseId,
          target: "title" as const,
          calculation: rollupCalculation,
        },
      ];
    }

    const target = targetsById.get(rollupTargetPropertyId);
    if (
      !target ||
      target.databaseId !== targetDatabaseId ||
      unreadableTypes.has(target.type)
    ) {
      return [];
    }
    return [
      {
        rollup,
        relation,
        targetDatabaseId,
        target,
        calculation: rollupCalculation,
      },
    ];
  });
}

/**
 * Numbers the rows of the databases that rollups read unique ids of, as
 * rows are numbered when their database is first read.
 *
 * @param configs the configured rollups.
 */
async function assignRolledUpUniqueIds(configs: RollupConfig[]) {
  const byDatabase = new Map<string, DatabaseProperty[]>();
  for (const { target } of configs) {
    if (target !== "title" && target.type === DatabasePropertyType.UniqueId) {
      byDatabase.set(target.databaseId, [
        ...(byDatabase.get(target.databaseId) ?? []),
        target,
      ]);
    }
  }
  for (const [databaseId, list] of byDatabase) {
    await assignUniqueIds(databaseId, list);
  }
}

/**
 * Computes the rollup properties of rows. A rollup is not stored, it is
 * calculated from the values of the rows that a relation property refers to.
 * Only rows the user can read are taken into account, so the rollup does not
 * reveal the number or the content of rows the user cannot read. The values
 * of all rollups are read with a fixed number of queries, whatever the number
 * of rollup properties.
 *
 * @param ctx the context with the user the rollups are computed for.
 * @param properties the properties of the database of the rows.
 * @param rows the rows to compute the rollups of.
 * @param values the stored values of the rows, of which those of the relation
 * properties are used.
 * @returns the value of every rollup property for every row, null when the
 * rollup cannot be computed.
 */
export async function loadRollupValues(
  ctx: Context,
  properties: DatabaseProperty[],
  rows: RollupRow[],
  values: DocumentPropertyValue[]
): Promise<RollupPropertyValue[]> {
  const rollups = properties.filter(
    (property) => property.type === DatabasePropertyType.Rollup
  );
  if (!rollups.length || !rows.length) {
    return [];
  }

  const { user } = ctx.auth;
  const configs = await loadConfigs(user, properties);
  await assignRolledUpUniqueIds(configs);

  const relationIds = new Set(configs.map((config) => config.relation.id));
  const relationValues = new Map<string, string[]>();
  const relatedIds = new Set<string>();
  for (const value of values) {
    if (relationIds.has(value.propertyId) && value.valueIds?.length) {
      relationValues.set(
        `${value.documentId}:${value.propertyId}`,
        value.valueIds
      );
      value.valueIds.forEach((id) => relatedIds.add(id));
    }
  }

  const related = await loadRelatedDocuments(ctx, relatedIds);
  const relatedById = new Map(
    related.map((document) => [document.id, document])
  );
  const readableIds = related.map((document) => document.id);
  // A related row counts only while it is a row of the database the relation
  // refers to.
  const relatedDatabases = await databaseIdsOf(readableIds);

  // The values of the properties read are loaded for all related rows at
  // once, as the rows of different databases cannot share an id.
  const readProperties = configs.flatMap((config) =>
    config.target === "title" ? [] : [config.target]
  );
  const storedValues =
    readableIds.length && readProperties.length
      ? await DocumentPropertyValue.findAll({
          attributes: ["documentId", "propertyId", "value"],
          where: {
            documentId: readableIds,
            propertyId: readProperties.map((property) => property.id),
            teamId: user.teamId,
          },
        })
      : [];
  const storedById = new Map<string, DatabasePropertyValue>(
    storedValues.map((item) => [
      `${item.documentId}:${item.propertyId}`,
      item.value,
    ])
  );

  const needsFields = readProperties.some(
    (property) =>
      DatabasePropertyHelper.isComputed(property.type) &&
      property.type !== DatabasePropertyType.UniqueId
  );
  const fields = new Map<string, DocumentFields>();
  if (needsFields && readableIds.length) {
    const documents = await Document.findAllWithCtx(ctx, {
      attributes: [
        "id",
        "createdAt",
        "updatedAt",
        "createdById",
        "lastModifiedById",
      ],
      where: { id: readableIds, teamId: user.teamId },
      includeViews: false,
    });
    for (const document of documents) {
      fields.set(document.id, document);
    }
  }

  const rawValue = (config: RollupConfig, documentId: string): unknown => {
    if (config.target === "title") {
      return relatedById.get(documentId)?.title;
    }
    return (
      computedValue(fields.get(documentId), config.target.type) ??
      storedById.get(`${documentId}:${config.target.id}`)
    );
  };

  // The value of the target property of each related row, per row and rollup.
  const userIds = new Set<string>();
  const rawValues = new Map<string, unknown[]>();
  for (const row of rows) {
    for (const config of configs) {
      const ids = (
        relationValues.get(`${row.id}:${config.relation.id}`) ?? []
      ).filter(
        (id) =>
          relatedById.has(id) &&
          relatedDatabases.get(id) === config.targetDatabaseId
      );
      const read = ids.map((id) => rawValue(config, id));
      rawValues.set(`${row.id}:${config.rollup.id}`, read);

      // The names of the users that person and created by values stand for.
      if (
        config.target !== "title" &&
        (config.target.type === DatabasePropertyType.Person ||
          config.target.type === DatabasePropertyType.CreatedBy ||
          config.target.type === DatabasePropertyType.UpdatedBy)
      ) {
        for (const value of read.flat()) {
          if (typeof value === "string") {
            userIds.add(value);
          }
        }
      }
    }
  }
  const users = userIds.size
    ? await User.findAll({
        attributes: ["id", "name", "email"],
        where: { id: [...userIds], teamId: user.teamId },
      })
    : [];
  const lookups = {
    users: Object.fromEntries(
      users.map((item) => [item.id, { name: item.name, email: item.email }])
    ),
  };

  const configsById = new Map(
    configs.map((config) => [config.rollup.id, config])
  );
  return rows.flatMap((row) =>
    rollups.map((rollup) => {
      const config = configsById.get(rollup.id);
      return {
        id: `${row.id}:${rollup.id}`,
        documentId: row.id,
        propertyId: rollup.id,
        databaseId: rollup.databaseId,
        value: config
          ? DatabaseRollupHelper.computeRollup(
              config.target,
              rawValues.get(`${row.id}:${rollup.id}`) ?? [],
              config.calculation,
              lookups
            )
          : null,
        updatedById: null,
        updatedAt: row.updatedAt,
      };
    })
  );
}
