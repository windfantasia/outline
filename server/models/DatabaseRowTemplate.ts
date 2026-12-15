import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BelongsTo,
  Column,
  DataType,
  Default,
  ForeignKey,
  Table,
} from "sequelize-typescript";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import Database from "./Database";
import Team from "./Team";
import User from "./User";
import IdModel from "./base/IdModel";
import Length from "./validators/Length";

/**
 * A template for new rows of a database: the title, icon and
 * property values that a new row starts with, and optionally an Outline
 * document template to take the body of the row from.
 */
@Table({
  tableName: "database_row_templates",
  modelName: "database_row_template",
})
class DatabaseRowTemplate extends IdModel<
  InferAttributes<DatabaseRowTemplate>,
  Partial<InferCreationAttributes<DatabaseRowTemplate>>
> {
  static eventNamespace = "database_row_templates";

  @Length({
    min: 1,
    max: DatabaseValidation.maxNameLength,
    msg: `name must be between 1 and ${DatabaseValidation.maxNameLength} characters`,
  })
  @Column(DataType.STRING)
  name: string;

  /** The title given to rows created from the template, if any. */
  @Column(DataType.STRING)
  title: string | null;

  /** The icon given to rows created from the template, if any. */
  @Column(DataType.STRING)
  icon: string | null;

  /** The property values by property id. */
  @Default({})
  @Column(DataType.JSONB)
  values: Record<string, unknown>;

  /** The Outline document template used as the body of new rows, if any. */
  @Column(DataType.UUID)
  templateId: string | null;

  /** Whether new rows are created from this template by default. */
  @Default(false)
  @Column(DataType.BOOLEAN)
  isDefault: boolean;

  /** The fractional index that orders the template in the list. */
  @Length({
    max: 256,
    msg: `index must be 256 characters or less`,
  })
  @Column(DataType.STRING)
  index: string | null;

  // associations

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

  @BelongsTo(() => User, "createdById")
  createdBy: User | null;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  createdById: string | null;
}

export default DatabaseRowTemplate;
