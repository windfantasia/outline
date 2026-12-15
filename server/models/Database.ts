import type { InferAttributes, InferCreationAttributes } from "sequelize";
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

  get modelId() {
    return this.documentId;
  }
}

export default Database;
