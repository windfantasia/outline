import type { Transaction } from "sequelize";
import {
  DatabasePropertyType,
  type DatabasePropertyOptions,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { ValidationError } from "@server/errors";
import { Collection, DatabaseProperty } from "@server/models";
import { authorize } from "@server/policies";
import type { Context } from "@server/types";

/**
 * Checks that the options of a rollup property refer to properties that
 * exist, and that the calculation can be applied to the property it reads.
 * The options may be empty or partial, a rollup that is not configured yet
 * has no value.
 *
 * @param ctx the context with the acting user.
 * @param collection the collection the rollup property belongs to.
 * @param options the normalized options of the rollup property.
 * @param transaction the transaction to read in.
 * @throws ValidationError if the options are not valid.
 */
export async function assertRollupOptions(
  ctx: Context,
  collection: Collection,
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
      collectionId: collection.id,
      teamId: collection.teamId,
    },
    transaction,
  });
  if (!relation || relation.type !== DatabasePropertyType.Relation) {
    throw ValidationError(
      "The relation of a rollup must be a relation property of the collection"
    );
  }

  if (!rollupTargetPropertyId) {
    if (rollupCalculation) {
      throw ValidationError("A rollup needs a property to calculate");
    }
    return;
  }

  // The rows of the other collection are read, so the user must be able to
  // read them.
  const targetCollectionId = DatabasePropertyHelper.relationTarget(relation);
  if (targetCollectionId !== collection.id) {
    const targetCollection = await Collection.findByPkWithCtx(
      ctx,
      targetCollectionId
    );
    authorize(ctx.auth.user, "readDocument", targetCollection);
  }

  let targetType: DatabasePropertyType | "title" = "title";
  if (rollupTargetPropertyId !== "title") {
    const target = await DatabaseProperty.findOne({
      where: {
        id: rollupTargetPropertyId,
        collectionId: targetCollectionId,
        teamId: collection.teamId,
      },
      transaction,
    });
    if (!target) {
      throw ValidationError(
        "The property of a rollup must belong to the collection of the relation"
      );
    }
    if (
      target.type === DatabasePropertyType.Rollup ||
      target.type === DatabasePropertyType.Relation ||
      target.type === DatabasePropertyType.Formula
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
