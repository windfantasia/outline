import BaseProcessor from "@server/queues/processors/BaseProcessor";
import { sequelize } from "@server/storage/database";
import type { DocumentMovedEvent, Event } from "@server/types";
import rowDatabaseReconciler, {
  removeFromRelations,
} from "../commands/rowDatabaseReconciler";

/**
 * Keeps property values consistent with the database their document is a row
 * of and with the documents that exist.
 */
export default class DatabaseProcessor extends BaseProcessor {
  static applicableEvents: Event["name"][] = [
    "documents.move",
    "documents.delete",
    "documents.permanent_delete",
  ];

  async perform(event: Event) {
    switch (event.name) {
      case "documents.move":
        return this.documentMoved(event);
      case "documents.delete":
      case "documents.permanent_delete":
        return sequelize.transaction((transaction) =>
          removeFromRelations([event.documentId], event.teamId, transaction)
        );
      default:
    }
  }

  /**
   * Properties belong to a database, so the values a row held in its previous
   * database do not apply once it is moved out of it. For the moved document
   * and the documents under it whose database changed, which includes moving
   * out of any database, a value is copied to the property of the new
   * database with the same name and type, and the values of the previous
   * database are removed. Moving a database document does not change the
   * database of its rows, so their values are kept. The moved documents are
   * also removed from the relation values that refer to another database than
   * the one they are in now, as a relation can only refer to rows of its
   * target database. This includes the paired values of two-way relations.
   *
   * @param event the event of the move.
   */
  private async documentMoved(event: DocumentMovedEvent) {
    // The documents under the moved document are listed in the event only
    // when it moved to another collection, they are read by the reconciler.
    await sequelize.transaction((transaction) =>
      rowDatabaseReconciler({
        documentIds: [
          ...new Set([event.documentId, ...(event.data?.documentIds ?? [])]),
        ],
        teamId: event.teamId,
        actorId: event.actorId ?? null,
        transaction,
      })
    );
  }
}
