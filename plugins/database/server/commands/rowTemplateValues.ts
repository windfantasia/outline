import { DatabasePropertyType } from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { ValidationError } from "@server/errors";
import { DatabaseProperty, User } from "@server/models";
import type { Context } from "@server/types";

/**
 * Whether a property type can hold a value in a row template. Computed,
 * relation and file values depend on the row they are stored on.
 *
 * @param type the type of the property.
 * @returns true if values of the type can be stored in a template.
 */
export function isTemplatePropertyType(type: DatabasePropertyType): boolean {
  return (
    !DatabasePropertyHelper.isComputed(type) &&
    type !== DatabasePropertyType.Relation &&
    type !== DatabasePropertyType.File
  );
}

/**
 * Validates the property values of a row template with the same rules that
 * apply when the values are written to a row, without storing anything.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param collectionId the collection the template belongs to.
 * @param values the values by property id.
 * @throws ValidationError if a property does not belong to the collection,
 * cannot be used in a template, or a value is not valid.
 */
export async function validateTemplateValues(
  ctx: Context,
  collectionId: string,
  values: Record<string, unknown>
): Promise<void> {
  const propertyIds = Object.keys(values);
  if (!propertyIds.length) {
    return;
  }

  const properties = await DatabaseProperty.findAll({
    where: { id: propertyIds, collectionId },
    transaction: ctx.transaction,
  });
  const propertiesById = new Map(properties.map((p) => [p.id, p]));
  const personIds = new Set<string>();

  for (const propertyId of propertyIds) {
    const property = propertiesById.get(propertyId);
    if (!property) {
      throw ValidationError(
        `Property ${propertyId} does not exist on the collection`
      );
    }
    if (!isTemplatePropertyType(property.type)) {
      throw ValidationError(
        `${property.name}: This property cannot be set in a template`
      );
    }

    try {
      const value = DatabasePropertyHelper.normalize(
        property.type,
        property.options,
        values[propertyId]
      );
      if (value && property.type === DatabasePropertyType.Person) {
        value.valueIds?.forEach((id) => personIds.add(id));
      }
    } catch (err) {
      throw ValidationError(
        `${property.name}: ${err instanceof Error ? err.message : "Invalid value"}`
      );
    }
  }

  if (personIds.size) {
    const count = await User.count({
      where: { id: [...personIds], teamId: ctx.auth.user.teamId },
      transaction: ctx.transaction,
    });
    if (count !== personIds.size) {
      throw ValidationError("A person value refers to an unknown user");
    }
  }
}

/**
 * Narrows the values stored in a row template to those that can still be
 * applied to a new row: the property must still exist on the collection and
 * must not be a computed, relation or file property.
 *
 * @param ctx the context with the transaction.
 * @param collectionId the collection the template belongs to.
 * @param values the values stored in the template.
 * @returns the values that can be applied, by property id.
 */
export async function applicableTemplateValues(
  ctx: Context,
  collectionId: string,
  values: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const propertyIds = Object.keys(values);
  if (!propertyIds.length) {
    return {};
  }

  const properties = await DatabaseProperty.findAll({
    attributes: ["id", "type"],
    where: { id: propertyIds, collectionId },
    transaction: ctx.transaction,
  });

  return Object.fromEntries(
    properties
      .filter((property) => isTemplatePropertyType(property.type))
      .map((property) => [property.id, values[property.id]])
  );
}
