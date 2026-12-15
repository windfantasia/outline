import { CollectionPermission } from "@shared/types";
import { Document } from "@server/models";
import {
  buildCollection,
  buildDatabaseDocument,
  buildDocument,
} from "@server/test/factories";
import { buildOAuthUser, callMcpTool } from "@server/test/McpHelper";
import { getTestServer } from "@server/test/support";

const server = getTestServer();

type Result = Awaited<ReturnType<typeof callMcpTool>>;

/**
 * Reads the single object a tool returned.
 *
 * @param res the response of the tool call.
 * @returns the parsed object.
 */
function parse<T>(res: Result): T {
  expect(res?.result?.content?.[0]?.text).toBeDefined();
  expect(res?.result?.isError, res?.result?.content?.[0]?.text).toBeFalsy();
  return JSON.parse(res?.result?.content?.[0]?.text ?? "{}") as T;
}

/**
 * Reads the list a tool returned, one item per content block.
 *
 * @param res the response of the tool call.
 * @returns the parsed items.
 */
function parseList<T>(res: Result): T[] {
  expect(res?.result?.isError, res?.result?.content?.[0]?.text).toBeFalsy();
  const content = res?.result?.content ?? [];
  if (content.length === 1 && content[0]?.text === "[]") {
    return [];
  }
  return content.map((item) => JSON.parse(item.text ?? "{}") as T);
}

/**
 * Creates a database in a collection, owned by an admin who has an access
 * token for MCP, and a function that calls a tool on that database.
 *
 * @returns the admin, the token, the collection, the document of the database
 * and the function.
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
  const call = (tool: string, args: Record<string, unknown> = {}) =>
    callMcpTool(server, accessToken, tool, {
      databaseId: database.id,
      ...args,
    });
  return { user, accessToken, collection, database, call };
}

type Property = {
  id: string;
  name: string;
  type: string;
  choices?: { name: string; group?: string }[];
  formula?: string;
  rollupRelation?: string;
  rollupTarget?: string;
  rollupCalculation?: string;
  prefix?: string;
};

type Row = { id: string; title: string; properties: Record<string, unknown> };

describe("database property tools", () => {
  it("creates, updates and deletes properties by name", async () => {
    const { call, accessToken } = await buildDatabase();

    const status = parse<Property>(
      await call("create_database_property", {
        name: "Stage",
        type: "select",
        choices: [{ name: "Todo" }, { name: "Done" }],
      })
    );
    expect(status.choices?.map((choice) => choice.name)).toEqual([
      "Todo",
      "Done",
    ]);

    const row = parse<Row>(
      await call("create_database_row", {
        title: "Row",
        values: { Stage: "Todo" },
      })
    );
    expect(row.properties.Stage).toEqual("Todo");

    // Renaming a choice by replacing it removes the old one from rows, a
    // choice that keeps its name keeps its values.
    const updated = parse<Property>(
      await call("update_database_property", {
        property: "stage",
        name: "Status",
        choices: [{ name: "Todo" }, { name: "Doing" }],
      })
    );
    expect(updated.name).toEqual("Status");
    expect(updated.choices?.map((choice) => choice.name)).toEqual([
      "Todo",
      "Doing",
    ]);
    const read = parse<Row>(
      await callMcpTool(server, accessToken, "get_database_row", {
        documentId: row.id,
      })
    );
    expect(read.properties.Status).toEqual("Todo");

    const duplicate = await call("create_database_property", {
      name: "status",
      type: "text",
    });
    expect(duplicate?.result?.isError).toBe(true);

    parse(await call("delete_database_property", { property: "Status" }));
    const listed = parse<{ properties: Property[] }>(
      await call("list_database_properties")
    );
    expect(listed.properties).toEqual([]);
  });

  it("creates formula and rollup properties from names", async () => {
    const { call } = await buildDatabase();
    parse(
      await call("create_database_property", { name: "Points", type: "number" })
    );
    parse(
      await call("create_database_property", {
        name: "Blocks",
        type: "relation",
      })
    );
    const formula = parse<Property>(
      await call("create_database_property", {
        name: "Double",
        type: "formula",
        formula: 'prop("Points") * 2',
      })
    );
    expect(formula.formula).toEqual('prop("Points") * 2');

    const rollup = parse<Property>(
      await call("create_database_property", {
        name: "Blocked points",
        type: "rollup",
        rollupRelation: "Blocks",
        rollupTarget: "Points",
        rollupCalculation: "sum",
      })
    );
    expect(rollup.rollupRelation).toEqual("Blocks");
    expect(rollup.rollupTarget).toEqual("Points");
    expect(rollup.rollupCalculation).toEqual("sum");

    const a = parse<Row>(
      await call("create_database_row", { title: "A", values: { Points: 4 } })
    );
    const b = parse<Row>(
      await call("create_database_row", {
        title: "B",
        values: { Points: 1, Blocks: [a.id] },
      })
    );
    expect(b.properties.Double).toEqual("2");
    expect(b.properties["Blocked points"]).toEqual("4");

    const changed = parse<Property>(
      await call("update_database_property", {
        property: "Double",
        formula: 'prop("Points") * 3',
      })
    );
    expect(changed.formula).toEqual('prop("Points") * 3');

    const broken = await call("update_database_property", {
      property: "Double",
      formula: 'prop("Missing") * 3',
    });
    expect(broken?.result?.isError).toBe(true);
  });

  it("does not let a read only member change properties", async () => {
    const { user, collection, database } = await buildDatabase();
    collection.permission = CollectionPermission.Read;
    await collection.save();
    const member = await buildOAuthUser({ teamId: user.teamId });

    const res = await callMcpTool(
      server,
      member.accessToken,
      "create_database_property",
      { databaseId: database.id, name: "Nope", type: "text" }
    );
    expect(res?.result?.isError).toBe(true);
  });
});

describe("database view tools", () => {
  it("creates, updates, lists and deletes views by property name", async () => {
    const { call, database } = await buildDatabase();
    parse(
      await call("create_database_property", {
        name: "Status",
        type: "status",
        choices: [
          { name: "Todo", group: "todo" },
          { name: "Done", group: "done" },
        ],
      })
    );
    parse(
      await call("create_database_property", { name: "Due", type: "date" })
    );
    parse(
      await call("create_database_property", { name: "Points", type: "number" })
    );

    type View = {
      id: string;
      name: string;
      type: string;
      url: string;
      config: Record<string, unknown>;
    };

    const board = parse<View>(
      await call("create_database_view", {
        name: "Board",
        type: "board",
        groupBy: "Status",
        filters: [
          { property: "Status", operator: "is", value: "Todo" },
          {
            operator: "or",
            filters: [
              { property: "Points", operator: "gt", value: 1 },
              { property: "title", operator: "contains", value: "x" },
            ],
          },
        ],
        sorts: [{ property: "Points", direction: "desc" }],
        visibleProperties: ["Points", "Due"],
      })
    );
    expect(board.type).toEqual("board");
    expect(board.url).toContain(`${database.path}?view=${board.id}`);
    expect(board.config.groupBy).toEqual("Status");
    expect(board.config.visibleProperties).toEqual(["Points", "Due"]);
    expect(board.config.filters).toEqual([
      { property: "Status", operator: "is", value: "Todo" },
      {
        operator: "or",
        filters: [
          { property: "Points", operator: "gt", value: 1 },
          { property: "title", operator: "contains", value: "x" },
        ],
      },
    ]);

    await call("create_database_row", {
      title: "x",
      values: { Status: "Todo", Points: 0 },
    });
    await call("create_database_row", {
      title: "y",
      values: { Status: "Todo", Points: 0 },
    });
    const rows = parse<{ total: number; rows: Row[] }>(
      await call("query_database_rows", { viewId: board.id })
    );
    expect(rows.rows.map((row) => row.title)).toEqual(["x"]);

    const updated = parse<View>(
      await call("update_database_view", {
        viewId: board.id,
        name: "Calendar",
        dateProperty: "Due",
        groupBy: null,
        calculations: { Points: "sum", title: "count_all" },
      })
    );
    expect(updated.name).toEqual("Calendar");
    expect(updated.config.groupBy).toBeUndefined();
    expect(updated.config.dateProperty).toEqual("Due");
    expect(updated.config.calculations).toEqual({
      Points: "sum",
      title: "count_all",
    });
    // Settings that were not given are kept.
    expect(updated.config.sorts).toEqual([
      { property: "Points", direction: "desc" },
    ]);

    const views = parseList<View>(await call("list_database_views"));
    expect(views.map((view) => view.name)).toContain("Calendar");

    parse(await call("delete_database_view", { viewId: board.id }));
    const after = parseList<View>(await call("list_database_views"));
    expect(after.map((view) => view.id)).not.toContain(board.id);
  });

  it("reads and writes board, gallery and color settings by name", async () => {
    const { call } = await buildDatabase();
    parse(
      await call("create_database_property", {
        name: "Status",
        type: "status",
        choices: [
          { name: "Todo", group: "todo" },
          { name: "Done", group: "done" },
        ],
      })
    );
    parse(
      await call("create_database_property", {
        name: "Size",
        type: "select",
        choices: [{ name: "Small" }, { name: "Large" }],
      })
    );
    parse(
      await call("create_database_property", { name: "Points", type: "number" })
    );
    parse(
      await call("create_database_property", { name: "Cover", type: "file" })
    );

    type View = {
      id: string;
      linked?: boolean;
      config: Record<string, unknown>;
    };

    const board = parse<View>(
      await call("create_database_view", {
        name: "Board",
        type: "board",
        groupBy: "Status",
        board: {
          hiddenGroups: ["Done", "none"],
          hideEmptyGroups: true,
          subGroupBy: "Size",
          collapsedSubGroups: ["Large"],
        },
        gallery: { preview: "files", previewProperty: "Cover" },
        timeline: { zoom: "hours" },
        colorRules: [
          {
            filter: { property: "Points", operator: "gt", value: 3 },
            color: "#C84B4B",
          },
        ],
        linked: true,
        defaultRowTemplateId: null,
      })
    );
    expect(board.linked).toBe(true);
    expect(board.config.board).toEqual({
      hiddenGroups: ["Done", "none"],
      hideEmptyGroups: true,
      subGroupBy: "Size",
      collapsedSubGroups: ["Large"],
    });
    expect(board.config.gallery).toEqual({
      preview: "files",
      previewProperty: "Cover",
    });
    expect(board.config.colorRules).toEqual([
      {
        filter: { property: "Points", operator: "gt", value: 3 },
        color: "#c84b4b",
      },
    ]);
    expect(board.config.defaultRowTemplateId).toBeNull();

    const views = parseList<View>(await call("list_database_views"));
    expect(views.find((view) => view.id === board.id)?.linked).toBe(true);

    const sameProperty = await call("update_database_view", {
      viewId: board.id,
      board: { subGroupBy: "Status" },
    });
    expect(sameProperty?.result?.isError).toBe(true);

    const wrongColor = await call("update_database_view", {
      viewId: board.id,
      colorRules: [
        {
          filter: { property: "Points", operator: "gt", value: 3 },
          color: "#123456",
        },
      ],
    });
    expect(wrongColor?.result?.isError).toBe(true);

    const updated = parse<View>(
      await call("update_database_view", {
        viewId: board.id,
        defaultRowTemplateId: "",
        linked: false,
      })
    );
    expect(updated.linked).toBeUndefined();
    expect(updated.config.defaultRowTemplateId).toBeUndefined();
  });
});

describe("ordering and importing", () => {
  it("moves properties and views", async () => {
    const { call } = await buildDatabase();
    for (const name of ["A", "B", "C"]) {
      parse(await call("create_database_property", { name, type: "text" }));
    }
    const names = async () =>
      parse<{ properties: Property[] }>(
        await call("list_database_properties")
      ).properties.map((property) => property.name);

    parse(
      await call("update_database_property", { property: "C", after: null })
    );
    expect(await names()).toEqual(["C", "A", "B"]);
    parse(
      await call("update_database_property", { property: "C", after: "A" })
    );
    expect(await names()).toEqual(["A", "C", "B"]);

    type View = { id: string; name: string };
    const board = parse<View>(
      await call("create_database_view", { name: "Second", type: "list" })
    );
    parse(
      await call("update_database_view", {
        viewId: board.id,
        afterViewId: null,
      })
    );
    const views = parseList<View>(await call("list_database_views"));
    expect(views[0].id).toEqual(board.id);
  });

  it("adds missing choices when asked to", async () => {
    const { call } = await buildDatabase();
    parse(
      await call("create_database_property", {
        name: "Status",
        type: "select",
        choices: [{ name: "Todo" }],
      })
    );
    parse(
      await call("create_database_property", {
        name: "Tags",
        type: "multi_select",
      })
    );
    const rows = [
      { title: "A", values: { Status: "Later", Tags: ["x", "y"] } },
      { title: "B", values: { Status: "todo", Tags: ["Y"] } },
    ];

    const refused = await call("create_database_rows", { rows });
    expect(refused?.result?.isError).toBe(true);

    const created = parse<{ created: number; rows: Row[] }>(
      await call("create_database_rows", { rows, createMissingChoices: true })
    );
    expect(created.created).toEqual(2);
    expect(created.rows[0].properties.Status).toEqual("Later");
    expect(created.rows[0].properties.Tags).toEqual("x, y");
    expect(created.rows[1].properties.Tags).toEqual("y");

    const listed = parse<{ properties: Property[] }>(
      await call("list_database_properties")
    );
    expect(listed.properties[0].choices?.map((c) => c.name)).toEqual([
      "Todo",
      "Later",
    ]);
    expect(listed.properties[1].choices?.map((c) => c.name)).toEqual([
      "x",
      "y",
    ]);
  });

  it("returns the parent of a sub-item", async () => {
    const { call } = await buildDatabase();
    const parent = parse<Row>(
      await call("create_database_row", { title: "Parent" })
    );
    const child = parse<Row & { parentDocumentId: string | null }>(
      await call("create_database_row", {
        title: "Child",
        parentDocumentId: parent.id,
      })
    );
    expect(child.parentDocumentId).toEqual(parent.id);
  });
});

describe("embedding a view in a document", () => {
  it("stores the url of a view written alone in a paragraph as an embed", async () => {
    const { call, accessToken, collection, database } = await buildDatabase();
    parse(
      await call("create_database_property", { name: "Points", type: "number" })
    );
    const [view] = parseList<{ url: string }>(
      await call("list_database_views")
    );
    expect(view.url).toMatch(/\/doc\/.+\?view=/);
    expect(view.url).toContain(database.path);

    const created = parse<{ id: string }>(
      await callMcpTool(server, accessToken, "create_document", {
        title: "Report",
        collectionId: collection.id,
        text: `The board:\n\n${view.url}\n\nAnd as a link: [board](${view.url})`,
      })
    );
    const document = await Document.findByPk(created.id, {
      rejectOnEmpty: true,
    });
    const content = JSON.stringify(document.content);
    const embeds = content.match(/"type":"embed"/g) ?? [];

    expect(embeds).toHaveLength(1);
    expect(content).toContain(JSON.stringify(view.url).slice(1, -1));
  });
});

describe("database row template tools", () => {
  it("manages row templates and creates rows from them", async () => {
    const { call } = await buildDatabase();
    parse(
      await call("create_database_property", {
        name: "Status",
        type: "select",
        choices: [{ name: "Todo" }, { name: "Done" }],
      })
    );
    parse(
      await call("create_database_property", { name: "Points", type: "number" })
    );

    type Template = {
      id: string;
      name: string;
      title: string | null;
      isDefault: boolean;
      values: Record<string, unknown>;
    };

    const template = parse<Template>(
      await call("create_database_row_template", {
        name: "Task",
        title: "New task",
        values: { Status: "Todo", Points: 2 },
      })
    );
    expect(template.values).toEqual({ Status: "Todo", Points: 2 });

    const row = parse<Row>(
      await call("create_database_row", {
        rowTemplateId: template.id,
        values: { Points: 5 },
      })
    );
    expect(row.title).toEqual("New task");
    expect(row.properties.Status).toEqual("Todo");
    expect(row.properties.Points).toEqual(5);

    const updated = parse<Template>(
      await call("update_database_row_template", {
        rowTemplateId: template.id,
        name: "Bug",
        isDefault: true,
        values: { Status: "Done" },
      })
    );
    expect(updated.name).toEqual("Bug");
    expect(updated.isDefault).toBe(true);
    expect(updated.values).toEqual({ Status: "Done" });

    const listed = parseList<Template>(
      await call("list_database_row_templates")
    );
    expect(listed.map((item) => item.name)).toEqual(["Bug"]);

    parse(
      await call("delete_database_row_template", { rowTemplateId: template.id })
    );
    expect(
      parseList<Template>(await call("list_database_row_templates"))
    ).toEqual([]);
  });
});

describe("database report tools", () => {
  it("creates rows in bulk, calculates over them and exports them", async () => {
    const { call } = await buildDatabase();
    parse(
      await call("create_database_property", {
        name: "Status",
        type: "select",
        choices: [{ name: "Todo" }, { name: "Done" }],
      })
    );
    parse(
      await call("create_database_property", { name: "Points", type: "number" })
    );

    const created = parse<{ created: number; rows: Row[] }>(
      await call("create_database_rows", {
        rows: [
          { title: "A", values: { Status: "Todo", Points: 1 } },
          { title: "B", values: { Status: "Done", Points: 2 } },
          { title: "C", values: { Status: "Todo", Points: 4 } },
        ],
      })
    );
    expect(created.created).toEqual(3);
    expect(created.rows.map((row) => row.title)).toEqual(["A", "B", "C"]);

    // A row that is not valid leaves no rows behind.
    const invalid = await call("create_database_rows", {
      rows: [
        { title: "D", values: { Points: 1 } },
        { title: "E", values: { Status: "Later" } },
      ],
    });
    expect(invalid?.result?.isError).toBe(true);
    expect(invalid?.result?.content?.[0]?.text).toContain("Row 2");

    const totals = parse<{
      results: Record<string, { value: number | string | null }>;
    }>(
      await call("calculate_database_rows", {
        calculations: { Points: "sum", title: "count_all" },
      })
    );
    expect(Number(totals.results.Points.value)).toEqual(7);
    expect(Number(totals.results.title.value)).toEqual(3);

    const filtered = parse<{
      results: Record<string, { value: number | string | null }>;
    }>(
      await call("calculate_database_rows", {
        filters: [{ property: "Status", operator: "is", value: "Todo" }],
        calculations: { Points: "sum" },
      })
    );
    expect(Number(filtered.results.Points.value)).toEqual(5);

    const exported = parse<{ csv: string; rowCount: number }>(
      await call("export_database_rows", {
        filters: [{ property: "Status", operator: "is", value: "Todo" }],
        sorts: [{ property: "Points", direction: "desc" }],
        properties: ["Points", "Status"],
      })
    );
    expect(exported.rowCount).toEqual(2);
    const lines = exported.csv.trim().split(/\r?\n/);
    expect(lines[0]).toContain("Points");
    expect(lines[1]).toContain("C");
    expect(lines[1]).toContain("4");
    expect(lines[2]).toContain("A");
  });
});

describe("database document tools", () => {
  it("creates a database that can be listed and filled with rows", async () => {
    const { accessToken, collection } = await buildDatabase();

    const created = parse<{
      id: string;
      collectionId: string;
      title: string;
      url: string;
      properties: Property[];
      views: { id: string; type: string; url: string }[];
    }>(
      await callMcpTool(server, accessToken, "create_database", {
        collectionId: collection.id,
        title: "Roadmap",
        viewType: "board",
      })
    );
    expect(created.title).toEqual("Roadmap");
    expect(created.collectionId).toEqual(collection.id);
    expect(created.url).toMatch(/^https?:\/\/.+\/doc\//);
    expect(created.views).toHaveLength(1);
    expect(created.views[0].type).toEqual("board");
    expect(created.views[0].url).toContain(
      `${new URL(created.url).pathname}?view=${created.views[0].id}`
    );

    const document = await Document.findByPk(created.id, {
      rejectOnEmpty: true,
    });
    expect(document.collectionId).toEqual(collection.id);
    expect(document.parentDocumentId).toBeNull();

    const row = parse<Row & { databaseId: string }>(
      await callMcpTool(server, accessToken, "create_database_row", {
        databaseId: created.id,
        title: "First",
      })
    );
    expect(row.databaseId).toEqual(created.id);
    const child = await Document.findByPk(row.id, { rejectOnEmpty: true });
    expect(child.parentDocumentId).toEqual(created.id);
  });

  it("nests a database under a document of the collection", async () => {
    const { accessToken, collection, database } = await buildDatabase();

    const created = parse<{ id: string }>(
      await callMcpTool(server, accessToken, "create_database", {
        collectionId: collection.id,
        parentDocumentId: database.id,
        title: "Nested",
      })
    );
    const document = await Document.findByPk(created.id, {
      rejectOnEmpty: true,
    });
    expect(document.parentDocumentId).toEqual(database.id);

    // A database under a row has rows of its own.
    const row = parse<Row & { databaseId: string }>(
      await callMcpTool(server, accessToken, "create_database_row", {
        databaseId: created.id,
        title: "Inner",
      })
    );
    expect(row.databaseId).toEqual(created.id);
  });

  it("lists databases, optionally of one collection", async () => {
    const { user, accessToken, collection, database } = await buildDatabase();
    const otherCollection = await buildCollection({
      teamId: user.teamId,
      userId: user.id,
    });
    const other = await buildDatabaseDocument({
      teamId: user.teamId,
      userId: user.id,
      collectionId: otherCollection.id,
    });

    type Listed = { id: string; collectionId: string; url: string };
    const all = parseList<Listed>(
      await callMcpTool(server, accessToken, "list_databases", {})
    );
    expect(all.map((item) => item.id)).toEqual(
      expect.arrayContaining([database.id, other.id])
    );
    expect(all[0].url).toMatch(/^https?:\/\//);

    const one = parseList<Listed>(
      await callMcpTool(server, accessToken, "list_databases", {
        collectionId: collection.id,
      })
    );
    expect(one.map((item) => item.id)).toEqual([database.id]);
  });

  it("does not list databases the user cannot read", async () => {
    const { user } = await buildDatabase();
    const priv = await buildCollection({
      teamId: user.teamId,
      userId: user.id,
      permission: null,
    });
    const secret = await buildDatabaseDocument({
      teamId: user.teamId,
      userId: user.id,
      collectionId: priv.id,
    });
    const member = await buildOAuthUser({ teamId: user.teamId });

    const listed = parseList<{ id: string }>(
      await callMcpTool(server, member.accessToken, "list_databases", {})
    );
    expect(listed.map((item) => item.id)).not.toContain(secret.id);

    const read = await callMcpTool(
      server,
      member.accessToken,
      "list_database_properties",
      { databaseId: secret.id }
    );
    expect(read?.result?.isError).toBe(true);
  });

  it("rejects a document that is not a database", async () => {
    const { user, accessToken, collection } = await buildDatabase();
    const plain = await buildDocument({
      teamId: user.teamId,
      userId: user.id,
      collectionId: collection.id,
    });

    const res = await callMcpTool(
      server,
      accessToken,
      "list_database_properties",
      { databaseId: plain.id }
    );
    expect(res?.result?.isError).toBe(true);
  });
});

describe("chart, form and button tools", () => {
  type View = { id: string; type: string; config: Record<string, unknown> };

  it("reads and writes chart and form settings by name", async () => {
    const { call } = await buildDatabase();
    parse(
      await call("create_database_property", {
        name: "Size",
        type: "select",
        choices: [{ name: "Small" }, { name: "Large" }],
      })
    );
    parse(
      await call("create_database_property", { name: "Points", type: "number" })
    );
    parse(
      await call("create_database_property", { name: "Notes", type: "text" })
    );

    const chart = parse<View>(
      await call("create_database_view", {
        name: "Chart",
        type: "chart",
        chart: {
          kind: "donut",
          groupProperty: "Size",
          calculation: "sum",
          valueProperty: "Points",
          showValues: true,
        },
      })
    );
    expect(chart.type).toEqual("chart");
    expect(chart.config.chart).toEqual({
      kind: "donut",
      groupProperty: "Size",
      calculation: "sum",
      valueProperty: "Points",
      showValues: true,
    });

    const ungrouped = parse<View>(
      await call("update_database_view", {
        viewId: chart.id,
        chart: { groupProperty: null, sort: "desc" },
      })
    );
    expect(ungrouped.config.chart).toEqual({
      kind: "donut",
      calculation: "sum",
      valueProperty: "Points",
      showValues: true,
      sort: "desc",
    });

    const groupedByNumber = await call("update_database_view", {
      viewId: chart.id,
      chart: { groupProperty: "Points" },
    });
    expect(groupedByNumber?.result?.isError).toBe(true);

    const form = parse<View>(
      await call("create_database_view", {
        name: "Request",
        type: "form",
        form: {
          title: "New request",
          questions: [
            { property: "title", required: true },
            { property: "Notes", label: "What is it about?" },
          ],
          submitLabel: "Send",
        },
      })
    );
    expect(form.config.form).toEqual({
      title: "New request",
      questions: [
        { property: "title", required: true },
        { property: "Notes", label: "What is it about?" },
      ],
      submitLabel: "Send",
    });
  });

  it("creates a button and lists it among the properties", async () => {
    const { call } = await buildDatabase();
    const done = parse<{ id: string }>(
      await call("create_database_property", { name: "Done", type: "checkbox" })
    );

    const button = parse<{
      id: string;
      type: string;
      canSet: boolean;
      label?: string;
      actions?: unknown[];
    }>(
      await call("create_database_property", {
        name: "Complete",
        type: "button",
        label: "Mark done",
        actions: [{ type: "set_values", values: { [done.id]: true } }],
      })
    );
    expect(button.type).toEqual("button");
    expect(button.canSet).toBe(false);
    expect(button.label).toEqual("Mark done");
    expect(button.actions).toEqual([
      { type: "set_values", values: { [done.id]: true } },
    ]);

    const listed = parse<{ properties: { name: string; type: string }[] }>(
      await call("list_database_properties")
    );
    expect(
      listed.properties.find((property) => property.name === "Complete")?.type
    ).toEqual("button");

    const row = parse<Row>(
      await call("create_database_row", {
        title: "Row",
        values: { Done: true },
      })
    );
    expect(row.properties).not.toHaveProperty("Complete");
  });
});
