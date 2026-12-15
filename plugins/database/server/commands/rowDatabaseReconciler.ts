import { randomUUID } from "node:crypto";
import { Op, QueryTypes, type Transaction } from "sequelize";
import {
  DatabasePropertyType,
  type DatabasePropertyChoice,
  type DatabasePropertyOptions,
} from "@shared/types";
import {
  DatabasePropertyHelper,
  type NormalizedPropertyValue,
} from "@shared/utils/DatabasePropertyHelper";
import { createContext } from "@server/context";
import {
  DatabaseProperty,
  Document,
  DocumentPropertyValue,
  Event,
  User,
} from "@server/models";
import { can } from "@server/policies";
import { sequelize } from "@server/storage/database";
import type { Context } from "@server/types";
import { databaseIdsOf, rowIdsSql } from "../helpers/databaseScope";
import {
  addToPairedValues,
  documentLocker,
  lockRelations,
} from "./propertyValuesWriter";

/** The relation ids of a value without the removed documents, in order. */
const keptIds = `ARRAY(
  SELECT "e"."id"
  FROM unnest("v"."valueIds") WITH ORDINALITY AS "e"("id", "position")
  WHERE NOT ("e"."id" = ANY(ARRAY[:documentIds]::uuid[]))
  ORDER BY "e"."position"
)`;

type Props = {
  /** The documents whose database may have changed, with the documents under them. */
  documentIds: string[];
  /** The team of the documents. */
  teamId: string;
  /** The user whose action changed the database of the documents, if known. */
  actorId: string | null;
  /** The transaction to work in. */
  transaction: Transaction;
};

/** A value of a previous database that is copied to a property of the current one. */
type Transfer = {
  /** The document that holds the value. */
  documentId: string;
  /** The property of the current database that gets the value. */
  target: DatabaseProperty;
  /** The value to store, in the format of the target property. */
  value: NormalizedPropertyValue;
  /** The user who last changed the value. */
  updatedById: string | null;
};

/**
 * Keeps the property values of documents consistent with the database they are
 * a row of, after the documents moved or a document above them became a
 * database. A value of a previous database is copied to the property of the
 * current database with the same name and type, when the row has no value for
 * that property yet, and is then removed. The choices of a select, multi-select
 * or status value are matched by name, a missing choice is added to the target
 * property only when the actor may update the current database. Computed
 * values are not copied, and a relation value only when both properties refer
 * to the same database. The documents are also removed from the relation values
 * that refer to another database than the one they are in now. Running it again
 * changes nothing, as the values of the previous database are gone.
 *
 * @param props the documents, the actor and the transaction.
 */
export default async function rowDatabaseReconciler({
  documentIds,
  teamId,
  actorId,
  transaction,
}: Props): Promise<void> {
  if (!documentIds.length) {
    return;
  }

  // The documents under the given documents are read here, as callers do not
  // always know them.
  const rows = await sequelize.query<{ id: string }>(
    `WITH RECURSIVE "tree" AS (
      SELECT "d"."id" FROM "documents" AS "d"
      WHERE "d"."id" IN (:documentIds) AND "d"."teamId" = :teamId
      UNION
      SELECT "c"."id" FROM "documents" AS "c"
      JOIN "tree" AS "t" ON "c"."parentDocumentId" = "t"."id"
    )
    SELECT "id" FROM "tree"`,
    {
      replacements: { documentIds: [...new Set(documentIds)], teamId },
      type: QueryTypes.SELECT,
      transaction,
    }
  );

  const databases = await databaseIdsOf(
    rows.map((row) => row.id),
    transaction
  );
  const byDatabase = new Map<string | null, string[]>();
  for (const [documentId, databaseId] of databases) {
    byDatabase.set(databaseId, [
      ...(byDatabase.get(databaseId) ?? []),
      documentId,
    ]);
  }

  const actor = actorId
    ? await User.findOne({ where: { id: actorId, teamId }, transaction })
    : null;

  for (const [databaseId, ids] of byDatabase) {
    if (databaseId && actor) {
      await transferValues(
        createContext({ user: actor, transaction }),
        databaseId,
        ids
      );
    }
    await DocumentPropertyValue.destroy({
      where: {
        documentId: ids,
        ...(databaseId ? { databaseId: { [Op.ne]: databaseId } } : {}),
      },
      transaction,
    });
    await removeFromRelations(ids, teamId, transaction, databaseId);
  }
}

/**
 * Removes documents from the values of relation properties that refer to
 * them, and deletes the values that are left empty. A document that is
 * restored from the trash does not get its relations back.
 *
 * @param documentIds the documents to remove.
 * @param teamId the team of the documents.
 * @param transaction the transaction to work in.
 * @param currentDatabaseId when given, only values of relations that refer
 * to a database other than this one are changed, which is used when the
 * documents have moved. Null when the documents are not rows of a database
 * anymore, which changes the values of all relations.
 */
export async function removeFromRelations(
  documentIds: string[],
  teamId: string,
  transaction: Transaction,
  currentDatabaseId?: string | null
) {
  if (!documentIds.length) {
    return;
  }
  const databaseCondition = currentDatabaseId
    ? `AND COALESCE("p"."options"->>'relationDatabaseId', "p"."databaseId"::text) != :currentDatabaseId`
    : "";
  const replacements = {
    documentIds,
    teamId,
    currentDatabaseId: currentDatabaseId ?? null,
  };

  await sequelize.query(
    `UPDATE "document_property_values" AS "v"
    SET
      "valueIds" = ${keptIds},
      "value" = to_jsonb(${keptIds}),
      "updatedAt" = now()
    FROM "database_properties" AS "p"
    WHERE "p"."id" = "v"."propertyId"
      AND "p"."type" = 'relation'
      AND "v"."teamId" = :teamId
      AND "v"."valueIds" && ARRAY[:documentIds]::uuid[]
      ${databaseCondition}`,
    { replacements, type: QueryTypes.UPDATE, transaction }
  );

  await sequelize.query(
    `DELETE FROM "document_property_values" AS "v"
    USING "database_properties" AS "p"
    WHERE "p"."id" = "v"."propertyId"
      AND "p"."type" = 'relation'
      AND "v"."teamId" = :teamId
      AND cardinality("v"."valueIds") = 0
      ${databaseCondition}`,
    { replacements, type: QueryTypes.DELETE, transaction }
  );
}

/**
 * The key two properties are matched by: their name, ignoring case and the
 * surrounding spaces, and their type.
 *
 * @param property the property.
 * @returns the key.
 */
function matchKey(property: DatabaseProperty): string {
  return `${property.type}:${property.name.trim().toLowerCase()}`;
}

/**
 * The name a choice is matched by, ignoring case and the surrounding spaces.
 *
 * @param name the name of the choice.
 * @returns the name to compare.
 */
function choiceKey(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Whether a property holds choices of its options.
 *
 * @param type the type of the property.
 * @returns true for select, multi-select and status properties.
 */
function hasChoices(type: DatabasePropertyType): boolean {
  return (
    type === DatabasePropertyType.Select ||
    type === DatabasePropertyType.MultiSelect ||
    type === DatabasePropertyType.Status
  );
}

/**
 * Whether a user may update a database at the time of the call, which is
 * checked again as the move may have been made a while ago.
 *
 * @param ctx the context with the user and the transaction.
 * @param databaseId the database.
 * @returns true if the user may update the database.
 */
async function canUpdateDatabase(
  ctx: Context,
  databaseId: string
): Promise<boolean> {
  const { user } = ctx.auth;
  if (user.isSuspended) {
    return false;
  }
  const document = await Document.findByPkWithCtx(ctx, databaseId);
  return !!document && !!can(user, "update", document);
}

/**
 * Copies the values the documents hold for properties of other databases to
 * the matching properties of their current database.
 *
 * @param ctx the context with the actor and the transaction.
 * @param databaseId the database the documents are rows of now.
 * @param documentIds the documents.
 */
async function transferValues(
  ctx: Context,
  databaseId: string,
  documentIds: string[]
) {
  const { user } = ctx.auth;
  const { transaction } = ctx;

  const stale = await DocumentPropertyValue.findAll({
    where: { documentId: documentIds, databaseId: { [Op.ne]: databaseId } },
    order: [["createdAt", "ASC"]],
    transaction,
  });
  if (!stale.length) {
    return;
  }

  const [sources, targets] = await Promise.all([
    DatabaseProperty.findAll({
      where: { id: [...new Set(stale.map((value) => value.propertyId))] },
      transaction,
    }),
    DatabaseProperty.findAll({ where: { databaseId }, transaction }),
  ]);
  const sourcesById = new Map(sources.map((p) => [p.id, p]));
  const targetsByKey = new Map(targets.map((p) => [matchKey(p), p]));

  const candidates = stale.flatMap((value) => {
    const source = sourcesById.get(value.propertyId);
    const target = source ? targetsByKey.get(matchKey(source)) : undefined;
    if (!source || !target || DatabasePropertyHelper.isComputed(target.type)) {
      return [];
    }

    // A relation can only refer to rows of its target database, and a
    // relation between the rows of one database is left out, as it could
    // create a circular dependency.
    if (target.type === DatabasePropertyType.Relation) {
      const refersTo = DatabasePropertyHelper.relationTarget(target);
      if (
        refersTo !== DatabasePropertyHelper.relationTarget(source) ||
        refersTo === databaseId
      ) {
        return [];
      }
    }
    return [{ value, source, target }];
  });
  if (!candidates.length) {
    return;
  }

  // The locks are taken in the order of the value writer: relations, then
  // documents, so that a move and a write cannot wait on each other.
  const pairedRelations = candidates.filter(
    ({ target }) =>
      target.type === DatabasePropertyType.Relation &&
      !!target.options?.relatedPropertyId
  );
  await lockRelations(
    pairedRelations.flatMap(({ target }) => [
      target.id,
      target.options?.relatedPropertyId ?? target.id,
    ]),
    transaction
  );
  await documentLocker(transaction)([
    ...documentIds,
    ...pairedRelations.flatMap(({ value }) => value.valueIds ?? []),
  ]);

  // The options of properties that may get a choice are read under a lock,
  // as they are replaced as a whole.
  const choiceTargetIds = [
    ...new Set(
      candidates
        .filter(({ target }) => hasChoices(target.type))
        .map(({ target }) => target.id)
    ),
  ].sort();
  const lockedTargets = choiceTargetIds.length
    ? await DatabaseProperty.findAll({
        where: { id: choiceTargetIds },
        order: [["id", "ASC"]],
        lock: transaction?.LOCK.UPDATE,
        transaction,
      })
    : [];
  const lockedById = new Map(lockedTargets.map((p) => [p.id, p]));
  const optionsById = new Map<string, DatabasePropertyOptions>(
    lockedTargets.map((p) => [p.id, p.options ?? {}])
  );
  const changedOptionIds = new Set<string>();

  const existing = await DocumentPropertyValue.findAll({
    attributes: ["documentId", "propertyId"],
    where: {
      documentId: documentIds,
      propertyId: [...new Set(candidates.map(({ target }) => target.id))],
    },
    transaction,
  });
  const taken = new Set(
    existing.map((value) => `${value.documentId}:${value.propertyId}`)
  );

  let mayAddChoices: boolean | undefined;
  const transfers: Transfer[] = [];

  for (const { value, source, target: found } of candidates) {
    const target = lockedById.get(found.id) ?? found;
    const key = `${value.documentId}:${target.id}`;
    if (taken.has(key)) {
      continue;
    }

    let raw: unknown = value.value;

    if (hasChoices(target.type)) {
      const sourceChoices = (value.valueIds ?? []).flatMap(
        (id) => source.options?.choices?.find((c) => c.id === id) ?? []
      );
      const ids: string[] = [];
      for (const choice of sourceChoices) {
        const options = optionsById.get(target.id) ?? {};
        const match = options.choices?.find(
          (c) => choiceKey(c.name) === choiceKey(choice.name)
        );
        if (match) {
          ids.push(match.id);
          continue;
        }

        mayAddChoices ??= await canUpdateDatabase(ctx, databaseId);
        if (!mayAddChoices) {
          continue;
        }
        const added: DatabasePropertyChoice = {
          id: randomUUID(),
          name: choice.name,
          ...(choice.color ? { color: choice.color } : {}),
          ...(choice.group ? { group: choice.group } : {}),
        };
        try {
          optionsById.set(
            target.id,
            DatabasePropertyHelper.normalizeOptions(target.type, {
              ...options,
              choices: [...(options.choices ?? []), added],
            })
          );
        } catch {
          // A property that holds as many choices as it can gets no more.
          continue;
        }
        changedOptionIds.add(target.id);
        ids.push(added.id);
      }
      raw = target.type === DatabasePropertyType.MultiSelect ? ids : ids[0];
    }

    if (target.type === DatabasePropertyType.Relation) {
      raw = await relatedRows(
        DatabasePropertyHelper.relationTarget(target),
        (value.valueIds ?? []).filter((id) => id !== value.documentId),
        transaction
      );
    }

    let normalized: NormalizedPropertyValue | null;
    try {
      normalized = DatabasePropertyHelper.normalize(
        target.type,
        optionsById.get(target.id) ?? target.options,
        raw
      );
    } catch {
      // A value that does not fit the settings of the target is left out.
      continue;
    }
    if (!normalized) {
      continue;
    }

    taken.add(key);
    transfers.push({
      documentId: value.documentId,
      target,
      value: normalized,
      updatedById: value.updatedById ?? null,
    });
  }

  for (const id of changedOptionIds) {
    const property = lockedById.get(id);
    if (property) {
      await property.updateWithCtx(ctx, { options: optionsById.get(id) });
    }
  }

  const propertyIdsByDocument = new Map<string, string[]>();

  for (const transfer of transfers) {
    let { value } = transfer;
    const { documentId, target } = transfer;

    // The other side of a two-way relation gets the document, as when the
    // value is written. A side that is full leaves its document out of both.
    const pairId = target.options?.relatedPropertyId;
    if (target.type === DatabasePropertyType.Relation && pairId) {
      const pair = await DatabaseProperty.findOne({
        where: { id: pairId, teamId: target.teamId },
        transaction,
      });
      if (pair) {
        const added = await addToPairedValues(ctx, {
          documentId,
          teamId: target.teamId,
          pair,
          targetIds: value.valueIds ?? [],
          whenFull: "skip",
        });
        if (!added.length) {
          continue;
        }
        value = { ...value, value: added, valueIds: added };
      }
    }

    await DocumentPropertyValue.create(
      {
        ...value,
        documentId,
        propertyId: target.id,
        databaseId,
        teamId: target.teamId,
        updatedById: transfer.updatedById ?? user.id,
      },
      { transaction }
    );
    propertyIdsByDocument.set(documentId, [
      ...(propertyIdsByDocument.get(documentId) ?? []),
      target.id,
    ]);
  }

  if (!propertyIdsByDocument.size) {
    return;
  }
  const documents = await Document.unsafeFindAll({
    scope: null,
    attributes: ["id", "collectionId"],
    where: { id: [...propertyIdsByDocument.keys()] },
    paranoid: false,
    transaction,
  });
  for (const document of documents) {
    await Event.createFromContext(ctx, {
      name: "documents.properties_update",
      modelId: document.id,
      documentId: document.id,
      collectionId: document.collectionId,
      data: { propertyIds: propertyIdsByDocument.get(document.id) ?? [] },
    });
  }
}

/**
 * Keeps the documents that are rows of a database, in their order.
 *
 * @param databaseId the database.
 * @param documentIds the documents to keep.
 * @param transaction the transaction to read in.
 * @returns the ids of the documents that are rows of the database.
 */
async function relatedRows(
  databaseId: string,
  documentIds: string[],
  transaction: Transaction | null | undefined
): Promise<string[]> {
  if (!documentIds.length) {
    return [];
  }
  const rows = await sequelize.query<{ id: string }>(
    `SELECT "r"."id" FROM (${rowIdsSql(":databaseId::uuid")}) AS "r"
    WHERE "r"."id" IN (:documentIds)`,
    {
      replacements: { databaseId, documentIds },
      type: QueryTypes.SELECT,
      transaction: transaction ?? undefined,
    }
  );
  const ids = new Set(rows.map((row) => row.id));
  return documentIds.filter((id) => ids.has(id));
}
