import { randomUUID } from "node:crypto";
import fractionalIndex from "fractional-index";
import {
  DatabasePropertyType,
  DatabaseViewType,
  type DatabasePropertyOptions,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { ValidationError } from "@server/errors";
import { Database, DatabaseProperty, DatabaseView } from "@server/models";
import type { Document } from "@server/models";
import type { Context } from "@server/types";

type Props = {
  /** The document that becomes the database. */
  document: Document;
  /** The type of the first view, a table when omitted. */
  viewType?: DatabaseViewType;
  /** The name of the first view, the name of its type when omitted. */
  viewName?: string;
  /** The name of the date property a calendar or timeline is laid out by. */
  datePropertyName?: string;
  /** The name of the status property the columns of a board come from. */
  statusPropertyName?: string;
  /** The names of the three choices of the status property of a board. */
  statusChoiceNames?: [string, string, string];
};

/**
 * Normalizes property options, converting failures to a validation error.
 *
 * @param type the type of the property.
 * @param options the options to normalize.
 * @returns the options to store.
 * @throws ValidationError if the options are not valid.
 */
function normalizeOptions(
  type: DatabasePropertyType,
  options: DatabasePropertyOptions
) {
  try {
    return DatabasePropertyHelper.normalizeOptions(type, options);
  } catch (err) {
    throw ValidationError(
      err instanceof Error ? err.message : "Invalid options"
    );
  }
}

/**
 * The name given to a view of a type when none is chosen, such as "Table".
 *
 * @param type the type of the view.
 * @returns the name of the view.
 */
function defaultViewName(type: DatabaseViewType): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

/**
 * Makes a document a database: records the database and gives it its first
 * view, with the property the view is laid out by when the view needs one.
 * The view is created with the context so that other clients discover the
 * database. Must be called within a transaction, and the caller must have
 * authorized the user to update the document.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param props the document and the first view.
 * @throws ValidationError if the names of the status choices are not valid.
 */
export default async function databaseInitializer(
  ctx: Context,
  {
    document,
    viewType = DatabaseViewType.Table,
    viewName,
    datePropertyName,
    statusPropertyName,
    statusChoiceNames,
  }: Props
): Promise<void> {
  const { user } = ctx.auth;
  const { transaction } = ctx;

  await Database.create(
    {
      documentId: document.id,
      teamId: document.teamId,
      createdById: user.id,
    },
    { transaction }
  );

  // A calendar and a timeline are laid out by a date, which a new database
  // does not have yet.
  let dateProperty: DatabaseProperty | undefined;
  if (
    viewType === DatabaseViewType.Calendar ||
    viewType === DatabaseViewType.Timeline
  ) {
    dateProperty = await DatabaseProperty.createWithCtx(ctx, {
      name: datePropertyName ?? "Date",
      type: DatabasePropertyType.Date,
      options: normalizeOptions(DatabasePropertyType.Date, {}),
      index: fractionalIndex(null, null),
      databaseId: document.id,
      teamId: document.teamId,
      createdById: user.id,
    });
  }

  // The columns of a board are the choices of a property.
  let statusProperty: DatabaseProperty | undefined;
  if (viewType === DatabaseViewType.Board) {
    const [todo, inProgress, done] = statusChoiceNames ?? [
      "Not started",
      "In progress",
      "Done",
    ];
    statusProperty = await DatabaseProperty.createWithCtx(ctx, {
      name: statusPropertyName ?? "Status",
      type: DatabasePropertyType.Status,
      options: normalizeOptions(DatabasePropertyType.Status, {
        choices: [
          { id: randomUUID(), name: todo, color: "#4e5ba6", group: "todo" },
          {
            id: randomUUID(),
            name: inProgress,
            color: "#2f9e6f",
            group: "in_progress",
          },
          { id: randomUUID(), name: done, color: "#d98a1f", group: "done" },
        ],
      }),
      index: fractionalIndex(null, null),
      databaseId: document.id,
      teamId: document.teamId,
      createdById: user.id,
    });
  }

  await DatabaseView.createWithCtx(ctx, {
    name: viewName ?? defaultViewName(viewType),
    type: viewType,
    config: {
      ...(dateProperty ? { datePropertyId: dateProperty.id } : {}),
      ...(statusProperty ? { groupByPropertyId: statusProperty.id } : {}),
    },
    index: fractionalIndex(null, null),
    databaseId: document.id,
    teamId: document.teamId,
    createdById: user.id,
  });
}
