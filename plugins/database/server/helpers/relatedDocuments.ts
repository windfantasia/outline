import type { DatabaseRelatedDocument } from "@shared/types";
import { Document } from "@server/models";
import type { Context } from "@server/types";

/**
 * Loads the documents that relation values refer to, to display them. Only
 * documents the user can read are returned, so a relation to a document the
 * user cannot read, or that was deleted, is left out without a trace.
 *
 * @param ctx the context with the user the documents are loaded for.
 * @param documentIds the ids of the documents to load.
 * @returns the documents the user can read, in no particular order.
 */
export async function loadRelatedDocuments(
  ctx: Context,
  documentIds: Iterable<string>
): Promise<DatabaseRelatedDocument[]> {
  const ids = [...new Set(documentIds)];
  if (!ids.length) {
    return [];
  }

  const documents = await Document.findAllWithCtx(ctx, {
    attributes: ["id", "title", "icon", "color", "collectionId", "urlId"],
    where: { id: ids, teamId: ctx.auth.user.teamId, template: false },
    includeViews: false,
  });

  return documents.flatMap((document) =>
    document.collectionId
      ? [
          {
            id: document.id,
            title: document.title,
            icon: document.icon,
            color: document.color,
            collectionId: document.collectionId,
            path: document.path,
          },
        ]
      : []
  );
}
