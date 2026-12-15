import type { Transaction, WhereOptions } from "sequelize";
import { Op, QueryTypes, Sequelize } from "sequelize";
import type { Literal } from "sequelize/types/utils";
import { isUUID } from "validator";
import type { Document } from "@server/models";
import { sequelize } from "@server/storage/database";

/** Whether a document is a database, as an SQL condition on its id column. */
const isDatabase = (column: string) =>
  `EXISTS (SELECT 1 FROM "databases" AS "db" WHERE "db"."documentId" = ${column})`;

/**
 * The SQL that selects the ids of the rows of a database: the documents
 * nested under the database document, at any depth, that are not in the
 * trash. A database document nested under a row is not a row, and neither are
 * the documents under it, which are the rows of that database.
 *
 * @param databaseId an SQL expression for the id of the database, such as a
 * replacement or an escaped value. It must not hold untrusted text.
 * @returns the select statement, without enclosing parentheses.
 */
export function rowIdsSql(databaseId: string): string {
  return `WITH RECURSIVE "database_rows" AS (
    SELECT "rd"."id" FROM "documents" AS "rd"
    WHERE "rd"."parentDocumentId" = ${databaseId}
      AND "rd"."deletedAt" IS NULL
      AND NOT ${isDatabase(`"rd"."id"`)}
    UNION
    SELECT "rc"."id" FROM "documents" AS "rc"
    JOIN "database_rows" AS "rp" ON "rc"."parentDocumentId" = "rp"."id"
    WHERE "rc"."deletedAt" IS NULL
      AND NOT ${isDatabase(`"rc"."id"`)}
  )
  SELECT "id" FROM "database_rows"`;
}

/**
 * A fragment that selects the ids of the rows of a database, to be used as
 * the operand of an IN condition.
 *
 * @param databaseId the id of the database.
 * @returns the fragment, enclosed in parentheses.
 * @throws Error if the id is not a UUID.
 */
export function rowIdsLiteral(databaseId: string): Literal {
  if (!isUUID(databaseId)) {
    throw new Error("databaseId must be a UUID");
  }
  return Sequelize.literal(
    `(${rowIdsSql(`${sequelize.escape(databaseId)}::uuid`)})`
  );
}

/**
 * A condition on documents that matches the rows of a database.
 *
 * @param databaseId the id of the database.
 * @returns the condition on the id of the documents.
 */
export function rowsCondition(databaseId: string): WhereOptions<Document> {
  return { id: { [Op.in]: rowIdsLiteral(databaseId) } };
}

/**
 * Finds the database each document is a row of: the first database document
 * found going up from the parent of the document. A database document is not
 * a row itself, so it has no database unless it is found as an ancestor.
 *
 * @param documentIds the documents to find the database of.
 * @param transaction the transaction to read in, if any.
 * @returns the id of the database by document id, null when the document is
 * not a row of a database.
 */
export async function databaseIdsOf(
  documentIds: Iterable<string>,
  transaction?: Transaction | null
): Promise<Map<string, string | null>> {
  const ids = [...new Set(documentIds)];
  const result = new Map<string, string | null>(ids.map((id) => [id, null]));
  if (!ids.length) {
    return result;
  }

  // Each step moves to the parent until a database document is reached, the
  // depth guards against a cycle in the tree.
  const rows = await sequelize.query<{
    documentId: string;
    databaseId: string;
  }>(
    `WITH RECURSIVE "ancestors" AS (
      SELECT "d"."id" AS "documentId", "d"."parentDocumentId" AS "id", 1 AS "depth"
      FROM "documents" AS "d"
      WHERE "d"."id" IN (:ids) AND NOT ${isDatabase(`"d"."id"`)}
      UNION ALL
      SELECT "a"."documentId", "p"."parentDocumentId", "a"."depth" + 1
      FROM "ancestors" AS "a"
      JOIN "documents" AS "p" ON "p"."id" = "a"."id"
      WHERE NOT ${isDatabase(`"a"."id"`)} AND "a"."depth" < 1000
    )
    SELECT "a"."documentId", "a"."id" AS "databaseId"
    FROM "ancestors" AS "a"
    WHERE ${isDatabase(`"a"."id"`)}`,
    {
      replacements: { ids },
      type: QueryTypes.SELECT,
      transaction: transaction ?? undefined,
    }
  );
  for (const row of rows) {
    result.set(row.documentId, row.databaseId);
  }
  return result;
}

/**
 * Finds the database a document is a row of.
 *
 * @param documentId the document to find the database of.
 * @param transaction the transaction to read in, if any.
 * @returns the id of the database, or null when the document is not a row of
 * a database, which includes a database document itself.
 */
export async function databaseIdOf(
  documentId: string,
  transaction?: Transaction | null
): Promise<string | null> {
  return (
    (await databaseIdsOf([documentId], transaction)).get(documentId) ?? null
  );
}
