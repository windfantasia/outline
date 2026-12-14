import type { Transaction } from "sequelize";
import { QueryTypes } from "sequelize";
import { DatabasePropertyType } from "@shared/types";
import type { DatabaseProperty } from "@server/models";
import { sequelize } from "@server/storage/database";
import { LockHelper } from "@server/storage/LockHelper";

/** Documents of the collection that hold a row of the database. */
const rowsWithoutValue = `
  FROM "documents" AS "d"
  WHERE "d"."collectionId" = :collectionId
    AND "d"."deletedAt" IS NULL
    AND "d"."template" = false
    AND NOT EXISTS (
      SELECT 1 FROM "document_property_values" AS "v"
      WHERE "v"."documentId" = "d"."id" AND "v"."propertyId" = :propertyId
    )`;

/**
 * Gives a number to every row of a collection that has none, for each unique
 * id property of the collection. Numbers continue after the highest number
 * stored for the property, in the order the documents were created. Documents
 * in the trash and templates are not numbered, drafts and archived documents
 * are.
 *
 * @param collectionId the collection to number rows of.
 * @param properties the properties of the collection, other types are skipped.
 * @param existingTransaction the transaction to run in, when the caller needs
 * to number documents it has not committed yet. A transaction is opened when
 * omitted.
 */
export async function assignUniqueIds(
  collectionId: string,
  properties: DatabaseProperty[],
  existingTransaction?: Transaction | null
): Promise<void> {
  const propertyIds = properties
    .filter((property) => property.type === DatabasePropertyType.UniqueId)
    .map((property) => property.id)
    .sort();

  for (const propertyId of propertyIds) {
    const replacements = { collectionId, propertyId };

    // Most requests find nothing to number, which is checked without a lock.
    const pending = await sequelize.query(
      `SELECT 1 AS "pending" ${rowsWithoutValue} LIMIT 1`,
      {
        replacements,
        type: QueryTypes.SELECT,
        transaction: existingTransaction ?? undefined,
      }
    );
    if (!pending.length) {
      continue;
    }

    const assign = async (transaction: Transaction) => {
      await LockHelper.acquire(
        sequelize,
        `database-unique-id:${propertyId}`,
        transaction
      );

      // Documents are read again after the lock is held, another request may
      // have numbered them while this one waited.
      await sequelize.query(
        `INSERT INTO "document_property_values"
          ("id", "teamId", "collectionId", "documentId", "propertyId",
           "value", "valueNumber", "createdAt", "updatedAt")
        SELECT
          uuid_generate_v4(), "n"."teamId", "n"."collectionId", "n"."id",
          :propertyId, to_jsonb("n"."number"), "n"."number", now(), now()
        FROM (
          SELECT
            "d"."id", "d"."teamId", "d"."collectionId",
            (
              (
                SELECT COALESCE(MAX("m"."valueNumber"), 0)
                FROM "document_property_values" AS "m"
                WHERE "m"."propertyId" = :propertyId
              ) + row_number() OVER (ORDER BY "d"."createdAt", "d"."id")
            )::double precision AS "number"
          ${rowsWithoutValue}
        ) AS "n"
        ON CONFLICT DO NOTHING`,
        { replacements, type: QueryTypes.INSERT, transaction }
      );
    };

    if (existingTransaction) {
      await assign(existingTransaction);
    } else {
      await sequelize.transaction(assign);
    }
  }
}
