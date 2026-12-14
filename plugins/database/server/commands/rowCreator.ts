import { DatabasePropertyType } from "@shared/types";
import documentCreator from "@server/commands/documentCreator";
import {
  DatabaseProperty,
  DocumentPropertyValue,
  type Collection,
  type Document,
  type Template,
} from "@server/models";
import type { Context } from "@server/types";
import propertyValuesWriter from "./propertyValuesWriter";
import { assignUniqueIds } from "./uniqueIdAssigner";

type Props = {
  /** The collection of the database. The caller has authorized the user. */
  collection: Collection;
  /** The title of the row, taken from the template when omitted. */
  title?: string;
  /** The icon of the row, if any. */
  icon?: string | null;
  /** The document that the row is nested under, if any. */
  parentDocumentId?: string;
  /** The values to write by property id. */
  values?: Record<string, unknown>;
  /** The document template to take the body of the row from, if any. */
  template?: Template | null;
  /**
   * Whether the row is given the next number of the unique id properties.
   * A caller that creates many rows can turn this off and call
   * assignRowNumbers once afterwards. Defaults to true.
   */
  assignNumbers?: boolean;
};

/** A row that was created, and the values that are stored for it. */
export type CreatedRow = {
  /** The document that holds the row. */
  document: Document;
  /** The values stored for the row, including its unique ids. */
  values: DocumentPropertyValue[];
};

/**
 * Gives every row of the collection that has no number the next number of the
 * unique id properties of the collection.
 *
 * @param ctx the context with the transaction.
 * @param collection the collection of the database.
 * @returns the unique id properties of the collection.
 */
export async function assignRowNumbers(ctx: Context, collection: Collection) {
  const idProperties = await DatabaseProperty.findAll({
    where: { collectionId: collection.id, type: DatabasePropertyType.UniqueId },
    transaction: ctx.transaction,
  });
  if (idProperties.length) {
    await assignUniqueIds(collection.id, idProperties, ctx.transaction);
  }
  return idProperties;
}

/**
 * Creates a row of a database: a published document in the collection with
 * its property values. Shared by the routes that create rows. Must be called
 * within a transaction, and the caller must have authorized the user to
 * create documents in the collection.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param props the collection and the content of the row.
 * @returns the document and the values stored for it.
 * @throws ValidationError if a value is not valid.
 */
export default async function rowCreator(
  ctx: Context,
  {
    collection,
    title,
    icon,
    parentDocumentId,
    values,
    template,
    assignNumbers = true,
  }: Props
): Promise<CreatedRow> {
  // Rows are published immediately so that they are visible to everyone
  // viewing the database, a draft would only be visible to its author.
  const document = await documentCreator(ctx, {
    title,
    icon,
    text: "",
    template,
    publish: true,
    collectionId: collection.id,
    parentDocumentId,
  });
  document.collection = collection;

  const stored = await propertyValuesWriter(ctx, {
    document,
    values: values ?? {},
  });

  // The new row gets the next number of the unique id property.
  if (assignNumbers) {
    const idProperties = await assignRowNumbers(ctx, collection);
    if (idProperties.length) {
      stored.push(
        ...(await DocumentPropertyValue.findAll({
          where: {
            documentId: document.id,
            propertyId: idProperties.map((property) => property.id),
          },
          transaction: ctx.transaction,
        }))
      );
    }
  }

  return { document, values: stored };
}
