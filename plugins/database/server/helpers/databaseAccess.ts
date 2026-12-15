import { NotFoundError } from "@server/errors";
import { Database, Document } from "@server/models";
import { authorize } from "@server/policies";
import type { Context } from "@server/types";

/**
 * Loads the document of a database and checks that the user may act on it.
 * The permissions of a database are those of its document: reading the
 * document allows reading the rows, properties and views, and updating it
 * allows changing the properties, views and row templates.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param databaseId the id of the database, which is the id of its document.
 * @param action the action on the document that is required.
 * @returns the document of the database.
 * @throws AuthorizationError if the user cannot act on the document.
 * @throws NotFoundError if the document is not a database.
 */
export async function loadDatabase(
  ctx: Context,
  databaseId: string,
  action: "read" | "update"
): Promise<Document> {
  const { user } = ctx.auth;
  const document = await Document.findByPkWithCtx(ctx, databaseId);
  authorize(user, action, document);

  const database = await Database.findOne({
    attributes: ["documentId"],
    where: { documentId: document.id, teamId: user.teamId },
    transaction: ctx.transaction,
  });
  if (!database) {
    throw NotFoundError("Database not found");
  }
  return document;
}
