import {
  DatabaseFeatureValidation,
  DatabasePropertyType,
  NotificationEventType,
  type DatabaseAction,
  type DatabaseActionValue,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { authorizeDocumentCreate } from "@server/commands/documentCreator";
import { ValidationError } from "@server/errors";
import {
  Database,
  DatabaseProperty,
  Document,
  DocumentPropertyValue,
  Notification,
  User,
} from "@server/models";
import { authorize, can } from "@server/policies";
import type { Context } from "@server/types";
import { loadDatabase } from "../helpers/databaseAccess";
import propertyValuesWriter from "./propertyValuesWriter";
import rowCreator from "./rowCreator";

type Props = {
  /** The row the actions run on. */
  row: Document;
  /** The database the row belongs to. */
  databaseId: string;
  /** The actions to run, in order. */
  actions: DatabaseAction[];
  /**
   * The user the actions run for: the user that $actor stands for, who is
   * shown as the actor of notifications and is not notified.
   */
  actorId: string;
  /** The automation that runs the actions, recorded on the events, if any. */
  source?: { automationId: string };
};

/** The outcome of running the actions. */
export type ActionRunResult = {
  /** The rows that create_row actions created. */
  createdDocumentIds: string[];
  /**
   * Short notes about the parts of the actions that were skipped, such as a
   * value of a property that was deleted. They hold no values of the row.
   */
  skipped: string[];
};

/** The note recorded when a value of a property is skipped. */
const skippedProperty = "skipped property";

/** The note recorded when a row is not created in a database that is gone. */
const skippedDatabase = "skipped database";

/**
 * Whether an action value stands for the moment the action runs.
 *
 * @param value the value of the action.
 * @returns true for { $now: true }.
 */
function isNowValue(
  value: DatabaseActionValue | null | undefined
): value is { $now: true } {
  return typeof value === "object" && value !== null && "$now" in value;
}

/**
 * Whether an action value stands for the user the action runs for.
 *
 * @param value the value of the action.
 * @returns true for { $actor: true }.
 */
function isActorValue(
  value: DatabaseActionValue | null | undefined
): value is { $actor: true } {
  return typeof value === "object" && value !== null && "$actor" in value;
}

/**
 * Formats the current day as YYYY-MM-DD in a time zone.
 *
 * @param now the current moment.
 * @param timeZone the IANA time zone, UTC when unset or not known.
 * @returns the day.
 */
function formatToday(now: Date, timeZone: string | null | undefined): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  if (timeZone) {
    try {
      return format(timeZone);
    } catch {
      // An unknown time zone falls back to UTC.
    }
  }
  return format("UTC");
}

/**
 * Runs the actions of a button or an automation on a row of a database, as the
 * user of the context and with that user's permissions. Values of properties
 * that were deleted or no longer fit their property, and rows of databases
 * that were deleted, are skipped without an error. Must be called within a
 * transaction, which the caller rolls back when an action fails.
 *
 * @param ctx the context with the user the actions run as and the transaction.
 * @param props the row, the actions and the user they run for.
 * @returns the rows that were created and the notes about skipped parts.
 * @throws AuthorizationError if the user may not update the row or create a
 * row in a database.
 * @throws ValidationError if a value cannot be written.
 */
export default async function databaseActionRunner(
  ctx: Context,
  { row, databaseId, actions, actorId, source }: Props
): Promise<ActionRunResult> {
  const { user } = ctx.auth;
  const { transaction } = ctx;
  const result: ActionRunResult = { createdDocumentIds: [], skipped: [] };
  const skip = (note: string) => {
    if (!result.skipped.includes(note)) {
      result.skipped.push(note);
    }
  };

  // The user $actor stands for must still be a member of the team.
  const actor = await User.findOne({
    attributes: ["id"],
    where: { id: actorId, teamId: user.teamId },
    transaction,
  });

  /**
   * Resolves the values of an action against the properties of a database.
   *
   * @param targetId the database the values are written to.
   * @param values the values of the action by property id.
   * @returns the values to write by property id.
   */
  const resolveValues = async (
    targetId: string,
    values: Record<string, DatabaseActionValue | null>
  ): Promise<Record<string, unknown>> => {
    const propertyIds = Object.keys(values);
    if (!propertyIds.length) {
      return {};
    }
    const properties = await DatabaseProperty.findAll({
      where: { id: propertyIds, databaseId: targetId, teamId: user.teamId },
      transaction,
    });
    const propertiesById = new Map(properties.map((p) => [p.id, p]));
    const resolved: Record<string, unknown> = {};

    for (const propertyId of propertyIds) {
      const property = propertiesById.get(propertyId);
      const value = values[propertyId];
      if (
        !property ||
        DatabasePropertyHelper.isComputed(property.type) ||
        property.type === DatabasePropertyType.File
      ) {
        skip(skippedProperty);
        continue;
      }
      if (value === null || value === undefined) {
        resolved[propertyId] = null;
        continue;
      }
      if (isNowValue(value)) {
        if (property.type !== DatabasePropertyType.Date) {
          skip(skippedProperty);
          continue;
        }
        const now = new Date();
        resolved[propertyId] = property.options?.includeTime
          ? { start: now.toISOString(), time: true }
          : { start: formatToday(now, user.timezone) };
        continue;
      }
      if (isActorValue(value)) {
        if (property.type !== DatabasePropertyType.Person || !actor) {
          skip(skippedProperty);
          continue;
        }
        resolved[propertyId] = [actor.id];
        continue;
      }

      // A value that no longer fits its property, such as after its type
      // changed, is skipped.
      try {
        DatabasePropertyHelper.normalize(
          property.type,
          property.options,
          value
        );
      } catch {
        skip(skippedProperty);
        continue;
      }
      resolved[propertyId] = value;
    }
    return resolved;
  };

  let writableRow: Document | undefined;

  for (const action of actions.slice(0, DatabaseFeatureValidation.maxActions)) {
    switch (action.type) {
      case "set_values": {
        if (!writableRow) {
          const loaded = await Document.findByPkWithCtx(ctx, row.id);
          authorize(user, "update", loaded);
          writableRow = loaded;
        }
        const values = await resolveValues(databaseId, action.values);
        if (Object.keys(values).length) {
          await propertyValuesWriter(ctx, {
            document: writableRow,
            values,
            source,
          });
        }
        break;
      }

      case "create_row": {
        const target = await Database.findOne({
          attributes: ["documentId"],
          where: { documentId: action.databaseId, teamId: user.teamId },
          transaction,
        });
        const targetDocument = target
          ? await Document.findByPkWithCtx(ctx, target.documentId, {
              includeContent: false,
              includeViews: false,
            })
          : null;
        if (!targetDocument || targetDocument.archivedAt) {
          skip(skippedDatabase);
          break;
        }

        const database = await loadDatabase(ctx, targetDocument.id, "read");
        const { collection } = await authorizeDocumentCreate(ctx, {
          collectionId: database.collectionId,
          parentDocumentId: database.id,
        });
        if (!collection || collection.id !== database.collectionId) {
          throw ValidationError("The database must be in a collection");
        }

        const values = await resolveValues(database.id, action.values ?? {});
        const created = await rowCreator(ctx, {
          databaseId: database.id,
          collection,
          parentDocumentId: database.id,
          title: action.title,
          values,
          source,
        });
        result.createdDocumentIds.push(created.document.id);
        break;
      }

      case "notify": {
        const recipientIds = new Set(action.userIds ?? []);
        if (action.personPropertyId) {
          const property = await DatabaseProperty.findOne({
            where: {
              id: action.personPropertyId,
              databaseId,
              teamId: user.teamId,
            },
            transaction,
          });
          if (property?.type === DatabasePropertyType.Person) {
            const stored = await DocumentPropertyValue.findOne({
              attributes: ["valueIds"],
              where: {
                documentId: row.id,
                propertyId: property.id,
                teamId: user.teamId,
              },
              transaction,
            });
            stored?.valueIds?.forEach((id) => recipientIds.add(id));
          } else {
            skip(skippedProperty);
          }
        }

        // As with other notifications, users are not notified of their own
        // actions.
        recipientIds.delete(actorId);
        const ids = [...recipientIds].slice(
          0,
          DatabaseFeatureValidation.maxNotifyUsers
        );
        if (!ids.length) {
          break;
        }

        const recipients = await User.findAll({
          where: { id: ids, teamId: user.teamId },
          include: ["team"],
          transaction,
        });
        const message = action.message.slice(
          0,
          DatabaseFeatureValidation.maxMessageLength
        );

        for (const recipient of recipients) {
          if (
            recipient.isSuspended ||
            !recipient.subscribedToEventType(
              NotificationEventType.DatabaseAutomation
            )
          ) {
            continue;
          }
          // The row is read with the memberships of the recipient, who is
          // only notified when they can read it.
          const readable = await Document.unsafeFindByPk(row.id, {
            userId: recipient.id,
            includeContent: false,
            transaction,
          });
          if (!readable || !can(recipient, "read", readable)) {
            continue;
          }
          await Notification.create(
            {
              event: NotificationEventType.DatabaseAutomation,
              userId: recipient.id,
              actorId,
              teamId: user.teamId,
              documentId: row.id,
              data: { message },
            },
            { transaction }
          );
        }
        break;
      }

      default:
    }
  }

  return result;
}
