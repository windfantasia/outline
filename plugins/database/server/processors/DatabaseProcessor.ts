import { Op } from "sequelize";
import { Document, DocumentPropertyValue } from "@server/models";
import BaseProcessor from "@server/queues/processors/BaseProcessor";
import type { DocumentMovedEvent, Event } from "@server/types";

/**
 * Keeps property values consistent with the collection their document is in.
 */
export default class DatabaseProcessor extends BaseProcessor {
  static applicableEvents: Event["name"][] = ["documents.move"];

  async perform(event: Event) {
    switch (event.name) {
      case "documents.move":
        return this.documentMoved(event);
      default:
    }
  }

  /**
   * Properties belong to a collection, so the values a document held in its
   * previous collection do not apply once it is moved to another. They are
   * removed for the moved document and the child documents moved with it.
   *
   * @param event the event of the move.
   */
  private async documentMoved(event: DocumentMovedEvent) {
    const documentIds = [
      ...new Set([event.documentId, ...(event.data?.documentIds ?? [])]),
    ];

    const documents = await Document.unsafeFindAll({
      attributes: ["id", "collectionId"],
      where: { id: documentIds, teamId: event.teamId },
      scope: null,
      paranoid: false,
    });

    for (const document of documents) {
      await DocumentPropertyValue.destroy({
        where: {
          documentId: document.id,
          ...(document.collectionId
            ? { collectionId: { [Op.ne]: document.collectionId } }
            : {}),
        },
      });
    }
  }
}
