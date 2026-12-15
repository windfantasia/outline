import { Op, QueryTypes } from "sequelize";
import { DocumentPropertyValue } from "@server/models";
import BaseProcessor from "@server/queues/processors/BaseProcessor";
import { sequelize } from "@server/storage/database";
import type { DocumentMovedEvent, Event } from "@server/types";
import { databaseIdsOf } from "../helpers/databaseScope";

/** The relation ids of a value without the removed documents, in order. */
const keptIds = `ARRAY(
  SELECT "e"."id"
  FROM unnest("v"."valueIds") WITH ORDINALITY AS "e"("id", "position")
  WHERE NOT ("e"."id" = ANY(ARRAY[:documentIds]::uuid[]))
  ORDER BY "e"."position"
)`;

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
        return this.removeFromRelations([event.documentId], event.teamId);
      default:
    }
  }

  /**
   * Properties belong to a database, so the values a row held in its previous
   * database do not apply once it is moved out of it. They are removed for
   * the moved document and the documents under it whose database changed,
   * which includes moving out of any database. Moving a database document
   * does not change the database of its rows, so their values are kept. The
   * moved documents are also removed from the relation values that refer to
   * another database than the one they are in now, as a relation can only
   * refer to rows of its target database. This includes the paired values of
   * two-way relations.
   *
   * @param event the event of the move.
   */
  private async documentMoved(event: DocumentMovedEvent) {
    // The documents under the moved document are listed in the event only
    // when it moved to another collection, so they are read here.
    const rows = await sequelize.query<{ id: string }>(
      `WITH RECURSIVE "tree" AS (
        SELECT "d"."id" FROM "documents" AS "d"
        WHERE "d"."id" IN (:documentIds) AND "d"."teamId" = :teamId
        UNION
        SELECT "c"."id" FROM "documents" AS "c"
        JOIN "tree" AS "t" ON "c"."parentDocumentId" = "t"."id"
      )
      SELECT "id" FROM "tree"`,
      {
        replacements: {
          documentIds: [
            ...new Set([event.documentId, ...(event.data?.documentIds ?? [])]),
          ],
          teamId: event.teamId,
        },
        type: QueryTypes.SELECT,
      }
    );

    const databases = await databaseIdsOf(rows.map((row) => row.id));
    const byDatabase = new Map<string | null, string[]>();
    for (const [documentId, databaseId] of databases) {
      byDatabase.set(databaseId, [
        ...(byDatabase.get(databaseId) ?? []),
        documentId,
      ]);
    }

    for (const [databaseId, documentIds] of byDatabase) {
      await DocumentPropertyValue.destroy({
        where: {
          documentId: documentIds,
          ...(databaseId ? { databaseId: { [Op.ne]: databaseId } } : {}),
        },
      });
      await this.removeFromRelations(documentIds, event.teamId, databaseId);
    }
  }

  /**
   * Removes documents from the values of relation properties that refer to
   * them, and deletes the values that are left empty. A document that is
   * restored from the trash does not get its relations back.
   *
   * @param documentIds the documents to remove.
   * @param teamId the team of the documents.
   * @param currentDatabaseId when given, only values of relations that refer
   * to a database other than this one are changed, which is used when the
   * documents have moved. Null when the documents are not rows of a database
   * anymore, which changes the values of all relations.
   */
  private async removeFromRelations(
    documentIds: string[],
    teamId: string,
    currentDatabaseId?: string | null
  ) {
    if (!documentIds.length) {
      return;
    }
    const databaseCondition = currentDatabaseId
      ? `AND COALESCE("p"."options"->>'relationDatabaseId', "p"."databaseId"::text) != :currentDatabaseId`
      : "";
    const replacements = {
      documentIds,
      teamId,
      currentDatabaseId: currentDatabaseId ?? null,
    };

    await sequelize.transaction(async (transaction) => {
      await sequelize.query(
        `UPDATE "document_property_values" AS "v"
        SET
          "valueIds" = ${keptIds},
          "value" = to_jsonb(${keptIds}),
          "updatedAt" = now()
        FROM "database_properties" AS "p"
        WHERE "p"."id" = "v"."propertyId"
          AND "p"."type" = 'relation'
          AND "v"."teamId" = :teamId
          AND "v"."valueIds" && ARRAY[:documentIds]::uuid[]
          ${databaseCondition}`,
        { replacements, type: QueryTypes.UPDATE, transaction }
      );

      await sequelize.query(
        `DELETE FROM "document_property_values" AS "v"
        USING "database_properties" AS "p"
        WHERE "p"."id" = "v"."propertyId"
          AND "p"."type" = 'relation'
          AND "v"."teamId" = :teamId
          AND cardinality("v"."valueIds") = 0
          ${databaseCondition}`,
        { replacements, type: QueryTypes.DELETE, transaction }
      );
    });
  }
}
