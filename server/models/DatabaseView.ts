import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BelongsTo,
  Column,
  DataType,
  Default,
  ForeignKey,
  IsIn,
  Table,
} from "sequelize-typescript";
import { DatabaseViewType, type DatabaseViewConfig } from "@shared/types";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import Database from "./Database";
import Team from "./Team";
import User from "./User";
import ParanoidModel from "./base/ParanoidModel";
import Length from "./validators/Length";

/**
 * A saved view of a database: a layout together with the filters,
 * sorts and displayed properties it applies to the rows.
 */
@Table({ tableName: "database_views", modelName: "database_view" })
class DatabaseView extends ParanoidModel<
  InferAttributes<DatabaseView>,
  Partial<InferCreationAttributes<DatabaseView>>
> {
  static eventNamespace = "database_views";

  @Length({
    min: 1,
    max: DatabaseValidation.maxNameLength,
    msg: `name must be between 1 and ${DatabaseValidation.maxNameLength} characters`,
  })
  @Column(DataType.STRING)
  name: string;

  @IsIn([Object.values(DatabaseViewType)])
  @Column(DataType.STRING)
  type: DatabaseViewType;

  @Default({})
  @Column(DataType.JSONB)
  config: DatabaseViewConfig;

  /** The fractional index that orders the view among the database tabs. */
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

export default DatabaseView;
