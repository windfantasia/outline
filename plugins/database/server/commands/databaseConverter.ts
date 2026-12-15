import type { Node } from "prosemirror-model";
import { toError } from "@shared/utils/error";
import documentCreator, {
  authorizeDocumentCreate,
} from "@server/commands/documentCreator";
import { NotFoundError, ValidationError } from "@server/errors";
import Logger from "@server/logging/Logger";
import { Attachment, Comment, Database, Document } from "@server/models";
import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import { ProsemirrorHelper } from "@server/models/helpers/ProsemirrorHelper";
import { authorize } from "@server/policies";
import { afterCommit } from "@server/storage/transaction";
import type { Context } from "@server/types";
import { CacheHelper } from "@server/utils/CacheHelper";
import { RedisPrefixHelper } from "@server/utils/RedisPrefixHelper";
import databaseInitializer from "./databaseInitializer";
import rowDatabaseReconciler from "./rowDatabaseReconciler";

type Props = {
  /** The id of the document to turn into a database. */
  documentId: string;
};

/** The result of turning a document into a database. */
export type ConvertedDatabase = {
  /** The document, which is now the document of the database. */
  document: Document;
  /** The row the body of the document moved to, null when it had no body. */
  rowDocumentId: string | null;
};

/**
 * Whether a document has content other than empty paragraphs.
 *
 * @param node the document.
 * @returns true if the document has content.
 */
function hasContent(node: Node): boolean {
  let found = false;
  node.forEach((child) => {
    if (child.type.name !== "paragraph" || child.content.size > 0) {
      found = true;
    }
  });
  return found;
}

/**
 * Turns a published document of a collection into a database with a table
 * view. The documents under it become its rows. A database has no body, so
 * the body moves to a new row with the same title, placed first, together
 * with the comments and the attachments of the document. The body of the
 * document is then emptied, and its collaborative state is replaced with a
 * new generation so that open editors connect again rather than saving the
 * previous body back. Values the documents under it held for properties of
 * another database are removed, as they are now rows of this database. Must
 * be called within a transaction.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param props the document to turn into a database.
 * @returns the document and the row the body moved to.
 * @throws AuthorizationError if the user cannot update the document.
 * @throws NotFoundError if the document does not exist.
 * @throws ValidationError if the document cannot become a database.
 */
export default async function databaseConverter(
  ctx: Context,
  { documentId }: Props
): Promise<ConvertedDatabase> {
  const { user } = ctx.auth;
  const { transaction } = ctx;

  const found = await Document.findByPkWithCtx(ctx, documentId);
  authorize(user, "update", found);

  // The document is locked before it is read again, so that a save of the
  // collaboration server or another update cannot change the body in between.
  await Document.unscoped().findOne({
    attributes: ["id"],
    where: { id: found.id, teamId: user.teamId },
    lock: transaction.LOCK.NO_KEY_UPDATE,
    paranoid: false,
    transaction,
  });
  const document = await Document.findByPkWithCtx(ctx, found.id);
  if (!document) {
    throw NotFoundError("Document not found");
  }
  authorize(user, "update", document);

  if (document.template) {
    throw ValidationError("A template cannot be turned into a database");
  }
  if (!document.isActive) {
    throw ValidationError(
      "An archived or deleted document cannot be turned into a database"
    );
  }
  if (!document.collectionId || document.isDraft) {
    throw ValidationError(
      "Only a published document of a collection can be turned into a database"
    );
  }
  if (
    await Database.count({
      where: { documentId: document.id, teamId: document.teamId },
      transaction,
    })
  ) {
    throw ValidationError("The document is already a database");
  }

  const body = DocumentHelper.toProsemirror(document);
  const keepBody = hasContent(body);
  const { collection } = keepBody
    ? await authorizeDocumentCreate(ctx, { parentDocumentId: document.id })
    : { collection: undefined };
  if (keepBody && collection?.id !== document.collectionId) {
    throw ValidationError("The document must be in a collection");
  }

  await databaseInitializer(ctx, { document });

  let rowDocumentId: string | null = null;
  if (keepBody) {
    const row = await documentCreator(ctx, {
      title: document.title,
      content: body.toJSON(),
      publish: true,
      index: 0,
      collectionId: document.collectionId,
      parentDocumentId: document.id,
    });
    rowDocumentId = row.id;

    // The comment marks of the body keep their ids, so the comments follow
    // the body, with those that are not anchored to a mark.
    await Comment.update(
      { documentId: row.id },
      { where: { documentId: document.id }, paranoid: false, transaction }
    );

    // The body refers to the attachments by id, which stay readable through
    // the row, and are deleted with the row rather than with the database.
    await Attachment.update(
      { documentId: row.id },
      {
        where: { documentId: document.id, teamId: document.teamId },
        transaction,
      }
    );

    await afterCommit(transaction, async () => {
      try {
        await Promise.all(
          [document.id, row.id].map((id) =>
            CacheHelper.removeData(
              RedisPrefixHelper.getCounterCacheKey(
                "Document",
                "unresolvedComments",
                id
              )
            )
          )
        );
      } catch (err) {
        Logger.error("Unable to clear comment counts", toError(err), {
          documentId: document.id,
        });
      }
    });
  }

  // A new generation of the state closes the collaboration rooms of the
  // previous body when the server is notified after the commit, and a room
  // of the previous generation cannot save its state over the empty body.
  const content = ProsemirrorHelper.toProsemirror("").toJSON();
  document.content = content;
  document.text = "";
  document.state = ProsemirrorHelper.flatten(content);
  document.stateGeneration = document.stateGeneration + 1;
  document.fullWidth = true;
  document.lastModifiedById = user.id;
  document.updatedBy = user;
  await document.saveWithCtx(ctx);

  await rowDatabaseReconciler({
    documentIds: [document.id],
    teamId: document.teamId,
    actorId: user.id,
    transaction,
  });

  return { document, rowDocumentId };
}
