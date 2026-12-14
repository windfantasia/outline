import { Op, QueryTypes } from "sequelize";
import { Document, DocumentPropertyValue } from "@server/models";
import BaseProcessor from "@server/queues/processors/BaseProcessor";
import { sequelize } from "@server/storage/database";
import type { DocumentMovedEvent, Event } from "@server/types";

/**
 * Keeps property values consistent with the collection their document is in
 * and with the documents that exist.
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
        return this.removeFromRelations(event.documentId, event.teamId);
      default:
    }
  }

  /**
   * Properties belong to a collection, so the values a document held in its
   * previous collection do not apply once it is moved to another. They are
   * removed for the moved document and the child documents moved with it. The
   * moved documents are also removed from the relation values that refer to
   * the collection they left, as a relation can only refer to documents of
   * its target collection. This includes the paired values of two-way
   * relations, as the pair of a relation refers to the collection the
   * document was in.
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
      await this.removeFromRelations(
        document.id,
        event.teamId,
        document.collectionId
      );
    }
  }

  /**
   * Removes a document from the values of relation properties that refer to
   * it, and deletes the values that are left empty. A document that is
   * restored from the trash does not get its relations back.
   *
   * @param documentId the document to remove.
   * @param teamId the team of the document.
   * @param currentCollectionId when set, only values of relations that refer
   * to another collection are changed, which is used when the document has
   * moved to this collection.
   */
  private async removeFromRelations(
    documentId: string,
    teamId: string,
    currentCollectionId?: string | null
  ) {
    const collectionCondition = currentCollectionId
      ? `AND COALESCE("p"."options"->>'relationCollectionId', "p"."collectionId"::text) != :currentCollectionId`
      : "";
    const replacements = {
      documentId,
      teamId,
      currentCollectionId: currentCollectionId ?? null,
    };

    await sequelize.transaction(async (transaction) => {
      await sequelize.query(
        `UPDATE "document_property_values" AS "v"
        SET
          "valueIds" = array_remove("v"."valueIds", :documentId::uuid),
          "value" = to_jsonb(array_remove("v"."valueIds", :documentId::uuid)),
          "updatedAt" = now()
        FROM "database_properties" AS "p"
        WHERE "p"."id" = "v"."propertyId"
          AND "p"."type" = 'relation'
          AND "v"."teamId" = :teamId
          AND "v"."valueIds" @> ARRAY[:documentId]::uuid[]
          ${collectionCondition}`,
        { replacements, type: QueryTypes.UPDATE, transaction }
      );

      await sequelize.query(
        `DELETE FROM "document_property_values" AS "v"
        USING "database_properties" AS "p"
        WHERE "p"."id" = "v"."propertyId"
          AND "p"."type" = 'relation'
          AND "v"."teamId" = :teamId
          AND cardinality("v"."valueIds") = 0
          ${collectionCondition}`,
        { replacements, type: QueryTypes.DELETE, transaction }
      );
    });
  }
}
