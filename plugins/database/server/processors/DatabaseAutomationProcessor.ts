import { randomUUID } from "node:crypto";
import { Op, QueryTypes, type Transaction } from "sequelize";
import { AuthenticationType } from "@shared/types";
import { createContext } from "@server/context";
import Logger from "@server/logging/Logger";
import {
  DatabaseAutomation,
  DatabaseProperty,
  Document,
  Event as EventModel,
  User,
} from "@server/models";
import { can } from "@server/policies";
import BaseProcessor from "@server/queues/processors/BaseProcessor";
import { sequelize } from "@server/storage/database";
import type { Event } from "@server/types";
import databaseActionRunner from "../commands/databaseActionRunner";
import { databaseIdOf } from "../helpers/databaseScope";
import {
  buildFilterConditions,
  skipMissingProperties,
} from "../helpers/rowQuery";

/** The maximum length of the error recorded on a run. */
const maxErrorLength = 500;

/** The events that start automations, and what they tell about a row. */
type Trigger =
  | { type: "row_created" }
  | { type: "values_changed"; propertyIds: string[] };

/**
 * Reads the id of an event. Events are recorded before they are queued, so
 * the queued event carries the id of its record.
 *
 * @param event the event that was queued.
 * @returns the id of the event, undefined when it has none.
 */
function eventIdOf(event: Event): string | undefined {
  const id: unknown = Reflect.get(event, "id");
  return typeof id === "string" ? id : undefined;
}

/**
 * Describes the kind of an error for the record of a failed run, without its
 * message, which may hold values of the row.
 *
 * @param err the error that made the run fail.
 * @returns the kind of the error.
 */
function errorKind(err: unknown): string {
  const id: unknown =
    typeof err === "object" && err !== null
      ? Reflect.get(err, "id")
      : undefined;
  if (typeof id === "string" && id) {
    return id;
  }
  return err instanceof Error ? err.name : "unknown_error";
}

/**
 * Finds what an event tells about a row for automations, if anything. Events
 * of changes made by an automation start no automation, so that automations
 * cannot start each other or themselves.
 *
 * @param event the event.
 * @returns the trigger, undefined when the event starts no automation.
 */
function triggerOf(event: Event): Trigger | undefined {
  switch (event.name) {
    case "documents.create":
    case "documents.publish":
      return event.data?.automationId ? undefined : { type: "row_created" };
    case "documents.properties_update":
      return event.data.automationId
        ? undefined
        : { type: "values_changed", propertyIds: event.data.propertyIds };
    default:
      return undefined;
  }
}

/**
 * Runs the automations of databases when rows are created or their values
 * change. Each automation runs at most once for an event, as the user who owns
 * it and with that user's current permissions.
 */
export default class DatabaseAutomationProcessor extends BaseProcessor {
  static applicableEvents: Event["name"][] = [
    "documents.create",
    "documents.publish",
    "documents.properties_update",
  ];

  static shouldQueue = async (event: Event) => {
    if (!triggerOf(event)) {
      return false;
    }
    const count = await DatabaseAutomation.count({
      where: { teamId: event.teamId, enabled: true },
    });
    return count > 0;
  };

  async perform(event: Event) {
    const trigger = triggerOf(event);
    if (!trigger || !("documentId" in event) || !event.documentId) {
      return;
    }
    const eventId = eventIdOf(event);
    if (!eventId) {
      Logger.warn("Database automations skipped an event without an id", {
        name: event.name,
      });
      return;
    }

    const databaseId = await databaseIdOf(event.documentId);
    if (!databaseId) {
      return;
    }

    const automations = (
      await DatabaseAutomation.findAll({
        where: { databaseId, teamId: event.teamId, enabled: true },
        order: [["createdAt", "ASC"]],
      })
    ).filter((automation) =>
      trigger.type === "row_created"
        ? automation.trigger.type === "row_created"
        : automation.trigger.type === "values_changed" &&
          trigger.propertyIds.includes(automation.trigger.propertyId)
    );
    if (!automations.length) {
      return;
    }

    // Automations do not run in a database that is archived or in the trash,
    // nor for rows that are archived, in the trash, drafts or templates.
    const database = await Document.findByPk(databaseId, {
      includeContent: false,
      includeViews: false,
    });
    if (!database || database.archivedAt || database.teamId !== event.teamId) {
      return;
    }
    const row = await Document.findByPk(event.documentId, {
      includeContent: false,
      includeViews: false,
    });
    if (
      !row ||
      row.archivedAt ||
      !row.publishedAt ||
      row.template ||
      row.teamId !== event.teamId
    ) {
      return;
    }

    if (
      trigger.type === "row_created" &&
      !(await this.isFirstAppearance(event, eventId, row))
    ) {
      return;
    }

    // One failing automation does not stop the others.
    for (const automation of automations) {
      try {
        await this.runAutomation(automation, {
          eventId,
          actorId: event.actorId,
          row,
          databaseId,
        });
      } catch (err) {
        Logger.error(
          "Database automation could not record its run",
          err instanceof Error ? err : new Error(String(err)),
          { automationId: automation.id }
        );
      }
    }
  }

  /**
   * Whether an event is the one that makes a row appear in its database. A row
   * created by the API is published at once and also records a publish event
   * when it has a title, a draft appears when it is first published. The
   * automations of row_created run for exactly one of these events.
   *
   * @param event the create or publish event of the row.
   * @param eventId the id of the event.
   * @param row the row.
   * @returns true when the automations run for this event.
   */
  private async isFirstAppearance(
    event: Event,
    eventId: string,
    row: Document
  ): Promise<boolean> {
    const firstPublish = await EventModel.findOne({
      attributes: ["id"],
      where: { name: "documents.publish", documentId: row.id },
      order: [
        ["createdAt", "ASC"],
        ["id", "ASC"],
      ],
    });
    if (event.name === "documents.create") {
      return !firstPublish;
    }
    return firstPublish?.id === eventId;
  }

  /**
   * Runs an automation for an event, once. The run is recorded in the same
   * transaction as the actions, so that a second delivery of the event finds
   * it and does nothing. When an action fails the changes are rolled back and
   * the failure is recorded on its own.
   *
   * @param automation the automation to run.
   * @param props the event, the row and its database.
   */
  private async runAutomation(
    automation: DatabaseAutomation,
    {
      eventId,
      actorId,
      row,
      databaseId,
    }: { eventId: string; actorId: string; row: Document; databaseId: string }
  ) {
    // The automation runs as its owner, who must still be able to update the
    // database. Otherwise it is turned off.
    const owner = await User.findOne({
      where: { id: automation.createdById, teamId: automation.teamId },
      include: ["team"],
    });
    const databaseForOwner = owner
      ? await Document.findByPk(databaseId, {
          userId: owner.id,
          includeContent: false,
        })
      : null;
    if (
      !owner ||
      owner.isSuspended ||
      !databaseForOwner ||
      !can(owner, "update", databaseForOwner)
    ) {
      await sequelize.transaction(async (transaction) => {
        const inserted = await this.insertRun(
          transaction,
          automation.id,
          eventId,
          "skipped",
          "owner cannot update the database"
        );
        if (inserted) {
          await DatabaseAutomation.update(
            { enabled: false },
            { where: { id: automation.id }, transaction }
          );
        }
      });
      return;
    }

    if (
      automation.trigger.type === "values_changed" &&
      automation.trigger.filter &&
      !(await this.matchesFilter(automation, row.id, databaseId))
    ) {
      return;
    }

    try {
      await sequelize.transaction(async (transaction) => {
        const inserted = await this.insertRun(
          transaction,
          automation.id,
          eventId,
          "success",
          null
        );
        if (!inserted) {
          return;
        }
        const ctx = createContext({
          user: owner,
          authType: AuthenticationType.APP,
          transaction,
        });
        const result = await databaseActionRunner(ctx, {
          row,
          databaseId,
          actions: automation.actions ?? [],
          actorId,
          source: { automationId: automation.id },
        });
        if (result.skipped.length) {
          await sequelize.query(
            `UPDATE "database_automation_runs" SET "error" = :error
             WHERE "automationId" = :automationId AND "eventId" = :eventId`,
            {
              replacements: {
                error: result.skipped.join(", ").slice(0, maxErrorLength),
                automationId: automation.id,
                eventId,
              },
              transaction,
            }
          );
        }
      });
    } catch (err) {
      Logger.info("processor", "Database automation failed", {
        automationId: automation.id,
        error: errorKind(err),
      });
      await sequelize.transaction((transaction) =>
        this.insertRun(
          transaction,
          automation.id,
          eventId,
          "failed",
          `failed: ${errorKind(err)}`
        )
      );
    }
  }

  /**
   * Whether a row matches the condition of a values_changed automation now.
   * The condition is built as for a query of the rows, a condition on a
   * property that was deleted is skipped.
   *
   * @param automation the automation with a condition.
   * @param rowId the row.
   * @param databaseId the database of the row.
   * @returns true when the row matches.
   */
  private async matchesFilter(
    automation: DatabaseAutomation,
    rowId: string,
    databaseId: string
  ): Promise<boolean> {
    if (
      automation.trigger.type !== "values_changed" ||
      !automation.trigger.filter
    ) {
      return true;
    }
    const properties = await DatabaseProperty.findAll({
      where: { databaseId },
    });
    const propertiesById = new Map(properties.map((p) => [p.id, p]));
    const filters = skipMissingProperties(
      [automation.trigger.filter],
      propertiesById
    );
    try {
      const count = await Document.unsafeCount({
        scope: null,
        where: {
          [Op.and]: [
            { id: rowId },
            ...buildFilterConditions(filters, propertiesById),
          ],
        },
      });
      return count > 0;
    } catch (err) {
      // A condition that no longer fits its property matches no row.
      Logger.info("processor", "Database automation condition is not valid", {
        automationId: automation.id,
        error: errorKind(err),
      });
      return false;
    }
  }

  /**
   * Records a run of an automation for an event unless one is recorded.
   *
   * @param transaction the transaction to write in.
   * @param automationId the automation.
   * @param eventId the event.
   * @param status the outcome of the run.
   * @param error the error or notes of the run, if any.
   * @returns true when the run was recorded, false when the automation has
   * already run for the event.
   */
  private async insertRun(
    transaction: Transaction,
    automationId: string,
    eventId: string,
    status: "success" | "failed" | "skipped",
    error: string | null
  ): Promise<boolean> {
    const rows = await sequelize.query<{ id: string }>(
      `INSERT INTO "database_automation_runs"
         ("id", "automationId", "eventId", "status", "error", "createdAt")
       VALUES (:id, :automationId, :eventId, :status, :error, now())
       ON CONFLICT ("automationId", "eventId") DO NOTHING
       RETURNING "id"`,
      {
        replacements: {
          id: randomUUID(),
          automationId,
          eventId,
          status,
          error: error ? error.slice(0, maxErrorLength) : null,
        },
        type: QueryTypes.SELECT,
        transaction,
      }
    );
    return rows.length > 0;
  }
}
