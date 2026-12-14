import { Op } from "sequelize";
import { DatabasePropertyType } from "@shared/types";
import {
  DatabasePropertyHelper,
  type NormalizedPropertyValue,
} from "@shared/utils/DatabasePropertyHelper";
import { ValidationError } from "@server/errors";
import {
  DatabaseProperty,
  DocumentPropertyValue,
  Event,
  User,
  type Document,
} from "@server/models";
import { sequelize } from "@server/storage/database";
import { LockHelper } from "@server/storage/LockHelper";
import type { Context } from "@server/types";

type Props = {
  /** The document to write values on. It must belong to a collection. */
  document: Document;
  /** The values to write by property id, where null clears the value. */
  values: Record<string, unknown>;
};

/**
 * Writes the values a document holds for properties of its collection. Each
 * value is validated against its property, a null or empty value removes the
 * stored value. A single documents.properties_update event is recorded for
 * the write. Must be called within a transaction.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param props the document and the values to write.
 * @returns the values that are stored after the write, for the written properties.
 * @throws ValidationError if a property does not exist or a value is not valid.
 */
export default async function propertyValuesWriter(
  ctx: Context,
  { document, values }: Props
): Promise<DocumentPropertyValue[]> {
  const { user } = ctx.auth;
  const { transaction } = ctx;
  const propertyIds = Object.keys(values);
  const collectionId = document.collectionId;

  if (!propertyIds.length) {
    return [];
  }
  if (!collectionId) {
    throw ValidationError(
      "Properties can only be set on a document in a collection"
    );
  }

  const properties = await DatabaseProperty.findAll({
    where: { id: propertyIds, collectionId },
    transaction,
  });
  const propertiesById = new Map(properties.map((p) => [p.id, p]));

  const normalized = new Map<string, NormalizedPropertyValue | null>();
  const personIds = new Set<string>();

  for (const propertyId of propertyIds) {
    const property = propertiesById.get(propertyId);
    if (!property) {
      throw ValidationError(
        `Property ${propertyId} does not exist on the collection`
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

  // Serializes writes to the document, otherwise two requests can both find
  // no value for a property and insert one each.
  await LockHelper.acquire(
    sequelize,
    `document-properties:${document.id}`,
    transaction
  );

  const existing = await DocumentPropertyValue.findAll({
    where: { documentId: document.id, propertyId: propertyIds },
    transaction,
  });
  const existingByProperty = new Map(existing.map((v) => [v.propertyId, v]));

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
            collectionId,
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

  await Event.createFromContext(ctx, {
    name: "documents.properties_update",
    modelId: document.id,
    documentId: document.id,
    collectionId,
    data: { propertyIds },
  });

  return stored;
}
