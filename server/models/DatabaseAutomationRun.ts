import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  IsIn,
  Table,
} from "sequelize-typescript";
import DatabaseAutomation from "./DatabaseAutomation";
import IdModel from "./base/IdModel";
import Length from "./validators/Length";

/**
 * A run of an automation for an event. An automation runs at most once for an
 * event, the record of the run prevents a second run and keeps the error of a
 * failed run. Values of the row are not recorded.
 */
@Table({
  tableName: "database_automation_runs",
  modelName: "database_automation_run",
  updatedAt: false,
})
class DatabaseAutomationRun extends IdModel<
  InferAttributes<DatabaseAutomationRun>,
  Partial<InferCreationAttributes<DatabaseAutomationRun>>
> {
  /** The id of the event the automation ran for. */
  @Column(DataType.UUID)
  eventId: string;

  /** The outcome of the run. */
  @IsIn([["success", "failed", "skipped"]])
  @Column(DataType.STRING)
  status: "success" | "failed" | "skipped";

  /** The error of a failed run, at most 500 characters. */
  @Length({
    max: 500,
    msg: `error must be 500 characters or less`,
  })
  @Column(DataType.STRING)
  error: string | null;

  // associations

  @BelongsTo(() => DatabaseAutomation, "automationId")
  automation: DatabaseAutomation;

  @ForeignKey(() => DatabaseAutomation)
  @Column(DataType.UUID)
  automationId: string;
}

export default DatabaseAutomationRun;
