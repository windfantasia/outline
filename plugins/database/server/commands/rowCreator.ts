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
  /** The id to give the document, generated when omitted. */
  id?: string;
  /** The database the row belongs to. */
  databaseId: string;
  /**
   * The collection of the database document, which the row is created in.
   * The caller has authorized the user to create documents there.
   */
  collection: Collection;
  /** The title of the row, taken from the template when omitted. */
  title?: string;
  /** The icon of the row, if any. */
  icon?: string | null;
  /**
   * The document that the row is nested under: the database document, or a
   * row of the database for a sub item. The caller has checked that it is.
   */
  parentDocumentId: string;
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
  /**
   * The automation that creates the row, recorded on the events of the row,
   * if any.
   */
  source?: { automationId: string };
};

/** A row that was created, and the values that are stored for it. */
export type CreatedRow = {
  /** The document that holds the row. */
  document: Document;
  /** The values stored for the row, including its unique ids. */
  values: DocumentPropertyValue[];
};

/**
 * Gives every row of the database that has no number the next number of the
 * unique id properties of the database.
 *
 * @param ctx the context with the transaction.
 * @param databaseId the database to number the rows of.
 * @returns the unique id properties of the database.
 */
export async function assignRowNumbers(ctx: Context, databaseId: string) {
  const idProperties = await DatabaseProperty.findAll({
    where: { databaseId, type: DatabasePropertyType.UniqueId },
    transaction: ctx.transaction,
  });
  if (idProperties.length) {
    await assignUniqueIds(databaseId, idProperties, ctx.transaction);
  }
  return idProperties;
}

/**
 * Creates a row of a database: a published document nested under the
 * database document, or under one of its rows, with its property values.
 * Shared by the routes that create rows. Must be called within a transaction,
 * and the caller must have authorized the user to create the document.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param props the database and the content of the row.
 * @returns the document and the values stored for it.
 * @throws ValidationError if a value is not valid.
 */
export default async function rowCreator(
  ctx: Context,
  {
    id,
    databaseId,
    collection,
    title,
    icon,
    parentDocumentId,
    values,
    template,
    assignNumbers = true,
    source,
  }: Props
): Promise<CreatedRow> {
  // Rows are published immediately so that they are visible to everyone
  // viewing the database, a draft would only be visible to its author.
  const document = await documentCreator(ctx, {
    id,
    title,
    icon,
    text: "",
    template,
    publish: true,
    collectionId: collection.id,
    parentDocumentId,
    eventData: source ? { automationId: source.automationId } : undefined,
  });
  document.collection = collection;

  const stored = await propertyValuesWriter(ctx, {
    document,
    values: values ?? {},
    source,
  });

  // The new row gets the next number of the unique id property.
  if (assignNumbers) {
    const idProperties = await assignRowNumbers(ctx, databaseId);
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
