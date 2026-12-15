import Router from "@koa/router";
import fractionalIndex from "fractional-index";
import { Sequelize, type Transaction } from "sequelize";
import {
  DatabaseFeatureValidation,
  DatabasePropertyType,
  type DatabaseAction,
  type DatabaseAutomationTrigger,
} from "@shared/types";
import { NotFoundError, ValidationError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { rateLimiter } from "@server/middlewares/rateLimiter";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import { DatabaseAutomation, DatabaseProperty, Document } from "@server/models";
import { authorize } from "@server/policies";
import { presentDatabaseAutomation } from "@server/presenters/databaseAutomation";
import { sequelize } from "@server/storage/database";
import { LockHelper } from "@server/storage/LockHelper";
import type { Context } from "@server/types";
import { RateLimiterStrategy } from "@server/utils/RateLimiter";
import databaseActionRunner from "../commands/databaseActionRunner";
import { loadDatabase } from "../helpers/databaseAccess";
import { databaseIdOf } from "../helpers/databaseScope";
import { buildFilterConditions } from "../helpers/rowQuery";
import { assertDatabaseActions } from "./database";
import * as T from "./schema";

/** Routes for the automations of databases and the buttons of rows. */
const router = new Router();

/** Orders automations by their fractional index, in byte order, then by age. */
const automationOrder = [
  Sequelize.literal(`"database_automation"."index" collate "C"`),
  ["createdAt", "ASC"] as [string, string],
];

/**
 * Returns the fractional index that places a new automation after the
 * existing automations of a database.
 *
 * @param databaseId the database of the automation.
 * @param transaction the transaction to read in.
 * @returns the index for the new automation.
 */
async function nextAutomationIndex(
  databaseId: string,
  transaction: Transaction
): Promise<string> {
  const last = await DatabaseAutomation.findOne({
    attributes: ["id", "index"],
    where: { databaseId },
    order: [
      Sequelize.literal(
        `"database_automation"."index" collate "C" DESC NULLS LAST`
      ),
    ],
    transaction,
  });
  return fractionalIndex(last?.index ?? null, null);
}

/**
 * Validates the trigger of an automation against the properties of its
 * database: a watched property must belong to the database and its condition
 * must be valid for the properties it refers to.
 *
 * @param databaseId the database of the automation.
 * @param trigger the trigger to validate.
 * @param transaction the transaction to read in.
 * @throws ValidationError if the trigger is not valid.
 */
async function assertTrigger(
  databaseId: string,
  trigger: DatabaseAutomationTrigger,
  transaction: Transaction
) {
  if (trigger.type !== "values_changed") {
    return;
  }
  const properties = await DatabaseProperty.findAll({
    where: { databaseId },
    transaction,
  });
  const propertiesById = new Map(properties.map((p) => [p.id, p]));
  const property = propertiesById.get(trigger.propertyId);
  if (!property) {
    throw ValidationError(
      `Property ${trigger.propertyId} does not exist on the database`
    );
  }
  if (property.type === DatabasePropertyType.Button) {
    throw ValidationError(`${property.name}: A button has no value to watch`);
  }
  if (trigger.filter) {
    if (
      trigger.filter.propertyId &&
      !propertiesById.has(trigger.filter.propertyId)
    ) {
      throw ValidationError(
        `Property ${trigger.filter.propertyId} does not exist on the database`
      );
    }
    buildFilterConditions([trigger.filter], propertiesById);
  }
}

/**
 * Holds a lock on the automations of a database until the transaction ends.
 *
 * @param databaseId the database to lock.
 * @param transaction the transaction that holds the lock.
 */
function lockAutomations(databaseId: string, transaction: Transaction) {
  return LockHelper.acquire(
    sequelize,
    `database-automations:${databaseId}`,
    transaction
  );
}

router.post(
  "databaseAutomations.list",
  auth(),
  validate(T.DatabaseAutomationsListSchema),
  async (ctx: Context<T.DatabaseAutomationsListReq>) => {
    const { databaseId } = ctx.input.body;
    const database = await loadDatabase(ctx, databaseId, "update");

    const automations = await DatabaseAutomation.findAll({
      where: { databaseId: database.id, teamId: database.teamId },
      order: automationOrder,
    });

    ctx.body = {
      data: automations.map(presentDatabaseAutomation),
    };
  }
);

router.post(
  "databaseAutomations.create",
  auth(),
  validate(T.DatabaseAutomationsCreateSchema),
  transaction(),
  async (ctx: Context<T.DatabaseAutomationsCreateReq>) => {
    const { databaseId, name, enabled, trigger, index } = ctx.input.body;
    const actions: DatabaseAction[] = ctx.input.body.actions;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const database = await loadDatabase(ctx, databaseId, "update");
    await lockAutomations(database.id, transaction);

    const count = await DatabaseAutomation.count({
      where: { databaseId: database.id },
      transaction,
    });
    if (count >= DatabaseFeatureValidation.maxAutomations) {
      throw ValidationError(
        `A database cannot have more than ${DatabaseFeatureValidation.maxAutomations} automations`
      );
    }

    await assertTrigger(database.id, trigger, transaction);
    await assertDatabaseActions(ctx, database.id, actions);

    const automation = await DatabaseAutomation.createWithCtx(ctx, {
      name,
      enabled: enabled ?? true,
      trigger,
      actions,
      index: index ?? (await nextAutomationIndex(database.id, transaction)),
      databaseId: database.id,
      teamId: database.teamId,
      createdById: user.id,
    });

    ctx.body = {
      data: presentDatabaseAutomation(automation),
    };
  }
);

router.post(
  "databaseAutomations.update",
  auth(),
  validate(T.DatabaseAutomationsUpdateSchema),
  transaction(),
  async (ctx: Context<T.DatabaseAutomationsUpdateReq>) => {
    const { id, name, enabled, trigger, index } = ctx.input.body;
    const actions: DatabaseAction[] | undefined = ctx.input.body.actions;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const automation = await DatabaseAutomation.findOne({
      where: { id, teamId: user.teamId },
      rejectOnEmpty: NotFoundError("Automation not found"),
      lock: { level: transaction.LOCK.NO_KEY_UPDATE, of: DatabaseAutomation },
      transaction,
    });
    const database = await loadDatabase(ctx, automation.databaseId, "update");

    if (trigger) {
      await assertTrigger(database.id, trigger, transaction);
    }

    // An automation runs with the permissions of its owner. A user who changes
    // what it does or turns it on becomes its owner, so that nobody can make
    // it act with the permissions of another user.
    const takesOver =
      automation.createdById !== user.id &&
      (!!trigger || !!actions || (enabled === true && !automation.enabled));
    if (actions || takesOver) {
      await assertDatabaseActions(
        ctx,
        database.id,
        actions ?? automation.actions
      );
    }

    await automation.updateWithCtx(ctx, {
      name,
      enabled,
      trigger,
      actions,
      index,
      ...(takesOver ? { createdById: user.id } : {}),
    });

    ctx.body = {
      data: presentDatabaseAutomation(automation),
    };
  }
);

router.post(
  "databaseAutomations.delete",
  auth(),
  validate(T.DatabaseAutomationsDeleteSchema),
  transaction(),
  async (ctx: Context<T.DatabaseAutomationsDeleteReq>) => {
    const { id } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const automation = await DatabaseAutomation.findOne({
      where: { id, teamId: user.teamId },
      rejectOnEmpty: NotFoundError("Automation not found"),
      lock: { level: transaction.LOCK.NO_KEY_UPDATE, of: DatabaseAutomation },
      transaction,
    });
    await loadDatabase(ctx, automation.databaseId, "update");

    await automation.destroyWithCtx(ctx, {
      data: { name: automation.name, databaseId: automation.databaseId },
    });

    ctx.body = {
      success: true,
    };
  }
);

router.post(
  "databaseRows.runButton",
  rateLimiter(RateLimiterStrategy.TwentyFivePerMinute),
  auth(),
  validate(T.DatabaseRowsRunButtonSchema),
  transaction(),
  async (ctx: Context<T.DatabaseRowsRunButtonReq>) => {
    const { documentId, propertyId } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const row = await Document.findByPkWithCtx(ctx, documentId);
    authorize(user, "update", row);

    const databaseId = await databaseIdOf(row.id, transaction);
    if (!databaseId) {
      throw ValidationError("A button can only be run on a row of a database");
    }

    // Buttons do not run in a database that is archived or in the trash.
    const database = await Document.findByPk(databaseId, {
      includeContent: false,
      includeViews: false,
      transaction,
    });
    if (!database || database.archivedAt) {
      throw ValidationError("The database is archived or deleted");
    }

    const property = await DatabaseProperty.findOne({
      where: { id: propertyId, databaseId, teamId: user.teamId },
      transaction,
    });
    if (!property || property.type !== DatabasePropertyType.Button) {
      throw NotFoundError("Button not found");
    }

    const result = await databaseActionRunner(ctx, {
      row,
      databaseId,
      actions: property.options?.actions ?? [],
      actorId: user.id,
    });

    ctx.body = {
      success: true,
      data: {
        createdDocumentIds: result.createdDocumentIds,
      },
    };
  }
);

export default router;
