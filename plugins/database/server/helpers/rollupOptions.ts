import type { Transaction } from "sequelize";
import {
  DatabasePropertyType,
  type DatabasePropertyOptions,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { ValidationError } from "@server/errors";
import { DatabaseProperty } from "@server/models";
import type { Context } from "@server/types";
import { loadDatabase } from "./databaseAccess";

/**
 * Checks that the options of a rollup property refer to properties that
 * exist, and that the calculation can be applied to the property it reads.
 * The options may be empty or partial, a rollup that is not configured yet
 * has no value.
 *
 * @param ctx the context with the acting user.
 * @param database the database the rollup property belongs to.
 * @param options the normalized options of the rollup property.
 * @param transaction the transaction to read in.
 * @throws ValidationError if the options are not valid.
 */
export async function assertRollupOptions(
  ctx: Context,
  database: { id: string; teamId: string },
  options: DatabasePropertyOptions,
  transaction: Transaction
): Promise<void> {
  const {
    rollupRelationPropertyId,
    rollupTargetPropertyId,
    rollupCalculation,
  } = options;

  if (!rollupRelationPropertyId) {
    if (rollupTargetPropertyId || rollupCalculation) {
      throw ValidationError("A rollup needs a relation to read");
    }
    return;
  }

  const relation = await DatabaseProperty.findOne({
    where: {
      id: rollupRelationPropertyId,
      databaseId: database.id,
      teamId: database.teamId,
    },
    transaction,
  });
  if (!relation || relation.type !== DatabasePropertyType.Relation) {
    throw ValidationError(
      "The relation of a rollup must be a relation property of the database"
    );
  }

  if (!rollupTargetPropertyId) {
    if (rollupCalculation) {
      throw ValidationError("A rollup needs a property to calculate");
    }
    return;
  }

  // The rows of the other database are read, so the user must be able to
  // read them.
  const targetDatabaseId = DatabasePropertyHelper.relationTarget(relation);
  if (targetDatabaseId !== database.id) {
    await loadDatabase(ctx, targetDatabaseId, "read");
  }

  let targetType: DatabasePropertyType | "title" = "title";
  if (rollupTargetPropertyId !== "title") {
    const target = await DatabaseProperty.findOne({
      where: {
        id: rollupTargetPropertyId,
        databaseId: targetDatabaseId,
        teamId: database.teamId,
      },
      transaction,
    });
    if (!target) {
      throw ValidationError(
        "The property of a rollup must belong to the database of the relation"
      );
    }
    if (
      target.type === DatabasePropertyType.Rollup ||
      target.type === DatabasePropertyType.Relation ||
      target.type === DatabasePropertyType.Formula ||
      target.type === DatabasePropertyType.Button
    ) {
      throw ValidationError(`A rollup cannot read a ${target.type} property`);
    }
    targetType = target.type;
  }

  if (!rollupCalculation) {
    return;
  }
  if (
    !DatabasePropertyHelper.rollupCalculationsFor(targetType).includes(
      rollupCalculation
    )
  ) {
    throw ValidationError(
      `${rollupCalculation} cannot be used with ${targetType}`
    );
  }
}
