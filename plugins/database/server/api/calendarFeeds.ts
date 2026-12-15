import Router from "@koa/router";
import { Op } from "sequelize";
import { z } from "zod";
import type { DatabaseDateValue } from "@shared/types";
import {
  DatabaseFeatureValidation,
  DatabasePropertyType,
  DatabaseViewType,
} from "@shared/types";
import { createContext } from "@server/context";
import env from "@server/env";
import { NotFoundError, ValidationError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { rateLimiter } from "@server/middlewares/rateLimiter";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import {
  Database,
  DatabaseCalendarFeed,
  DatabaseView,
  Document,
  DocumentPropertyValue,
  Team,
  User,
} from "@server/models";
import { can } from "@server/policies";
import type { AppContext, Context } from "@server/types";
import { RateLimiterStrategy } from "@server/utils/RateLimiter";
import { loadDatabase } from "../helpers/databaseAccess";
import type { ICalendarEvent } from "../helpers/iCalendar";
import { buildICalendar, eventTimesOf } from "../helpers/iCalendar";
import { buildDateCondition, buildOrder } from "../helpers/rowQuery";
import { presentDatabaseCalendarFeed } from "../presenters/databaseCalendarFeed";
import { buildRowsWhere, loadRowsContext } from "./database";
import * as T from "./schema";

/** Routes for the calendar feeds of calendar views. */
const router = new Router();

/** The path of the iCalendar file of a feed, below the API. */
const icsPath = "databaseCalendarFeeds.ics";

const feedViewTypes: string[] = [
  DatabaseViewType.Calendar,
  DatabaseViewType.Timeline,
];

const IcsQuerySchema = z.object({
  token: z.string().min(1).max(256),
});

/**
 * Loads a view the user may read the database of, and checks that it can be
 * published as a calendar feed.
 *
 * @param ctx the context with the acting user.
 * @param viewId the id of the view.
 * @returns the view.
 * @throws NotFoundError if the view does not exist.
 * @throws AuthorizationError if the user cannot read the database.
 * @throws ValidationError if the view is not a calendar or a timeline.
 */
async function loadFeedView(ctx: Context, viewId: string) {
  const { user } = ctx.auth;
  const view = await DatabaseView.findOne({
    where: { id: viewId, teamId: user.teamId },
    transaction: ctx.transaction,
  });
  if (!view) {
    throw NotFoundError("View not found");
  }

  await loadDatabase(ctx, view.databaseId, "read");

  if (!feedViewTypes.includes(view.type)) {
    throw ValidationError("Only calendar and timeline views have feeds");
  }
  return view;
}

/**
 * Checks that a value of a date property has the shape of a date value.
 *
 * @param value the stored value.
 * @returns true if the value is a date value.
 */
function isDateValue(value: unknown): value is DatabaseDateValue {
  return (
    typeof value === "object" &&
    value !== null &&
    "start" in value &&
    typeof value.start === "string"
  );
}

/**
 * Builds the iCalendar file of a feed, checking again that its user may still
 * read the view: the user is active and in the team of the feed, the database
 * is neither deleted nor archived and readable by the user, and the view is
 * still a calendar or a timeline.
 *
 * @param token the token of the feed.
 * @param ip the address of the request.
 * @returns the content of the file, or null when the feed cannot be read.
 */
async function loadFeedCalendar(
  token: string,
  ip: string
): Promise<string | null> {
  const feed = await DatabaseCalendarFeed.findOne({
    where: { tokenHash: DatabaseCalendarFeed.hashToken(token) },
  });
  if (!feed) {
    return null;
  }

  const user = await User.findByPk(feed.userId, {
    include: [{ model: Team, as: "team", required: true }],
  });
  if (!user || user.isSuspended || user.teamId !== feed.teamId) {
    return null;
  }

  const ctx = createContext({ user, ip });
  const document = await Document.findByPkWithCtx(ctx, feed.databaseId);
  if (
    !document ||
    !document.isActive ||
    document.teamId !== user.teamId ||
    !can(user, "read", document)
  ) {
    return null;
  }

  const database = await Database.findOne({
    attributes: ["documentId"],
    where: { documentId: document.id, teamId: user.teamId },
  });
  const view = await DatabaseView.findOne({
    where: { id: feed.viewId, databaseId: document.id },
  });
  if (!database || !view || !feedViewTypes.includes(view.type)) {
    return null;
  }

  const context = await loadRowsContext(document.id, view.id);
  const { properties, propertiesById } = context;

  // The same property as the calendar and the timeline lay the rows out by.
  const dates = properties.filter(
    (property) => property.type === DatabasePropertyType.Date
  );
  const dateProperty =
    dates.find((property) => property.id === view.config.datePropertyId) ??
    dates[0];

  const events: ICalendarEvent[] = [];

  if (dateProperty) {
    const where = buildRowsWhere(document.id, {}, context);
    where[Op.and].push(buildDateCondition(dateProperty, {}));

    const rows = await Document.findAllWithCtx(ctx, {
      includeDrafts: true,
      includeViews: false,
      where,
      order: buildOrder(
        [{ propertyId: dateProperty.id, direction: "desc" }],
        propertiesById
      ),
      limit: DatabaseFeatureValidation.maxFeedEvents,
    });

    const values = rows.length
      ? await DocumentPropertyValue.findAll({
          where: {
            documentId: rows.map((row) => row.id),
            propertyId: dateProperty.id,
            teamId: user.teamId,
          },
        })
      : [];
    const valuesByRow = new Map(
      values.map((value) => [value.documentId, value.value])
    );

    const teamUrl = user.team.url;
    const host = new URL(env.URL).host;

    for (const row of rows) {
      const value = valuesByRow.get(row.id);
      const times = isDateValue(value) ? eventTimesOf(value) : null;
      if (!times) {
        continue;
      }
      events.push({
        uid: `${row.id}@${host}`,
        summary: row.title || "Untitled",
        url: `${teamUrl}${row.path}`,
        stamp: row.updatedAt,
        ...times,
      });
    }
  }

  return buildICalendar({
    name: [document.title, view.name].filter(Boolean).join(" – "),
    events,
  });
}

router.post(
  "databaseCalendarFeeds.list",
  auth(),
  validate(T.DatabaseCalendarFeedsListSchema),
  async (ctx: Context<T.DatabaseCalendarFeedsListReq>) => {
    const { viewId } = ctx.input.body;
    const { user } = ctx.auth;

    const view = await loadFeedView(ctx, viewId);
    const feeds = await DatabaseCalendarFeed.findAll({
      where: { viewId: view.id, userId: user.id },
      order: [["createdAt", "DESC"]],
    });

    ctx.body = {
      data: feeds.map(presentDatabaseCalendarFeed),
    };
  }
);

router.post(
  "databaseCalendarFeeds.create",
  auth(),
  rateLimiter(RateLimiterStrategy.TwentyFivePerMinute),
  validate(T.DatabaseCalendarFeedsCreateSchema),
  transaction(),
  async (ctx: Context<T.DatabaseCalendarFeedsCreateReq>) => {
    const { viewId } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction: t } = ctx;

    const view = await loadFeedView(ctx, viewId);

    // Only the hash is stored, the token is given once in this response.
    const token = DatabaseCalendarFeed.generateToken();
    const tokenHash = DatabaseCalendarFeed.hashToken(token);

    // A feed the user already has for the view is given the new token, which
    // turns the old address off.
    const existing = await DatabaseCalendarFeed.findOne({
      where: { viewId: view.id, userId: user.id },
      lock: t?.LOCK.UPDATE,
      transaction: t,
    });
    const feed = existing
      ? await existing.update({ tokenHash }, { transaction: t })
      : await DatabaseCalendarFeed.create(
          {
            databaseId: view.databaseId,
            viewId: view.id,
            userId: user.id,
            teamId: user.teamId,
            tokenHash,
          },
          { transaction: t }
        );

    const url = new URL(`/api/${icsPath}`, user.team.url);
    url.searchParams.set("token", token);

    ctx.body = {
      data: {
        feed: presentDatabaseCalendarFeed(feed),
        url: url.toString(),
      },
    };
  }
);

router.post(
  "databaseCalendarFeeds.delete",
  auth(),
  validate(T.DatabaseCalendarFeedsDeleteSchema),
  transaction(),
  async (ctx: Context<T.DatabaseCalendarFeedsDeleteReq>) => {
    const { id } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction: t } = ctx;

    // Only the user a feed belongs to may turn it off.
    const feed = await DatabaseCalendarFeed.findOne({
      where: { id, userId: user.id, teamId: user.teamId },
      transaction: t,
    });
    if (!feed) {
      throw NotFoundError("Feed not found");
    }
    await feed.destroy({ transaction: t });

    ctx.body = {
      success: true,
    };
  }
);

router.get(
  icsPath,
  rateLimiter(RateLimiterStrategy.OneThousandPerHour),
  async (ctx: AppContext) => {
    const query = IcsQuerySchema.safeParse(ctx.request.query);
    const calendar = query.success
      ? await loadFeedCalendar(query.data.token, ctx.ip)
      : null;

    // The reason is not given, so that a token cannot be probed.
    if (!calendar) {
      throw NotFoundError();
    }

    ctx.set("Content-Type", "text/calendar; charset=utf-8");
    ctx.set("Cache-Control", "no-store");
    ctx.set("Content-Disposition", 'inline; filename="calendar.ics"');
    ctx.body = calendar;
  }
);

export default router;
