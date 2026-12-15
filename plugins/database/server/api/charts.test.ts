import { randomUUID } from "node:crypto";
import {
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseViewType,
  type DatabaseChartConfig,
  type DatabaseViewConfig,
} from "@shared/types";
import type { User } from "@server/models";
import { DatabaseView, Document, DocumentPropertyValue } from "@server/models";
import { sequelize } from "@server/storage/database";
import {
  buildAdmin,
  buildDatabaseDocument,
  buildUser,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import { generateUrlId } from "@server/utils/url";

const server = getTestServer();

type Group = { id: string; name: string; value: number | null; count: number };

/** A value to store for a row, by property id. */
type RowValue = { propertyId: string; value: unknown };

async function buildDatabase(timezone?: string) {
  const admin = await buildAdmin();
  if (timezone) {
    await admin.update({ timezone });
  }
  const database = await buildDatabaseDocument({
    teamId: admin.teamId,
    userId: admin.id,
  });
  return { admin, database };
}

async function createProperty(
  user: User,
  databaseId: string,
  name: string,
  type: DatabasePropertyType,
  options?: Record<string, unknown>
) {
  const res = await server.post("/api/databaseProperties.create", user, {
    body: { databaseId, name, type, options },
  });
  expect(res.status).toEqual(200);
  return (await res.json()).data as { id: string };
}

async function createChart(
  user: User,
  databaseId: string,
  chart?: DatabaseChartConfig,
  extra: Partial<DatabaseViewConfig> = {},
  type = DatabaseViewType.Chart
) {
  return DatabaseView.create({
    databaseId,
    teamId: user.teamId,
    createdById: user.id,
    name: "Chart",
    type,
    config: { ...extra, ...(chart ? { chart } : {}) },
  });
}

/**
 * Creates rows directly, which is much faster than through the API.
 *
 * @returns the ids of the rows in order.
 */
async function addRows(
  user: User,
  database: Document,
  rows: { title?: string; values?: RowValue[] }[]
) {
  const documents = await Document.bulkCreate(
    rows.map((row, index) => ({
      urlId: generateUrlId(),
      title: row.title ?? `Row ${index}`,
      text: "",
      content: { type: "doc", content: [] },
      editorVersion: "12.0.0",
      teamId: user.teamId,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
      createdById: user.id,
      lastModifiedById: user.id,
      publishedAt: new Date(),
    }))
  );
  const values = documents.flatMap((document, index) =>
    (rows[index].values ?? []).map(({ propertyId, value }) => ({
      documentId: document.id,
      propertyId,
      databaseId: database.id,
      teamId: user.teamId,
      value: value as never,
      valueText: typeof value === "string" ? value : null,
      valueNumber: typeof value === "number" ? value : null,
      valueBoolean: typeof value === "boolean" ? value : null,
      valueIds: Array.isArray(value) ? (value as string[]) : null,
      valueDateStart: value instanceof Date ? value : null,
      valueDateEnd: value instanceof Date ? value : null,
    }))
  );
  await DocumentPropertyValue.bulkCreate(values);
  return documents.map((document) => document.id);
}

async function aggregate(
  user: User,
  databaseId: string,
  viewId: string,
  query?: string
) {
  const res = await server.post("/api/databaseRows.aggregate", user, {
    body: { databaseId, viewId, query },
  });
  const body = await res.json();
  return {
    status: res.status,
    groups: body.data?.groups as Group[],
    total: body.data?.total as number,
  };
}

const choice = (name: string) => ({ id: randomUUID(), name, color: "#123456" });

describe("#databaseRows.aggregate", () => {
  it("should require authentication", async () => {
    const res = await server.post("/api/databaseRows.aggregate", {
      body: {},
    });
    expect(res.status).toEqual(401);
  });

  it("should count and sum more rows than a query returns", async () => {
    const { admin, database } = await buildDatabase();
    const [a, b] = [choice("A"), choice("B")];
    const kind = await createProperty(
      admin,
      database.id,
      "Kind",
      DatabasePropertyType.Select,
      { choices: [b, a] }
    );
    const amount = await createProperty(
      admin,
      database.id,
      "Amount",
      DatabasePropertyType.Number
    );
    await addRows(
      admin,
      database,
      Array.from({ length: 130 }, (_, index) => ({
        values: [
          { propertyId: kind.id, value: [index < 90 ? a.id : b.id] },
          { propertyId: amount.id, value: 2 },
        ],
      }))
    );
    const view = await createChart(admin, database.id, {
      kind: "bar",
      groupPropertyId: kind.id,
      calculation: "sum",
      valuePropertyId: amount.id,
    });

    const result = await aggregate(admin, database.id, view.id);

    expect(result.status).toEqual(200);
    expect(result.total).toEqual(130);
    // The order is the one of the choices.
    expect(result.groups).toEqual([
      { id: b.id, name: "B", color: "#123456", value: 80, count: 40 },
      { id: a.id, name: "A", color: "#123456", value: 180, count: 90 },
    ]);
  });

  it("should count a row in each of its choices once in the total", async () => {
    const { admin, database } = await buildDatabase();
    const [a, b] = [choice("A"), choice("B")];
    const tags = await createProperty(
      admin,
      database.id,
      "Tags",
      DatabasePropertyType.MultiSelect,
      { choices: [a, b] }
    );
    await addRows(admin, database, [
      { values: [{ propertyId: tags.id, value: [a.id, b.id] }] },
      { values: [{ propertyId: tags.id, value: [a.id] }] },
      { values: [{ propertyId: tags.id, value: [] }] },
      {},
    ]);
    const view = await createChart(admin, database.id, {
      kind: "donut",
      groupPropertyId: tags.id,
    });

    const result = await aggregate(admin, database.id, view.id);

    expect(result.total).toEqual(4);
    expect(result.groups.map(({ id, count }) => ({ id, count }))).toEqual([
      { id: a.id, count: 2 },
      { id: b.id, count: 1 },
      { id: "none", count: 2 },
    ]);
    expect(result.groups[2].name).toEqual("");
  });

  it("should combine the groups beyond the maximum", async () => {
    const { admin, database } = await buildDatabase();
    const name = await createProperty(
      admin,
      database.id,
      "Name",
      DatabasePropertyType.Text
    );
    const amount = await createProperty(
      admin,
      database.id,
      "Amount",
      DatabasePropertyType.Number
    );
    const ids = await addRows(
      admin,
      database,
      Array.from({ length: 250 }, (_, index) => ({
        values: [
          {
            propertyId: name.id,
            value: `v${String(index).padStart(3, "0")}`,
          },
          { propertyId: amount.id, value: index },
        ],
      }))
    );
    const view = await createChart(admin, database.id, {
      kind: "bar",
      groupPropertyId: name.id,
      calculation: "average",
      valuePropertyId: amount.id,
    });

    const result = await aggregate(admin, database.id, view.id);

    expect(result.total).toEqual(250);
    expect(result.groups).toHaveLength(200);
    expect(result.groups[0]).toMatchObject({ id: "v000", value: 0 });
    const other = result.groups[199];
    // Rows 199 to 249 are combined, and their average is calculated again.
    expect(other).toMatchObject({ id: "other", name: "", count: 51 });
    expect(other.value).toEqual(224);

    const res = await server.post("/api/databaseRows.chartRows", admin, {
      body: {
        databaseId: database.id,
        viewId: view.id,
        groupId: "other",
        limit: 100,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data).toHaveLength(51);
    const found = new Set(body.data.map((item: { id: string }) => item.id));
    expect(found.has(ids[199])).toEqual(true);
    expect(found.has(ids[198])).toEqual(false);
  });

  it("should apply the filters of the view and the search", async () => {
    const { admin, database } = await buildDatabase();
    const [a, b] = [choice("A"), choice("B")];
    const kind = await createProperty(
      admin,
      database.id,
      "Kind",
      DatabasePropertyType.Select,
      { choices: [a, b] }
    );
    await addRows(admin, database, [
      { title: "50% off", values: [{ propertyId: kind.id, value: [a.id] }] },
      { title: "it's", values: [{ propertyId: kind.id, value: [a.id] }] },
      { title: "plain", values: [{ propertyId: kind.id, value: [b.id] }] },
    ]);
    const filtered = await createChart(
      admin,
      database.id,
      { kind: "bar", groupPropertyId: kind.id },
      {
        filters: [
          {
            propertyId: kind.id,
            operator: DatabaseFilterOperator.Is,
            value: a.id,
          },
        ],
      }
    );

    const byFilter = await aggregate(admin, database.id, filtered.id);
    expect(byFilter.total).toEqual(2);
    expect(byFilter.groups).toHaveLength(1);

    const percent = await aggregate(admin, database.id, filtered.id, "%");
    expect(percent.total).toEqual(1);
    const quote = await aggregate(admin, database.id, filtered.id, "'");
    expect(quote.status).toEqual(200);
    expect(quote.total).toEqual(1);
    const injection = await aggregate(
      admin,
      database.id,
      filtered.id,
      "'; DROP TABLE documents; --"
    );
    expect(injection.status).toEqual(200);
    expect(injection.total).toEqual(0);
  });

  it("should group dates by month and by week", async () => {
    const { admin, database } = await buildDatabase();
    const due = await createProperty(
      admin,
      database.id,
      "Due",
      DatabasePropertyType.Date
    );
    const day = (value: string) => ({
      propertyId: due.id,
      value: new Date(`${value}T00:00:00Z`),
    });
    await addRows(admin, database, [
      { values: [day("2024-01-31")] },
      { values: [day("2024-02-01")] },
      // A Sunday, which ends the week that starts on Monday January 29.
      { values: [day("2024-02-04")] },
      { values: [day("2024-02-05")] },
      {},
    ]);

    const months = await createChart(admin, database.id, {
      kind: "line",
      groupPropertyId: due.id,
    });
    const byMonth = await aggregate(admin, database.id, months.id);
    expect(byMonth.groups.map(({ id, count }) => ({ id, count }))).toEqual([
      { id: "2024-01-01", count: 1 },
      { id: "2024-02-01", count: 3 },
      { id: "none", count: 1 },
    ]);

    const weeks = await createChart(admin, database.id, {
      kind: "line",
      groupPropertyId: due.id,
      dateUnit: "week",
    });
    const byWeek = await aggregate(admin, database.id, weeks.id);
    expect(byWeek.groups.map(({ id, count }) => ({ id, count }))).toEqual([
      { id: "2024-01-29", count: 3 },
      { id: "2024-02-05", count: 1 },
      { id: "none", count: 1 },
    ]);
  });

  it("should group creation times in the time zone of the user", async () => {
    const { admin, database } = await buildDatabase("Asia/Tokyo");
    const created = await createProperty(
      admin,
      database.id,
      "Created",
      DatabasePropertyType.CreatedTime
    );
    const [id] = await addRows(admin, database, [{}]);
    await sequelize.query(
      `UPDATE "documents" SET "createdAt" = '2024-03-31T20:00:00Z' WHERE "id" = '${id}'`
    );
    const view = await createChart(admin, database.id, {
      kind: "bar",
      groupPropertyId: created.id,
    });

    const result = await aggregate(admin, database.id, view.id);

    expect(result.groups.map(({ id: groupId }) => groupId)).toEqual([
      "2024-04-01",
    ]);
  });

  it("should group checkboxes and users", async () => {
    const { admin, database } = await buildDatabase();
    const done = await createProperty(
      admin,
      database.id,
      "Done",
      DatabasePropertyType.Checkbox
    );
    const author = await createProperty(
      admin,
      database.id,
      "Author",
      DatabasePropertyType.CreatedBy
    );
    await addRows(admin, database, [
      { values: [{ propertyId: done.id, value: true }] },
      {},
    ]);

    const checks = await createChart(admin, database.id, {
      kind: "donut",
      groupPropertyId: done.id,
    });
    const byCheck = await aggregate(admin, database.id, checks.id);
    expect(byCheck.groups.map(({ id, count }) => ({ id, count }))).toEqual([
      { id: "false", count: 1 },
      { id: "true", count: 1 },
    ]);

    const authors = await createChart(admin, database.id, {
      kind: "donut",
      groupPropertyId: author.id,
    });
    const byAuthor = await aggregate(admin, database.id, authors.id);
    expect(byAuthor.groups).toEqual([
      expect.objectContaining({ id: admin.id, name: admin.name, count: 2 }),
    ]);
  });

  it("should order the groups by value", async () => {
    const { admin, database } = await buildDatabase();
    const name = await createProperty(
      admin,
      database.id,
      "Name",
      DatabasePropertyType.Text
    );
    const amount = await createProperty(
      admin,
      database.id,
      "Amount",
      DatabasePropertyType.Number
    );
    await addRows(admin, database, [
      {
        values: [
          { propertyId: name.id, value: "a" },
          { propertyId: amount.id, value: 5 },
        ],
      },
      {
        values: [
          { propertyId: name.id, value: "b" },
          { propertyId: amount.id, value: 9 },
        ],
      },
      { values: [{ propertyId: name.id, value: "c" }] },
    ]);
    const config: DatabaseChartConfig = {
      kind: "bar",
      groupPropertyId: name.id,
      calculation: "max",
      valuePropertyId: amount.id,
    };

    const asc = await createChart(admin, database.id, {
      ...config,
      sort: "asc",
    });
    const ascending = await aggregate(admin, database.id, asc.id);
    expect(ascending.groups.map((group) => [group.id, group.value])).toEqual([
      ["a", 5],
      ["b", 9],
      ["c", null],
    ]);

    const desc = await createChart(admin, database.id, {
      ...config,
      sort: "desc",
    });
    const descending = await aggregate(admin, database.id, desc.id);
    expect(descending.groups.map((group) => group.id)).toEqual(["b", "a", "c"]);
  });

  it("should not fail for properties that were deleted", async () => {
    const { admin, database } = await buildDatabase();
    await addRows(admin, database, [{}, {}]);
    const view = await createChart(admin, database.id, {
      kind: "bar",
      groupPropertyId: randomUUID(),
      calculation: "sum",
      valuePropertyId: randomUUID(),
    });

    const result = await aggregate(admin, database.id, view.id);

    expect(result.status).toEqual(200);
    expect(result.total).toEqual(2);
    expect(result.groups).toEqual([
      expect.objectContaining({ id: "all", name: "", value: 2, count: 2 }),
    ]);

    const chartRows = await server.post("/api/databaseRows.chartRows", admin, {
      body: { databaseId: database.id, viewId: view.id, groupId: "all" },
    });
    expect((await chartRows.json()).data).toHaveLength(2);
  });

  it("should not read a database the user cannot read", async () => {
    const { admin, database } = await buildDatabase();
    const view = await createChart(admin, database.id, { kind: "bar" });
    const stranger = await buildUser();

    const res = await server.post("/api/databaseRows.aggregate", stranger, {
      body: { databaseId: database.id, viewId: view.id },
    });

    expect([403, 404]).toContain(res.status);
  });

  it("should reject a view that is not a chart", async () => {
    const { admin, database } = await buildDatabase();
    const view = await createChart(
      admin,
      database.id,
      undefined,
      {},
      DatabaseViewType.Table
    );

    const res = await server.post("/api/databaseRows.aggregate", admin, {
      body: { databaseId: database.id, viewId: view.id },
    });
    expect(res.status).toEqual(400);

    const rows = await server.post("/api/databaseRows.chartRows", admin, {
      body: { databaseId: database.id, viewId: view.id, groupId: "all" },
    });
    expect(rows.status).toEqual(400);
  });
});

describe("#databaseRows.chartRows", () => {
  it("should list the rows of a group", async () => {
    const { admin, database } = await buildDatabase();
    const [a, b] = [choice("A"), choice("B")];
    const kind = await createProperty(
      admin,
      database.id,
      "Kind",
      DatabasePropertyType.Select,
      { choices: [a, b] }
    );
    const ids = await addRows(admin, database, [
      { title: "One", values: [{ propertyId: kind.id, value: [a.id] }] },
      { title: "Two", values: [{ propertyId: kind.id, value: [b.id] }] },
      { title: "Three", values: [{ propertyId: kind.id, value: [a.id] }] },
      { title: "Four" },
    ]);
    const view = await createChart(admin, database.id, {
      kind: "bar",
      groupPropertyId: kind.id,
    });
    const rowsOf = async (groupId: string, limit?: number) => {
      const res = await server.post("/api/databaseRows.chartRows", admin, {
        body: { databaseId: database.id, viewId: view.id, groupId, limit },
      });
      expect(res.status).toEqual(200);
      return ((await res.json()).data as { id: string; title: string }[]).map(
        (row) => row.title
      );
    };

    expect((await rowsOf(a.id)).sort()).toEqual(["One", "Three"]);
    expect(await rowsOf(b.id)).toEqual(["Two"]);
    expect(await rowsOf("none")).toEqual(["Four"]);
    expect(await rowsOf(a.id, 1)).toHaveLength(1);
    expect(await rowsOf("other")).toEqual([]);
    expect(ids).toHaveLength(4);
  });

  it("should reject a limit beyond the maximum", async () => {
    const { admin, database } = await buildDatabase();
    const view = await createChart(admin, database.id, { kind: "bar" });

    const res = await server.post("/api/databaseRows.chartRows", admin, {
      body: {
        databaseId: database.id,
        viewId: view.id,
        groupId: "all",
        limit: 101,
      },
    });
    expect(res.status).toEqual(400);
  });
});
