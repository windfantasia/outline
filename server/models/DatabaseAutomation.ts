import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BelongsTo,
  Column,
  DataType,
  Default,
  ForeignKey,
  Table,
} from "sequelize-typescript";
import {
  DatabaseFeatureValidation,
  type DatabaseAction,
  type DatabaseAutomationTrigger,
} from "@shared/types";
import Database from "./Database";
import Team from "./Team";
import User from "./User";
import IdModel from "./base/IdModel";
import Length from "./validators/Length";

/**
 * An automation of a database: the actions that run when a row is created or
 * a value of a row changes.
 */
@Table({
  tableName: "database_automations",
  modelName: "database_automation",
})
class DatabaseAutomation extends IdModel<
  InferAttributes<DatabaseAutomation>,
  Partial<InferCreationAttributes<DatabaseAutomation>>
> {
  static eventNamespace = "database_automations";

  @Length({
    min: 1,
    max: DatabaseFeatureValidation.maxAutomationNameLength,
    msg: `name must be between 1 and ${DatabaseFeatureValidation.maxAutomationNameLength} characters`,
  })
  @Column(DataType.STRING)
  name: string;

  /** Whether the automation runs. */
  @Default(true)
  @Column(DataType.BOOLEAN)
  enabled: boolean;

  /** What starts the automation. */
  @Column(DataType.JSONB)
  trigger: DatabaseAutomationTrigger;

  /** The actions run in order when the automation starts. */
  @Default([])
  @Column(DataType.JSONB)
  actions: DatabaseAction[];

  /** The fractional index that orders the automation in the list. */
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
  createdBy: User;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  createdById: string;
}

export default DatabaseAutomation;
