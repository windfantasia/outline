import { randomUUID } from "node:crypto";
import { CollectionPermission, DatabasePropertyType } from "@shared/types";
import {
  buildCollection,
  buildDatabaseDocument,
  buildDocument,
} from "@server/test/factories";
import { buildOAuthUser, callMcpTool } from "@server/test/McpHelper";
import { getTestServer } from "@server/test/support";

const server = getTestServer();

type Row = {
  id: string;
  title: string;
  url: string;
  properties: Record<string, unknown>;
};

/**
 * Creates a database with a set of properties, owned by an admin who has an
 * access token for MCP.
 *
 * @returns the admin, the token, the collection, the document of the database
 * and the created properties.
 */
async function buildDatabase() {
  const { user, accessToken } = await buildOAuthUser({ role: "admin" });
  const collection = await buildCollection({
    teamId: user.teamId,
    userId: user.id,
  });
  const database = await buildDatabaseDocument({
    teamId: user.teamId,
    userId: user.id,
    collectionId: collection.id,
  });
  const create = async (body: Record<string, unknown>) => {
    const res = await server.post("/api/databaseProperties.create", user, {
      body: { databaseId: database.id, ...body },
    });
    expect(res.status).toEqual(200);
    return (await res.json()).data as { id: string };
  };

  const status = await create({
    name: "Status",
    type: DatabasePropertyType.Select,
    options: {
      choices: [
        { id: randomUUID(), name: "Todo" },
        { id: randomUUID(), name: "Done" },
      ],
    },
  });
  const points = await create({
    name: "Points",
    type: DatabasePropertyType.Number,
  });
  const due = await create({ name: "Due", type: DatabasePropertyType.Date });
  const owner = await create({
    name: "Owner",
    type: DatabasePropertyType.Person,
  });
  const blocks = await create({
    name: "Blocks",
    type: DatabasePropertyType.Relation,
  });
  const double = await create({
    name: "Double",
    type: DatabasePropertyType.Formula,
    options: { formula: `prop("${points.id}") * 2` },
  });

  return {
    user,
    accessToken,
    collection,
    database,
    properties: { status, points, due, owner, blocks, double },
  };
}

/**
 * Reads the single object a tool returned.
 *
 * @param res the response of the tool call.
 * @returns the parsed object.
 */
function parse<T>(res: Awaited<ReturnType<typeof callMcpTool>>): T {
  expect(res?.result?.isError).toBeFalsy();
  return JSON.parse(res?.result?.content?.[0]?.text ?? "{}") as T;
}

/**
 * Creates a row through the tool.
 *
 * @param accessToken the token of the user who creates the row.
 * @param databaseId the database to create the row in.
 * @param title the title of the row.
 * @param values the values of the row by property name.
 * @returns the created row.
 */
async function createRow(
  accessToken: string,
  databaseId: string,
  title: string,
  values: Record<string, unknown>
) {
  return parse<Row>(
    await callMcpTool(server, accessToken, "create_database_row", {
      databaseId,
      title,
      values,
    })
  );
}

describe("database tools", () => {
  it("list_database_properties returns properties and views", async () => {
    const { accessToken, database } = await buildDatabase();

    const data = parse<{
      properties: {
        name: string;
        type: string;
        choices?: { name: string }[];
        canSet: boolean;
      }[];
      views: { id: string; type: string }[];
    }>(
      await callMcpTool(server, accessToken, "list_database_properties", {
        databaseId: database.id,
      })
    );

    expect(data.properties.map((property) => property.name)).toEqual([
      "Status",
      "Points",
      "Due",
      "Owner",
      "Blocks",
      "Double",
    ]);
    expect(data.properties[0].choices?.map((choice) => choice.name)).toEqual([
      "Todo",
      "Done",
    ]);
    expect(data.properties[0].canSet).toBe(true);
    expect(data.properties[5].canSet).toBe(false);
    expect(data.views.length).toBeGreaterThanOrEqual(1);
  });

  it("create_database_row stores values given by name", async () => {
    const { user, accessToken, database } = await buildDatabase();
    const other = await createRow(accessToken, database.id, "Other", {});

    const row = await createRow(accessToken, database.id, "First", {
      status: "done",
      Points: 3,
      Due: "2026-03-01 → 2026-03-05",
      Owner: [user.email],
      Blocks: [other.id],
    });

    expect(row.title).toEqual("First");
    expect(row.url).toMatch(/^https?:\/\//);
    expect(row.properties.Status).toEqual("Done");
    expect(row.properties.Points).toEqual(3);
    expect(row.properties.Due).toEqual("2026-03-01 → 2026-03-05");
    expect(row.properties.Owner).toEqual(user.name);
    expect(row.properties.Blocks).toEqual([{ id: other.id, title: "Other" }]);
    expect(row.properties.Double).toEqual("6");
  });

  it("create_database_row rejects unknown properties and choices", async () => {
    const { accessToken, database } = await buildDatabase();

    const unknown = await callMcpTool(
      server,
      accessToken,
      "create_database_row",
      { databaseId: database.id, title: "Row", values: { Nope: "x" } }
    );
    expect(unknown?.result?.isError).toBe(true);

    const choice = await callMcpTool(
      server,
      accessToken,
      "create_database_row",
      { databaseId: database.id, title: "Row", values: { Status: "Later" } }
    );
    expect(choice?.result?.isError).toBe(true);
    expect(choice?.result?.content?.[0]?.text).toContain("Todo");

    const computed = await callMcpTool(
      server,
      accessToken,
      "create_database_row",
      { databaseId: database.id, title: "Row", values: { Double: 4 } }
    );
    expect(computed?.result?.isError).toBe(true);

    const rows = parse<{ total: number }>(
      await callMcpTool(server, accessToken, "query_database_rows", {
        databaseId: database.id,
      })
    );
    expect(rows.total).toEqual(0);
  });

  it("query_database_rows filters and sorts by property name", async () => {
    const { accessToken, database } = await buildDatabase();
    await createRow(accessToken, database.id, "A", {
      Status: "Todo",
      Points: 5,
    });
    await createRow(accessToken, database.id, "B", {
      Status: "Done",
      Points: 1,
    });
    await createRow(accessToken, database.id, "C", {
      Status: "Todo",
      Points: 2,
    });

    const filtered = parse<{ total: number; rows: Row[] }>(
      await callMcpTool(server, accessToken, "query_database_rows", {
        databaseId: database.id,
        filters: [{ property: "Status", operator: "is", value: "Todo" }],
        sorts: [{ property: "Points", direction: "asc" }],
      })
    );
    expect(filtered.total).toEqual(2);
    expect(filtered.rows.map((row) => row.title)).toEqual(["C", "A"]);
    expect(filtered.rows[0].properties.Double).toEqual("4");

    const byTitle = parse<{ rows: Row[] }>(
      await callMcpTool(server, accessToken, "query_database_rows", {
        databaseId: database.id,
        filters: [{ property: "title", operator: "contains", value: "B" }],
      })
    );
    expect(byTitle.rows.map((row) => row.title)).toEqual(["B"]);

    const paged = parse<{ total: number; rows: Row[] }>(
      await callMcpTool(server, accessToken, "query_database_rows", {
        databaseId: database.id,
        sorts: [{ property: "title", direction: "desc" }],
        limit: 1,
        offset: 1,
      })
    );
    expect(paged.total).toEqual(3);
    expect(paged.rows.map((row) => row.title)).toEqual(["B"]);
  });

  it("update_database_row sets and clears values", async () => {
    const { accessToken, database } = await buildDatabase();
    const row = await createRow(accessToken, database.id, "Row", {
      Status: "Todo",
      Points: 2,
    });

    const updated = parse<Row>(
      await callMcpTool(server, accessToken, "update_database_row", {
        documentId: row.id,
        values: { Status: "Done", Points: null },
      })
    );
    expect(updated.properties.Status).toEqual("Done");
    expect(updated.properties.Points).toBeNull();

    const read = parse<Row>(
      await callMcpTool(server, accessToken, "get_database_row", {
        documentId: row.id,
      })
    );
    expect(read.properties.Status).toEqual("Done");
    expect(read.properties.Points).toBeNull();
  });

  it("does not let a reader write or an outsider read", async () => {
    const { user, accessToken, collection, database } = await buildDatabase();
    const row = await createRow(accessToken, database.id, "Row", {});

    const priv = await buildCollection({
      teamId: user.teamId,
      userId: user.id,
      permission: null,
    });
    const secret = await buildDocument({
      title: "Secret",
      teamId: user.teamId,
      userId: user.id,
      collectionId: priv.id,
    });
    const secretDatabase = await buildDatabaseDocument({
      teamId: user.teamId,
      userId: user.id,
      collectionId: priv.id,
    });

    const member = await buildOAuthUser({ teamId: user.teamId });
    const outside = await callMcpTool(
      server,
      member.accessToken,
      "query_database_rows",
      { databaseId: secretDatabase.id }
    );
    expect(outside?.result?.isError).toBe(true);
    const outsideRow = await callMcpTool(
      server,
      member.accessToken,
      "get_database_row",
      { documentId: secret.id }
    );
    expect(outsideRow?.result?.isError).toBe(true);

    collection.permission = CollectionPermission.Read;
    await collection.save();
    const write = await callMcpTool(
      server,
      member.accessToken,
      "update_database_row",
      { documentId: row.id, values: { Points: 1 } }
    );
    expect(write?.result?.isError).toBe(true);
    const create = await callMcpTool(
      server,
      member.accessToken,
      "create_database_row",
      { databaseId: database.id, title: "No" }
    );
    expect(create?.result?.isError).toBe(true);

    const read = parse<Row>(
      await callMcpTool(server, member.accessToken, "get_database_row", {
        documentId: row.id,
      })
    );
    expect(read.title).toEqual("Row");
  });

  it("treats sub-items as rows and rows of a nested database as separate", async () => {
    const { user, accessToken, collection, database } = await buildDatabase();
    const parent = await createRow(accessToken, database.id, "Parent", {});
    const child = parse<Row & { databaseId: string; parentDocumentId: string }>(
      await callMcpTool(server, accessToken, "create_database_row", {
        databaseId: database.id,
        title: "Child",
        parentDocumentId: parent.id,
      })
    );
    expect(child.databaseId).toEqual(database.id);
    expect(child.parentDocumentId).toEqual(parent.id);

    // A database nested under a row is not a row of the outer database.
    const inner = await buildDatabaseDocument({
      teamId: user.teamId,
      userId: user.id,
      collectionId: collection.id,
      parentDocumentId: parent.id,
    });
    const innerRow = await createRow(accessToken, inner.id, "Inner", {});
    const read = parse<Row & { databaseId: string }>(
      await callMcpTool(server, accessToken, "get_database_row", {
        documentId: innerRow.id,
      })
    );
    expect(read.databaseId).toEqual(inner.id);

    const rows = parse<{ total: number; rows: Row[] }>(
      await callMcpTool(server, accessToken, "query_database_rows", {
        databaseId: database.id,
      })
    );
    expect(rows.rows.map((row) => row.title).sort()).toEqual([
      "Child",
      "Parent",
    ]);

    // A database document is not a row.
    const notRow = await callMcpTool(server, accessToken, "get_database_row", {
      documentId: inner.id,
    });
    expect(notRow?.result?.isError).toBe(true);
  });
});
