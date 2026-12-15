import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Table,
} from "sequelize-typescript";
import type { DatabasePropertyValue } from "@shared/types";
import Database from "./Database";
import DatabaseProperty from "./DatabaseProperty";
import Document from "./Document";
import Team from "./Team";
import User from "./User";
import IdModel from "./base/IdModel";

/**
 * The value a document holds for a database property. The raw value is kept
 * in `value`, and copied to one typed column so that rows can be filtered and
 * sorted with an index.
 */
@Table({
  tableName: "document_property_values",
  modelName: "document_property_value",
})
class DocumentPropertyValue extends IdModel<
  InferAttributes<DocumentPropertyValue>,
  Partial<InferCreationAttributes<DocumentPropertyValue>>
> {
  /** The value as it was validated, in the format of the property type. */
  @Column(DataType.JSONB)
  value: DatabasePropertyValue;

  /** Copy of a text or url value. */
  @Column(DataType.TEXT)
  valueText: string | null;

  /** Copy of a number value. */
  @Column(DataType.DOUBLE)
  valueNumber: number | null;

  /** Copy of a checkbox value. */
  @Column(DataType.BOOLEAN)
  valueBoolean: boolean | null;

  /** Start of a date value. A day without a time is stored at UTC midnight. */
  @Column(DataType.DATE)
  valueDateStart: Date | null;

  /** End of a date value, inclusive. Equal to the start for a single date. */
  @Column(DataType.DATE)
  valueDateEnd: Date | null;

  /** Choice ids of a select value, or user ids of a person value. */
  @Column(DataType.ARRAY(DataType.UUID))
  valueIds: string[] | null;

  // associations

  @BelongsTo(() => Document, "documentId")
  document: Document;

  @ForeignKey(() => Document)
  @Column(DataType.UUID)
  documentId: string;

  @BelongsTo(() => DatabaseProperty, "propertyId")
  property: DatabaseProperty;

  @ForeignKey(() => DatabaseProperty)
  @Column(DataType.UUID)
  propertyId: string;

  /** The database the record belongs to, which is the id of its document. */
  @BelongsTo(() => Database, "databaseId")
  database: Database;

  @ForeignKey(() => Database)
  @Column(DataType.UUID)
  databaseId: string;

  @BelongsTo(() => Team, "teamId")
  team: Team;

  @ForeignKey(() => Team)
  @Column(DataType.UUID)
  teamId: string;

  @BelongsTo(() => User, "updatedById")
  updatedBy: User | null;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  updatedById: string | null;
}

export default DocumentPropertyValue;
