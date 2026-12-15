import { Op } from "sequelize";
import {
  DatabasePropertyType,
  type DatabaseFileValue,
  type DatabasePropertyValue,
} from "@shared/types";
import {
  DatabasePropertyHelper,
  DatabaseValidation,
  type NormalizedPropertyValue,
} from "@shared/utils/DatabasePropertyHelper";
import { ValidationError } from "@server/errors";
import {
  Attachment,
  DatabaseProperty,
  Document,
  DocumentPropertyValue,
  Event,
  User,
} from "@server/models";
import { sequelize } from "@server/storage/database";
import { LockHelper } from "@server/storage/LockHelper";
import type { Context } from "@server/types";
import { loadDatabase } from "../helpers/databaseAccess";
import { databaseIdOf, rowsCondition } from "../helpers/databaseScope";
import { createsCycle } from "../helpers/relationGraph";

type Props = {
  /** The document to write values on. It must be a row of a database. */
  document: Document;
  /** The values to write by property id, where null clears the value. */
  values: Record<string, unknown>;
};

/**
 * Writes the values a row holds for properties of its database. Each
 * value is validated against its property, a null or empty value removes the
 * stored value. A single documents.properties_update event is recorded for
 * the write. Must be called within a transaction.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param props the document and the values to write.
 * @returns the values that are stored after the write, for the written properties.
 * @throws ValidationError if the document is not a row of a database, a
 * property does not belong to its database or a value is not valid.
 */
export default async function propertyValuesWriter(
  ctx: Context,
  { document, values }: Props
): Promise<DocumentPropertyValue[]> {
  const { user } = ctx.auth;
  const { transaction } = ctx;
  const propertyIds = Object.keys(values);

  if (!propertyIds.length) {
    return [];
  }
  const databaseId = await databaseIdOf(document.id, transaction);
  if (!databaseId) {
    throw ValidationError("Properties can only be set on a row of a database");
  }

  const properties = await DatabaseProperty.findAll({
    where: { id: propertyIds, databaseId, teamId: document.teamId },
    transaction,
  });
  const propertiesById = new Map(properties.map((p) => [p.id, p]));

  const normalized = new Map<string, NormalizedPropertyValue | null>();
  const personIds = new Set<string>();
  const fileIds = new Set<string>();

  for (const propertyId of propertyIds) {
    const property = propertiesById.get(propertyId);
    if (!property) {
      throw ValidationError(
        `Property ${propertyId} does not exist on the database`
      );
    }

    let value: NormalizedPropertyValue | null;
    try {
      value = DatabasePropertyHelper.normalize(
        property.type,
        property.options,
        values[propertyId]
      );
    } catch (err) {
      throw ValidationError(
        `${property.name}: ${err instanceof Error ? err.message : "Invalid value"}`
      );
    }

    if (value && property.type === DatabasePropertyType.Person) {
      value.valueIds?.forEach((id) => personIds.add(id));
    }
    if (value && property.type === DatabasePropertyType.File) {
      value.valueIds?.forEach((id) => fileIds.add(id));
    }
    normalized.set(propertyId, value);
  }

  if (personIds.size) {
    const count = await User.count({
      where: { id: [...personIds], teamId: user.teamId },
      transaction,
    });
    if (count !== personIds.size) {
      throw ValidationError("A person value refers to an unknown user");
    }
  }

  if (fileIds.size) {
    // A file the document already holds stays valid, such as a file of a
    // duplicated row, which refers to an attachment of the original row.
    const heldIds = (
      await DocumentPropertyValue.findAll({
        attributes: ["valueIds"],
        where: {
          documentId: document.id,
          teamId: document.teamId,
          propertyId: properties
            .filter((property) => property.type === DatabasePropertyType.File)
            .map((property) => property.id),
        },
        transaction,
      })
    ).flatMap((value) => value.valueIds ?? []);

    // The name, type and size come from the attachments rather than from the
    // request, which only decides which attachments the value holds.
    const attachments = await Attachment.findAll({
      where: {
        id: [...fileIds],
        teamId: user.teamId,
        [Op.or]: [{ documentId: document.id }, { id: heldIds }],
      },
      transaction,
    });
    const attachmentsById = new Map(attachments.map((a) => [a.id, a]));

    for (const [propertyId, value] of normalized) {
      const property = propertiesById.get(propertyId);
      if (!value || property?.type !== DatabasePropertyType.File) {
        continue;
      }
      const files: DatabaseFileValue[] = [];
      for (const id of value.valueIds ?? []) {
        const attachment = attachmentsById.get(id);
        if (!attachment) {
          throw ValidationError(
            `${property.name}: A file must be an attachment of this document`
          );
        }
        files.push({
          id: attachment.id,
          name: attachment.name,
          contentType: attachment.contentType,
          size: Number(attachment.size),
        });
      }
      value.value = files as unknown as DatabasePropertyValue;
      value.valueText = files.map((file) => file.name).join(" ");
    }
  }

  // The relation locks are always taken before the document locks, so that
  // two writes cannot wait on each other. A relation with a pair is locked
  // together with its pair, whether it is set or cleared, as both are changed.
  const relationProperties = [...normalized]
    .filter(
      ([propertyId]) =>
        propertiesById.get(propertyId)?.type === DatabasePropertyType.Relation
    )
    .map(([propertyId, value]) => ({
      property: propertiesById.get(propertyId) as DatabaseProperty,
      value,
    }));
  const pairedProperties = relationProperties.filter(
    ({ property }) => !!property.options?.relatedPropertyId
  );
  const lockIds = new Set<string>();
  for (const { property, value } of relationProperties) {
    if (value || property.options?.relatedPropertyId) {
      lockIds.add(property.id);
    }
    if (property.options?.relatedPropertyId) {
      lockIds.add(property.options.relatedPropertyId);
    }
  }

  for (const lockId of [...lockIds].sort()) {
    await LockHelper.acquire(
      sequelize,
      `database-relations:${lockId}`,
      transaction
    );
  }

  const readableTargets = new Set<string>();

  for (const { property, value } of relationProperties) {
    if (!value) {
      continue;
    }
    const target = DatabasePropertyHelper.relationTarget(property);
    const predecessorIds = value.valueIds ?? [];

    // Rows of another database can only be related to by a user who can
    // read that database.
    if (target !== databaseId && !readableTargets.has(target)) {
      await loadDatabase(ctx, target, "read");
      readableTargets.add(target);
    }

    if (target === databaseId && predecessorIds.includes(document.id)) {
      throw ValidationError(
        `${property.name}: A document cannot depend on itself`
      );
    }

    const count = await Document.unsafeCount({
      scope: null,
      where: {
        [Op.and]: [
          { id: predecessorIds, teamId: document.teamId },
          rowsCondition(target),
        ],
      },
      transaction,
    });
    if (count !== predecessorIds.length) {
      throw ValidationError(
        `${property.name}: A relation refers to a document outside the database`
      );
    }

    if (target !== databaseId) {
      continue;
    }

    const rows = await DocumentPropertyValue.findAll({
      attributes: ["documentId", "valueIds"],
      where: { propertyId: property.id, teamId: document.teamId },
      transaction,
    });
    const edges = new Map(
      rows.map((row) => [row.documentId, row.valueIds ?? []])
    );
    if (createsCycle(edges, document.id, predecessorIds)) {
      throw ValidationError(
        `${property.name}: This would create a circular dependency`
      );
    }
  }

  const readExisting = () =>
    DocumentPropertyValue.findAll({
      where: {
        documentId: document.id,
        propertyId: propertyIds,
        teamId: document.teamId,
      },
      transaction,
    });

  // The documents on the other side of a pair change with this one, so they
  // are locked with it. The locks are taken in the order of the ids, so that
  // two writes that touch the same documents cannot wait on each other. This
  // also serializes writes to the document, otherwise two requests can both
  // find no value for a property and insert one each.
  const lockedDocumentIds = new Set<string>();
  const lockDocuments = async (ids: Iterable<string>) => {
    const toLock = [...new Set(ids)]
      .filter((id) => !lockedDocumentIds.has(id))
      .sort();
    for (const id of toLock) {
      lockedDocumentIds.add(id);
      await LockHelper.acquire(
        sequelize,
        `document-properties:${id}`,
        transaction
      );
    }
  };
  const pairedDocumentIds = (current: DocumentPropertyValue[]) => {
    const ids = new Set<string>();
    for (const { property, value } of pairedProperties) {
      value?.valueIds?.forEach((id) => ids.add(id));
      current
        .find((item) => item.propertyId === property.id)
        ?.valueIds?.forEach((id) => ids.add(id));
    }
    return ids;
  };

  await lockDocuments([
    document.id,
    ...(pairedProperties.length ? pairedDocumentIds(await readExisting()) : []),
  ]);

  const existing = await readExisting();
  const existingByProperty = new Map(existing.map((v) => [v.propertyId, v]));

  // A value of the pair may have changed since it was read before the locks.
  if (pairedProperties.length) {
    await lockDocuments(pairedDocumentIds(existing));
  }

  // Copied before the values are updated, as the update changes the models.
  const previousIdsByProperty = new Map(
    existing.map((value) => [value.propertyId, [...(value.valueIds ?? [])]])
  );

  const stored: DocumentPropertyValue[] = [];
  const clearedIds: string[] = [];

  for (const [propertyId, value] of normalized) {
    const current = existingByProperty.get(propertyId);

    if (!value) {
      if (current) {
        clearedIds.push(current.id);
      }
      continue;
    }

    if (current) {
      stored.push(
        await current.update(
          { ...value, updatedById: user.id },
          { transaction }
        )
      );
    } else {
      stored.push(
        await DocumentPropertyValue.create(
          {
            ...value,
            documentId: document.id,
            propertyId,
            databaseId,
            teamId: document.teamId,
            updatedById: user.id,
          },
          { transaction }
        )
      );
    }
  }

  if (clearedIds.length) {
    await DocumentPropertyValue.destroy({
      where: { id: { [Op.in]: clearedIds } },
      transaction,
    });
  }

  await syncPairedValues(
    ctx,
    document,
    pairedProperties.map(({ property, value }) => ({
      property,
      previousIds: previousIdsByProperty.get(property.id) ?? [],
      currentIds: value?.valueIds ?? [],
    }))
  );

  await Event.createFromContext(ctx, {
    name: "documents.properties_update",
    modelId: document.id,
    documentId: document.id,
    collectionId: document.collectionId,
    data: { propertyIds },
  });

  return stored;
}

type PairedChange = {
  /** The relation property that was written. */
  property: DatabaseProperty;
  /** The documents the value referred to before the write. */
  previousIds: string[];
  /** The documents the value refers to after the write. */
  currentIds: string[];
};

/**
 * Applies the changes to relation values to the paired property of each
 * relation, so that both sides of a two-way relation agree: a document that
 * was added gets this document in its paired value, and one that was removed
 * loses it. The paired values are changed as a side effect, so the user does
 * not need permission to update those documents. The locks must be held.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param document the document whose values were written.
 * @param changes the relation values that were written, which have a pair.
 * @throws ValidationError if a paired value would hold too many documents.
 */
async function syncPairedValues(
  ctx: Context,
  document: Document,
  changes: PairedChange[]
) {
  const { user } = ctx.auth;
  const { transaction } = ctx;

  for (const { property, previousIds, currentIds } of changes) {
    const pairId = property.options?.relatedPropertyId;
    const added = currentIds.filter((id) => !previousIds.includes(id));
    const removed = previousIds.filter((id) => !currentIds.includes(id));
    if (!pairId || (!added.length && !removed.length)) {
      continue;
    }

    // A pair that was deleted leaves the relation one way.
    const pair = await DatabaseProperty.findOne({
      where: { id: pairId, teamId: document.teamId },
      transaction,
    });
    if (!pair) {
      continue;
    }

    const rows = await DocumentPropertyValue.findAll({
      where: {
        propertyId: pair.id,
        documentId: [...added, ...removed],
        teamId: document.teamId,
      },
      transaction,
    });
    const rowsByDocument = new Map(rows.map((row) => [row.documentId, row]));

    for (const documentId of added) {
      const row = rowsByDocument.get(documentId);
      const ids = [...new Set([...(row?.valueIds ?? []), document.id])];
      if (ids.length > DatabaseValidation.maxRelations) {
        throw ValidationError(
          `${pair.name}: A document cannot be related to more than ${DatabaseValidation.maxRelations} documents`
        );
      }
      if (row) {
        await row.update(
          { value: ids, valueIds: ids, updatedById: user.id },
          { transaction }
        );
      } else {
        await DocumentPropertyValue.create(
          {
            value: ids,
            valueIds: ids,
            documentId,
            propertyId: pair.id,
            databaseId: pair.databaseId,
            teamId: document.teamId,
            updatedById: user.id,
          },
          { transaction }
        );
      }
    }

    for (const documentId of removed) {
      const row = rowsByDocument.get(documentId);
      if (!row) {
        continue;
      }
      const ids = (row.valueIds ?? []).filter((id) => id !== document.id);
      if (ids.length) {
        await row.update(
          { value: ids, valueIds: ids, updatedById: user.id },
          { transaction }
        );
      } else {
        await row.destroy({ transaction });
      }
    }
  }
}
