import { randomUUID } from "node:crypto";
import { chunk } from "es-toolkit/compat";
import type { CreationAttributes } from "sequelize";
import {
  DatabasePropertyType,
  type DatabasePropertyOptions,
} from "@shared/types";
import {
  Database,
  DatabaseAutomation,
  DatabaseProperty,
  DatabaseRowTemplate,
  DatabaseView,
  Document,
  DocumentPropertyValue,
  Event,
} from "@server/models";
import type { Context } from "@server/types";
import {
  addToPairedValues,
  documentLocker,
  lockRelations,
} from "plugins/database/server/commands/propertyValuesWriter";
import { assignUniqueIds } from "plugins/database/server/commands/uniqueIdAssigner";
import { loadDatabase } from "plugins/database/server/helpers/databaseAccess";
import { databaseIdsOf } from "plugins/database/server/helpers/databaseScope";

interface Props {
  /**
   * The id of each duplicate by the id of the document it was copied from. The
   * duplicates must already exist. Documents that were not duplicated, such as
   * the children of a document duplicated without recursion, are not keys.
   */
  documentIds: Map<string, string>;
}

/** The size of the batches records are inserted in. */
const batchSize = 500;

/** Matches a UUID anywhere in a string, such as in prop("<id>") of a formula. */
const uuidPattern =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * Copies the databases of duplicated documents to their duplicates, together
 * with the values of duplicated rows. A duplicated database document becomes a
 * database with its own copies of the properties, views and row templates, in
 * which ids of properties, databases and duplicated documents are replaced by
 * the ids of their copies. A duplicated row keeps its values when its
 * duplicate is a row of the same database, or of the copy of it. Unique ids are
 * not copied, the duplicates are numbered after the copy instead, so that a
 * copied database starts from one. Must be called within the transaction that
 * duplicated the documents.
 *
 * Automations are copied turned off, so that the copy does not act before its
 * owner turns them on. Calendar feeds are not copied.
 *
 * A copied relation keeps its pair only when the paired property is copied
 * too, otherwise the copy is one way. The value of a copied relation that
 * keeps its pair only holds duplicated documents, as the paired values of
 * other documents are not changed.
 *
 * A row duplicated within its database keeps the documents of its two-way
 * relations, which get the duplicate in their paired values, as when the
 * value is written. Otherwise nothing is written to databases or documents
 * that were not duplicated.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param props the ids of the duplicates by the id of their original.
 */
export default async function databaseDuplicator(
  ctx: Context,
  { documentIds }: Props
): Promise<void> {
  const { transaction } = ctx;
  const { user } = ctx.auth;
  const originalIds = [...documentIds.keys()];
  if (!originalIds.length) {
    return;
  }

  const databases = await Database.findAll({
    where: { documentId: originalIds, teamId: user.teamId },
    transaction,
  });

  // A database is copied to the duplicate of its document, so the id of the
  // copied database is the id of the duplicated document.
  const databaseIds = new Map(
    databases.map((database) => [
      database.documentId,
      documentIds.get(database.documentId) ?? database.documentId,
    ])
  );
  const originalDatabaseIds = [...databaseIds.keys()];

  const [properties, views, templates, automations] = originalDatabaseIds.length
    ? await Promise.all([
        DatabaseProperty.findAll({
          where: { databaseId: originalDatabaseIds, teamId: user.teamId },
          transaction,
        }),
        DatabaseView.findAll({
          where: { databaseId: originalDatabaseIds, teamId: user.teamId },
          transaction,
        }),
        DatabaseRowTemplate.findAll({
          where: { databaseId: originalDatabaseIds, teamId: user.teamId },
          transaction,
        }),
        DatabaseAutomation.findAll({
          where: { databaseId: originalDatabaseIds, teamId: user.teamId },
          transaction,
        }),
      ])
    : [[], [], [], []];

  const propertyIds = new Map(
    properties.map((property) => [property.id, randomUUID()])
  );

  // Views can name the row template new rows start from, so the copies of
  // the templates are given their ids before the views are copied.
  const templateIds = new Map(
    templates.map((template) => [template.id, randomUUID()])
  );

  // Ids of databases are ids of documents, so they are part of documentIds.
  const ids = new Map([...documentIds, ...propertyIds, ...templateIds]);
  const copiedProperties = new Map<string, DatabaseProperty>();

  if (databases.length) {
    await Database.bulkCreate(
      databases.map((database) =>
        copyDatabaseAttributes(
          ctx,
          database,
          databaseIds.get(database.documentId) ?? database.documentId
        )
      ),
      { transaction }
    );

    const createdProperties = await DatabaseProperty.bulkCreate(
      properties.map((property) => ({
        id: propertyIds.get(property.id),
        databaseId: databaseIds.get(property.databaseId),
        teamId: property.teamId,
        createdById: user.id,
        name: property.name,
        type: property.type,
        index: property.index,
        options: copyPropertyOptions(property.options, propertyIds, ids),
      })),
      { transaction }
    );
    for (const [position, property] of properties.entries()) {
      copiedProperties.set(property.id, createdProperties[position]);
    }

    // Creating a view publishes an event, which is how open apps learn that the
    // duplicated document is a database.
    for (const view of views) {
      await DatabaseView.createWithCtx(ctx, {
        databaseId: databaseIds.get(view.databaseId) ?? view.databaseId,
        teamId: view.teamId,
        createdById: user.id,
        name: view.name,
        type: view.type,
        index: view.index,
        config: remapIds(view.config, ids),
      });
    }

    await DatabaseRowTemplate.bulkCreate(
      templates.map((template) => ({
        id: templateIds.get(template.id),
        databaseId: databaseIds.get(template.databaseId),
        teamId: template.teamId,
        createdById: user.id,
        name: template.name,
        title: template.title,
        icon: template.icon,
        values: remapIds(template.values, ids),
        templateId: template.templateId,
        isDefault: template.isDefault,
        index: template.index,
      })),
      { transaction }
    );

    // Ids of properties and databases in the trigger and the actions are
    // replaced like those of the views, including the database a row is
    // created in when it is copied too.
    await DatabaseAutomation.bulkCreate(
      automations.map((automation) => ({
        id: randomUUID(),
        databaseId: databaseIds.get(automation.databaseId),
        teamId: automation.teamId,
        createdById: user.id,
        name: automation.name,
        enabled: false,
        trigger: remapIds(automation.trigger, ids),
        actions: remapIds(automation.actions, ids),
        index: automation.index,
      })),
      { transaction }
    );
  }

  // Read after the copied databases exist, as rows are found through them.
  const databaseOfDuplicate = await databaseIdsOf(
    documentIds.values(),
    transaction
  );
  await copyValues(ctx, {
    documentIds,
    databaseIds,
    databaseOfDuplicate,
    copiedProperties,
    originalProperties: properties,
  });

  const targetDatabaseIds = new Set<string>(databaseIds.values());
  for (const databaseId of databaseOfDuplicate.values()) {
    if (databaseId) {
      targetDatabaseIds.add(databaseId);
    }
  }
  if (!targetDatabaseIds.size) {
    return;
  }

  // Unique ids are numbered after the last number of the property, which a
  // copied property does not have yet, so its rows are numbered from one.
  const uniqueIdProperties = await DatabaseProperty.findAll({
    where: {
      databaseId: [...targetDatabaseIds],
      teamId: user.teamId,
      type: DatabasePropertyType.UniqueId,
    },
    transaction,
  });
  for (const databaseId of [...targetDatabaseIds].sort()) {
    const list = uniqueIdProperties.filter(
      (property) => property.databaseId === databaseId
    );
    if (list.length) {
      await assignUniqueIds(databaseId, list, transaction);
    }
  }
}

interface CopyValuesProps {
  /** The id of each duplicate by the id of its original. */
  documentIds: Map<string, string>;
  /** The id of each copied database by the id of its original. */
  databaseIds: Map<string, string>;
  /** The database each duplicate is a row of, by the id of the duplicate. */
  databaseOfDuplicate: Map<string, string | null>;
  /** The copy of each property of a copied database, by the original id. */
  copiedProperties: Map<string, DatabaseProperty>;
  /** The properties of the copied databases. */
  originalProperties: DatabaseProperty[];
}

/**
 * Copies the values of duplicated rows to their duplicates.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param props the duplicated documents and copied properties.
 */
async function copyValues(
  ctx: Context,
  {
    documentIds,
    databaseIds,
    databaseOfDuplicate,
    copiedProperties,
    originalProperties,
  }: CopyValuesProps
): Promise<void> {
  const { transaction } = ctx;
  const { user } = ctx.auth;
  const values = await DocumentPropertyValue.findAll({
    where: { documentId: [...documentIds.keys()], teamId: user.teamId },
    transaction,
  });
  if (!values.length) {
    return;
  }

  // Properties in the trash are not loaded, and their values are not copied.
  const propertiesById = new Map(
    originalProperties.map((property) => [property.id, property])
  );
  const missingIds = [
    ...new Set(
      values
        .map((value) => value.propertyId)
        .filter((id) => !propertiesById.has(id))
    ),
  ];
  if (missingIds.length) {
    const missing = await DatabaseProperty.findAll({
      where: { id: missingIds, teamId: user.teamId },
      transaction,
    });
    for (const property of missing) {
      propertiesById.set(property.id, property);
    }
  }

  const records: CreationAttributes<DocumentPropertyValue>[] = [];
  const paired: PairedCopy[] = [];
  for (const value of values) {
    const property = propertiesById.get(value.propertyId);
    const duplicateId = documentIds.get(value.documentId);
    const databaseId = databaseIds.get(value.databaseId) ?? value.databaseId;

    // A duplicate placed outside the database of its original, or of the copy
    // of that database, does not keep the values of the original.
    if (
      !property ||
      !duplicateId ||
      property.type === DatabasePropertyType.UniqueId ||
      databaseOfDuplicate.get(duplicateId) !== databaseId
    ) {
      continue;
    }

    const copiedProperty = copiedProperties.get(property.id) ?? property;
    let valueIds = value.valueIds;
    let raw = value.value;

    if (property.type === DatabasePropertyType.Relation) {
      // A row duplicated within its database keeps every related document,
      // which get the duplicate in their paired values once the locks are
      // taken.
      if (
        !copiedProperties.has(property.id) &&
        property.options?.relatedPropertyId
      ) {
        paired.push({
          duplicateId,
          property,
          relatedIds: value.valueIds ?? [],
          record: {
            documentId: duplicateId,
            propertyId: property.id,
            databaseId,
            teamId: value.teamId,
            updatedById: user.id,
          },
        });
        continue;
      }

      // The paired values of documents that were not duplicated are not
      // changed, so a relation with a pair only keeps duplicated documents.
      const isPaired = !!copiedProperty.options?.relatedPropertyId;
      const related = (value.valueIds ?? [])
        .filter((id) => !isPaired || documentIds.has(id))
        .map((id) => documentIds.get(id) ?? id);
      if (!related.length) {
        continue;
      }
      valueIds = related;
      raw = related;
    }

    records.push({
      documentId: duplicateId,
      propertyId: copiedProperty.id,
      databaseId,
      teamId: value.teamId,
      updatedById: user.id,
      value: raw,
      valueText: value.valueText,
      valueNumber: value.valueNumber,
      valueBoolean: value.valueBoolean,
      valueDateStart: value.valueDateStart,
      valueDateEnd: value.valueDateEnd,
      valueIds,
    });
  }

  records.push(
    ...(await copyPairedRelations(ctx, {
      documentIds,
      databaseOfDuplicate,
      paired,
    }))
  );

  for (const batch of chunk(records, batchSize)) {
    await DocumentPropertyValue.bulkCreate(batch, { transaction });
  }
}

/** A value of a two-way relation of a row duplicated within its database. */
interface PairedCopy {
  /** The duplicate the value is copied to. */
  duplicateId: string;
  /** The relation property, which is not copied. */
  property: DatabaseProperty;
  /** The documents the value of the original refers to. */
  relatedIds: string[];
  /** The attributes of the copied value, without the value itself. */
  record: CreationAttributes<DocumentPropertyValue>;
}

interface CopyPairedRelationsProps {
  /** The id of each duplicate by the id of its original. */
  documentIds: Map<string, string>;
  /** The database each duplicate is a row of, by the id of the duplicate. */
  databaseOfDuplicate: Map<string, string | null>;
  /** The values to copy. */
  paired: PairedCopy[];
}

/**
 * Copies the values of two-way relations of rows that are duplicated within
 * their database, so that the duplicate relates to the same documents as its
 * original and both sides agree. A related document that was duplicated too
 * is replaced by its duplicate when that is a row of the database of the pair,
 * which then gets its paired value copied the same way. Any other related
 * document gets the duplicate added to its paired value, with the rules of
 * writing a relation: the relation and the documents are locked first, the
 * user must be able to read the database of the pair, and a paired value can
 * hold no more than the most related documents. A document that cannot be
 * changed by these rules is left out of the copy rather than failing it.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param props the duplicated documents and the values to copy.
 * @returns the copied values to store.
 */
async function copyPairedRelations(
  ctx: Context,
  { documentIds, databaseOfDuplicate, paired }: CopyPairedRelationsProps
): Promise<CreationAttributes<DocumentPropertyValue>[]> {
  if (!paired.length) {
    return [];
  }
  const { transaction } = ctx;
  const { user } = ctx.auth;

  const pairs = new Map(
    (
      await DatabaseProperty.findAll({
        where: {
          id: paired.flatMap(
            ({ property }) => property.options?.relatedPropertyId ?? []
          ),
          teamId: user.teamId,
        },
        transaction,
      })
    ).map((pair) => [pair.id, pair])
  );

  // The databases of pairs the user cannot read, whose rows cannot be related
  // to by the user.
  const readable = new Map<string, boolean>();
  const canRead = async (databaseId: string) => {
    if (!readable.has(databaseId)) {
      try {
        await loadDatabase(ctx, databaseId, "read");
        readable.set(databaseId, true);
      } catch {
        readable.set(databaseId, false);
      }
    }
    return readable.get(databaseId) === true;
  };

  // Tells apart the related documents that are replaced by their duplicate
  // from those whose paired value gets the duplicate.
  const plans: {
    item: PairedCopy;
    pair?: DatabaseProperty;
    kept: Set<string>;
    targets: string[];
  }[] = [];
  for (const item of paired) {
    const pair = pairs.get(item.property.options?.relatedPropertyId ?? "");
    if (!pair) {
      // A pair that was deleted leaves the relation one way.
      plans.push({
        item,
        kept: new Set(item.relatedIds.map((id) => documentIds.get(id) ?? id)),
        targets: [],
      });
      continue;
    }
    const kept = new Set<string>();
    const targets: string[] = [];
    for (const id of item.relatedIds) {
      const duplicate = documentIds.get(id);
      if (duplicate && databaseOfDuplicate.get(duplicate) === pair.databaseId) {
        kept.add(duplicate);
      } else {
        targets.push(id);
      }
    }
    plans.push({
      item,
      pair,
      kept,
      targets:
        targets.length && (await canRead(pair.databaseId)) ? targets : [],
    });
  }

  await lockRelations(
    plans.flatMap(({ item, pair }) =>
      pair ? [item.property.id, pair.id] : []
    ),
    transaction
  );
  await documentLocker(transaction)(plans.flatMap(({ targets }) => targets));

  const changed = new Map<string, Set<string>>();
  const records: CreationAttributes<DocumentPropertyValue>[] = [];
  for (const { item, pair, kept, targets } of plans) {
    const added: string[] = [];
    if (pair) {
      added.push(
        ...(await addToPairedValues(ctx, {
          documentId: item.duplicateId,
          teamId: user.teamId,
          pair,
          targetIds: targets,
          whenFull: "skip",
        }))
      );
      for (const id of added) {
        changed.set(id, (changed.get(id) ?? new Set<string>()).add(pair.id));
      }
    }

    // The order of the original is kept.
    const ids = [
      ...new Set(
        item.relatedIds.flatMap((id) => {
          const duplicate = documentIds.get(id);
          if (duplicate && kept.has(duplicate)) {
            return [duplicate];
          }
          return kept.has(id) || added.includes(id) ? [id] : [];
        })
      ),
    ];
    if (ids.length) {
      records.push({ ...item.record, value: ids, valueIds: ids });
    }
  }

  // Open apps show the paired values that changed, as with any other write.
  if (changed.size) {
    // Read only to address the events, the user need not read the documents.
    const documents = await Document.unsafeFindAll({
      scope: null,
      attributes: ["id", "collectionId"],
      where: { id: [...changed.keys()], teamId: user.teamId },
      paranoid: false,
      transaction,
    });
    for (const document of documents) {
      await Event.createFromContext(ctx, {
        name: "documents.properties_update",
        modelId: document.id,
        documentId: document.id,
        collectionId: document.collectionId,
        data: { propertyIds: [...(changed.get(document.id) ?? [])] },
      });
    }
  }
  return records;
}

/**
 * The attributes of the copy of a database.
 *
 * @param ctx the context with the acting user.
 * @param database the database to copy.
 * @param documentId the duplicated document that becomes the copy.
 * @returns the attributes to create the copy with.
 */
function copyDatabaseAttributes(
  ctx: Context,
  database: Database,
  documentId: string
): CreationAttributes<Database> {
  return {
    documentId,
    teamId: database.teamId,
    createdById: ctx.auth.user.id,
    description: database.description,
  };
}

/**
 * The options of the copy of a property. A two way relation keeps its pair
 * only when the paired property is copied too.
 *
 * @param options the options of the original property.
 * @param propertyIds the id of each copied property by its original id.
 * @param ids every id to replace, by the id it is replaced with.
 * @returns the options of the copy.
 */
function copyPropertyOptions(
  options: DatabasePropertyOptions | null,
  propertyIds: Map<string, string>,
  ids: Map<string, string>
): DatabasePropertyOptions {
  const { relatedPropertyId, ...rest } = remapIds(options ?? {}, ids);
  if (
    options?.relatedPropertyId &&
    propertyIds.has(options.relatedPropertyId)
  ) {
    return { ...rest, relatedPropertyId };
  }
  return rest;
}

/**
 * Replaces ids in a JSON value with the ids they are mapped to, in strings,
 * including ids within text such as a formula, and in the keys of objects. A
 * new value is returned, the given one is not changed.
 *
 * @param value the JSON value.
 * @param ids the ids to replace, by the id they are replaced with.
 * @returns the value with the ids replaced.
 */
function remapIds<T>(value: T, ids: Map<string, string>): T {
  // The value keeps its shape, only strings within it are replaced.
  return remapJson(value, ids) as T;
}

function remapJson(value: unknown, ids: Map<string, string>): unknown {
  if (typeof value === "string") {
    return remapString(value, ids);
  }
  if (Array.isArray(value)) {
    return value.map((item) => remapJson(item, ids));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        remapString(key, ids),
        remapJson(item, ids),
      ])
    );
  }
  return value;
}

function remapString(value: string, ids: Map<string, string>): string {
  return value.replace(
    uuidPattern,
    (match) => ids.get(match) ?? ids.get(match.toLowerCase()) ?? match
  );
}
