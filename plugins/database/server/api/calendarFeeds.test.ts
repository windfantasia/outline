import { QueryTypes } from "sequelize";
import {
  DatabaseFeatureValidation,
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseViewType,
} from "@shared/types";
import type { User } from "@server/models";
import {
  Collection,
  DatabaseCalendarFeed,
  DatabaseView,
  Document,
  Event,
} from "@server/models";
import {
  buildAdmin,
  buildDatabaseDocument,
  buildUser,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import { sequelize } from "@server/storage/database";

const server = getTestServer();

/**
 * Sends a request to the API and returns the data of the response.
 *
 * @param path the path of the route below the API.
 * @param user the user sending the request.
 * @param body the body of the request.
 * @returns the data of the response.
 */
async function post(path: string, user: User, body: Record<string, unknown>) {
  const res = await server.post(`/api/${path}`, user, { body });
  expect(res.status).toEqual(200);
  return (await res.json()).data;
}

/**
 * Creates a database with a date and a number property, a calendar view of
 * the date and rows in a collection that every member of the team can edit.
 *
 * @returns the admin, a member, the database, its properties and the view.
 */
async function buildCalendar() {
  const admin = await buildAdmin();
  const member = await buildUser({ teamId: admin.teamId });
  const database = await buildDatabaseDocument({
    teamId: admin.teamId,
    userId: admin.id,
  });
  const date = await post("databaseProperties.create", admin, {
    databaseId: database.id,
    name: "When",
    type: DatabasePropertyType.Date,
    options: { includeTime: true },
  });
  const estimate = await post("databaseProperties.create", admin, {
    databaseId: database.id,
    name: "Estimate",
    type: DatabasePropertyType.Number,
  });
  const view = await post("databaseViews.create", admin, {
    databaseId: database.id,
    name: "Calendar",
    type: DatabaseViewType.Calendar,
    config: { datePropertyId: date.id },
  });
  return { admin, member, database, date, estimate, view };
}

/**
 * Creates a row of a database through the API.
 *
 * @param user the user creating the row.
 * @param databaseId the database of the row.
 * @param title the title of the row.
 * @param values the values of the row by property id.
 * @returns the document of the row.
 */
async function createRow(
  user: User,
  databaseId: string,
  title: string,
  values: Record<string, unknown>
) {
  const data = await post("databaseRows.create", user, {
    databaseId,
    title,
    values,
  });
  return data.document;
}

/**
 * Creates a feed of a view and returns its token.
 *
 * @param user the user the feed belongs to.
 * @param viewId the view of the feed.
 * @returns the feed, its address and its token.
 */
async function createFeed(user: User, viewId: string) {
  const data = await post("databaseCalendarFeeds.create", user, { viewId });
  const url = new URL(data.url);
  return {
    feed: data.feed,
    url,
    token: url.searchParams.get("token") ?? "",
  };
}

/**
 * Requests the iCalendar file of a feed.
 *
 * @param token the token of the feed.
 * @returns the response.
 */
function fetchFeed(token: string) {
  return server.get(
    `/api/databaseCalendarFeeds.ics?token=${encodeURIComponent(token)}`
  );
}

describe("#databaseCalendarFeeds.create", () => {
  it("should require authentication", async () => {
    const res = await server.post("/api/databaseCalendarFeeds.create", {
      body: { viewId: "a6e8e5b2-4a1c-4d6e-9e3f-0a1b2c3d4e5f" },
    });
    expect(res.status).toEqual(401);
  });

  it("should give the address once and store only the hash", async () => {
    const { member, view } = await buildCalendar();
    const { feed, url, token } = await createFeed(member, view.id);

    expect(url.pathname).toEqual("/api/databaseCalendarFeeds.ics");
    expect(token.length).toBeGreaterThanOrEqual(43);
    expect(feed).toEqual({
      id: feed.id,
      viewId: view.id,
      databaseId: view.databaseId,
      createdAt: feed.createdAt,
    });

    const rows = await sequelize.query<Record<string, unknown>>(
      `SELECT * FROM database_calendar_feeds WHERE id = :id`,
      { replacements: { id: feed.id }, type: QueryTypes.SELECT }
    );
    expect(rows).toHaveLength(1);
    for (const value of Object.values(rows[0])) {
      expect(String(value)).not.toContain(token);
    }
    expect(rows[0].tokenHash).toEqual(DatabaseCalendarFeed.hashToken(token));

    const list = await server.post("/api/databaseCalendarFeeds.list", member, {
      body: { viewId: view.id },
    });
    const text = await list.text();
    expect(list.status).toEqual(200);
    expect(text).not.toContain(token);
    expect(text).not.toContain(DatabaseCalendarFeed.hashToken(token));
    expect(JSON.parse(text).data).toEqual([feed]);

    // No event records the feed, so that neither the token nor its hash is
    // kept elsewhere.
    expect(await Event.count({ where: { modelId: feed.id } })).toEqual(0);
  });

  it("should replace the token of the feed of the user", async () => {
    const { member, view } = await buildCalendar();
    const first = await createFeed(member, view.id);
    const second = await createFeed(member, view.id);

    expect(second.feed.id).toEqual(first.feed.id);
    expect(second.token).not.toEqual(first.token);
    expect((await fetchFeed(first.token)).status).toEqual(404);
    expect((await fetchFeed(second.token)).status).toEqual(200);
  });

  it("should reject a view that is not a calendar or a timeline", async () => {
    const { admin, database } = await buildCalendar();
    const table = await post("databaseViews.create", admin, {
      databaseId: database.id,
      name: "Table",
      type: DatabaseViewType.Table,
    });

    const res = await server.post("/api/databaseCalendarFeeds.create", admin, {
      body: { viewId: table.id },
    });
    expect(res.status).toEqual(400);

    const list = await server.post("/api/databaseCalendarFeeds.list", admin, {
      body: { viewId: table.id },
    });
    expect(list.status).toEqual(400);
  });

  it("should allow a timeline view", async () => {
    const { admin, database } = await buildCalendar();
    const timeline = await post("databaseViews.create", admin, {
      databaseId: database.id,
      name: "Timeline",
      type: DatabaseViewType.Timeline,
    });

    const { token } = await createFeed(admin, timeline.id);
    expect((await fetchFeed(token)).status).toEqual(200);
  });

  it("should not allow a user who cannot read the database", async () => {
    const { view } = await buildCalendar();
    const outsider = await buildUser();

    const res = await server.post(
      "/api/databaseCalendarFeeds.create",
      outsider,
      { body: { viewId: view.id } }
    );
    expect(res.status).toEqual(404);
  });
});

describe("#databaseCalendarFeeds.list", () => {
  it("should list only the feeds of the user", async () => {
    const { admin, member, view } = await buildCalendar();
    const { feed } = await createFeed(member, view.id);
    await createFeed(admin, view.id);

    const data = await post("databaseCalendarFeeds.list", member, {
      viewId: view.id,
    });
    expect(data).toEqual([feed]);
  });
});

describe("#databaseCalendarFeeds.delete", () => {
  it("should turn the feed off", async () => {
    const { member, view } = await buildCalendar();
    const { feed, token } = await createFeed(member, view.id);

    await post("databaseCalendarFeeds.delete", member, { id: feed.id });

    expect(
      await DatabaseCalendarFeed.count({ where: { id: feed.id } })
    ).toEqual(0);
    expect((await fetchFeed(token)).status).toEqual(404);
  });

  it("should not delete the feed of another user", async () => {
    const { admin, member, view } = await buildCalendar();
    const { feed, token } = await createFeed(member, view.id);

    const res = await server.post("/api/databaseCalendarFeeds.delete", admin, {
      body: { id: feed.id },
    });
    expect(res.status).toEqual(404);
    expect((await fetchFeed(token)).status).toEqual(200);
  });
});

describe("#databaseCalendarFeeds.ics", () => {
  it("should publish the rows with a date as events", async () => {
    const { member, database, date, view } = await buildCalendar();
    const launch = await createRow(member, database.id, "Launch, 한글", {
      [date.id]: { start: "2024-01-30", end: "2024-01-31", time: false },
    });
    const call = await createRow(member, database.id, "Call", {
      [date.id]: { start: "2024-02-01T09:30:00+09:00", time: true },
    });
    await createRow(member, database.id, "Someday", {});
    const { token } = await createFeed(member, view.id);

    const res = await fetchFeed(token);
    const text = await res.text();

    expect(res.status).toEqual(200);
    expect(res.headers.get("Content-Type")).toEqual(
      "text/calendar; charset=utf-8"
    );
    expect(res.headers.get("Cache-Control")).toEqual("no-store");
    expect(text.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);

    const lines = text.split("\r\n");
    expect(lines).toContain("SUMMARY:Launch\\, 한글");
    expect(lines).toContain("DTSTART;VALUE=DATE:20240130");
    expect(lines).toContain("DTEND;VALUE=DATE:20240201");
    expect(lines).toContain("SUMMARY:Call");
    expect(lines).toContain("DTSTART:20240201T003000Z");
    expect(lines).toContain("DTEND:20240201T003000Z");
    expect(text).not.toContain("Someday");
    expect(lines.filter((line) => line === "BEGIN:VEVENT")).toHaveLength(2);

    // Folded lines are joined again before they are compared.
    const unfolded = text.replace(/\r\n /g, "");
    expect(unfolded).toContain(`UID:${launch.id}@`);
    expect(unfolded).toContain(`UID:${call.id}@`);
    expect(unfolded).toMatch(
      new RegExp(`URL:https?://[^\\r\\n]+${launch.url}`)
    );
  });

  it("should apply the filters of the view", async () => {
    const { admin, member, database, date, estimate, view } =
      await buildCalendar();
    await post("databaseViews.update", admin, {
      id: view.id,
      config: {
        datePropertyId: date.id,
        filters: [
          {
            propertyId: estimate.id,
            operator: DatabaseFilterOperator.GreaterThan,
            value: 0,
          },
        ],
      },
    });
    await createRow(member, database.id, "Large", {
      [date.id]: { start: "2024-01-02", time: false },
      [estimate.id]: 3,
    });
    await createRow(member, database.id, "Small", {
      [date.id]: { start: "2024-01-03", time: false },
      [estimate.id]: 0,
    });
    const { token } = await createFeed(member, view.id);

    const text = await (await fetchFeed(token)).text();
    expect(text).toContain("SUMMARY:Large");
    expect(text).not.toContain("SUMMARY:Small");
  });

  it("should limit the number of events", async () => {
    const { member, database, date, view } = await buildCalendar();
    for (const day of ["01", "02", "03"]) {
      await createRow(member, database.id, `Day ${day}`, {
        [date.id]: { start: `2024-01-${day}`, time: false },
      });
    }
    const { token } = await createFeed(member, view.id);

    const limit = DatabaseFeatureValidation.maxFeedEvents;
    expect(limit).toEqual(2000);
    DatabaseFeatureValidation.maxFeedEvents = 2;
    try {
      const text = await (await fetchFeed(token)).text();
      expect(
        text.split("\r\n").filter((l) => l === "BEGIN:VEVENT")
      ).toHaveLength(2);
    } finally {
      DatabaseFeatureValidation.maxFeedEvents = limit;
    }
  });

  it("should reject a token that is unknown or missing", async () => {
    expect((await fetchFeed("unknown")).status).toEqual(404);
    const res = await server.get("/api/databaseCalendarFeeds.ics");
    expect(res.status).toEqual(404);
  });

  it("should reject the feed once the user cannot read the database", async () => {
    const { member, database, view } = await buildCalendar();
    const { token } = await createFeed(member, view.id);
    expect((await fetchFeed(token)).status).toEqual(200);

    const collection = await Collection.findByPk(database.collectionId ?? "", {
      rejectOnEmpty: true,
    });
    await collection.update({ permission: null });

    expect((await fetchFeed(token)).status).toEqual(404);
  });

  it("should reject the feed of a suspended user", async () => {
    const { member, view } = await buildCalendar();
    const { token } = await createFeed(member, view.id);

    await member.update({ suspendedAt: new Date() });

    expect((await fetchFeed(token)).status).toEqual(404);
  });

  it("should reject the feed of a deleted or archived database", async () => {
    const { admin, member, database, view } = await buildCalendar();
    const archived = await createFeed(member, view.id);
    const deleted = await createFeed(admin, view.id);

    await Document.update(
      { archivedAt: new Date() },
      { where: { id: database.id } }
    );
    expect((await fetchFeed(archived.token)).status).toEqual(404);

    await Document.update(
      { archivedAt: null, deletedAt: new Date() },
      { where: { id: database.id } }
    );
    expect((await fetchFeed(deleted.token)).status).toEqual(404);
  });

  it("should reject the feed of a view that is no longer a calendar", async () => {
    const { member, view } = await buildCalendar();
    const { token } = await createFeed(member, view.id);

    await DatabaseView.update(
      { type: DatabaseViewType.Table },
      { where: { id: view.id } }
    );

    expect((await fetchFeed(token)).status).toEqual(404);
  });
});
