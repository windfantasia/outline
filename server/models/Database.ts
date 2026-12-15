import {
  QueryTypes,
  type InferAttributes,
  type InferCreationAttributes,
} from "sequelize";
import {
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  ForeignKey,
  PrimaryKey,
  Table,
  UpdatedAt,
} from "sequelize-typescript";
import type { Context } from "@server/types";
import Document from "./Document";
import Team from "./Team";
import User from "./User";
import Model from "./base/Model";

/**
 * Marks a document as a database. The documents nested under it are its
 * rows, and the properties, views and row templates of the database belong to
 * it. The id of a database is the id of its document.
 */
@Table({ tableName: "databases", modelName: "database" })
class Database extends Model<
  InferAttributes<Database>,
  Partial<InferCreationAttributes<Database>>
> {
  static eventNamespace = "databases";

  @CreatedAt
  createdAt: Date;

  @UpdatedAt
  updatedAt: Date;

  // associations

  @BelongsTo(() => Document, "documentId")
  document: Document;

  /** The document that is the database, which is also the id of the database. */
  @PrimaryKey
  @ForeignKey(() => Document)
  @Column(DataType.UUID)
  documentId: string;

  @BelongsTo(() => Team, "teamId")
  team: Team;

  @ForeignKey(() => Team)
  @Column(DataType.UUID)
  teamId: string;

  @BelongsTo(() => User, "createdById")
  createdBy: User | null;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  createdById: string | null;

  /** A short plain text description of the database. */
  @Column(DataType.TEXT)
  description: string | null;

  get modelId() {
    return this.documentId;
  }

  /**
   * Restores the documents that were deleted together with a database, which
   * are its rows and the documents nested under them. Does nothing when the
   * document is not a database. Rows that were moved to the trash on their own
   * before stay there: deleting a document publishes an event for it, but not
   * for the documents that are deleted because they are nested under it.
   *
   * @param ctx the context with the transaction.
   * @param document the document, before it is restored itself.
   * @param collectionId the collection the document is restored to.
   */
  static async restoreNestedDocuments(
    ctx: Context,
    document: Document,
    collectionId: string
  ): Promise<void> {
    const { transaction } = ctx;
    const isDatabase = await this.count({
      where: { documentId: document.id },
      transaction,
    });
    if (!isDatabase) {
      return;
    }

    const deletedWithParent = `"c"."deletedAt" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "events" AS "e"
      WHERE "e"."documentId" = "c"."id"
        AND "e"."name" = 'documents.delete'
        AND "e"."createdAt" >= "c"."deletedAt"
    )`;

    await this.sequelize!.query(
      `WITH RECURSIVE "nested" AS (
        SELECT "c"."id" FROM "documents" AS "c"
        WHERE "c"."parentDocumentId" = :documentId
          AND "c"."teamId" = :teamId
          AND ${deletedWithParent}
        UNION
        SELECT "c"."id" FROM "documents" AS "c"
        JOIN "nested" AS "n" ON "c"."parentDocumentId" = "n"."id"
        WHERE ${deletedWithParent}
      )
      UPDATE "documents"
      SET "deletedAt" = NULL, "deletedById" = NULL, "collectionId" = :collectionId
      WHERE "id" IN (SELECT "id" FROM "nested")`,
      {
        replacements: {
          documentId: document.id,
          teamId: document.teamId,
          collectionId,
        },
        type: QueryTypes.UPDATE,
        transaction,
      }
    );
  }
}

export default Database;
