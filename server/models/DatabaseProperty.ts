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
import {
  DatabasePropertyType,
  type DatabasePropertyOptions,
} from "@shared/types";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import Collection from "./Collection";
import Team from "./Team";
import User from "./User";
import ParanoidModel from "./base/ParanoidModel";
import Length from "./validators/Length";

/**
 * A property defined on a collection, which each document in the collection
 * may hold a value for. A collection with at least one property is displayed
 * as a database.
 */
@Table({ tableName: "database_properties", modelName: "database_property" })
class DatabaseProperty extends ParanoidModel<
  InferAttributes<DatabaseProperty>,
  Partial<InferCreationAttributes<DatabaseProperty>>
> {
  static eventNamespace = "database_properties";

  @Length({
    min: 1,
    max: DatabaseValidation.maxNameLength,
    msg: `name must be between 1 and ${DatabaseValidation.maxNameLength} characters`,
  })
  @Column(DataType.STRING)
  name: string;

  @IsIn([Object.values(DatabasePropertyType)])
  @Column(DataType.STRING)
  type: DatabasePropertyType;

  @Default({})
  @Column(DataType.JSONB)
  options: DatabasePropertyOptions;

  /** The fractional index that orders the property within its collection. */
  @Length({
    max: 256,
    msg: `index must be 256 characters or less`,
  })
  @Column(DataType.STRING)
  index: string | null;

  // associations

  @BelongsTo(() => Collection, "collectionId")
  collection: Collection;

  @ForeignKey(() => Collection)
  @Column(DataType.UUID)
  collectionId: string;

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

export default DatabaseProperty;
