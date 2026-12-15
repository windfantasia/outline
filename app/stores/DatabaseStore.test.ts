import { DatabaseViewType } from "@shared/types";
import stores from "~/stores";
import { client } from "~/utils/ApiClient";

const post = vi.spyOn(client, "post");

describe("DatabaseStore", () => {
  const summary = {
    id: "database-1",
    collectionId: "collection-1",
    parentDocumentId: null,
    title: "Tasks",
    icon: null,
    url: "/doc/tasks-1",
  };

  beforeEach(() => {
    post.mockReset();
    stores.database.databases.clear();
  });

  describe("discoverDatabase", () => {
    it("should load a database that is not known", async () => {
      post.mockResolvedValue({
        data: { ...summary, views: [], properties: [] },
      });
      await Promise.all([
        stores.database.discoverDatabase(summary.id),
        stores.database.discoverDatabase(summary.id),
      ]);
      await stores.database.discoverDatabase(summary.id);

      expect(stores.database.isDatabase(summary.id)).toBe(true);
      expect(post).toHaveBeenCalledTimes(1);
    });

    it("should ignore a database that cannot be loaded", async () => {
      post.mockRejectedValue(new Error("Not found"));
      await stores.database.discoverDatabase(summary.id);
      expect(stores.database.isDatabase(summary.id)).toBe(false);
    });
  });

  describe("linked views", () => {
    const view = (id: string, index: string, linked?: boolean) => ({
      id,
      databaseId: summary.id,
      name: id,
      type: DatabaseViewType.Table,
      config: linked ? { linked } : {},
      index,
    });

    it("should leave linked views out of the tabs but keep them", () => {
      stores.database.views.set(summary.id, [view("tab", "a")]);
      stores.database.addView(view("embed", "b", true));
      stores.database.addView(view("other", "c"));

      expect(stores.database.viewsFor(summary.id).map((v) => v.id)).toEqual([
        "tab",
        "other",
      ]);
      expect(stores.database.allViewsFor(summary.id).map((v) => v.id)).toEqual([
        "tab",
        "embed",
        "other",
      ]);

      stores.database.removeView(summary.id, "tab");
      expect(stores.database.allViewsFor(summary.id).map((v) => v.id)).toEqual([
        "embed",
        "other",
      ]);
    });
  });

  describe("convertToDatabase", () => {
    it("should show the document as a database right away", async () => {
      post.mockResolvedValue({
        data: {
          ...summary,
          documentId: summary.id,
          views: [
            {
              id: "view-1",
              databaseId: summary.id,
              name: "Table",
              type: DatabaseViewType.Table,
              config: {},
              index: "a",
            },
          ],
          properties: [],
          rowDocumentId: "row-1",
        },
      });

      const result = await stores.database.convertToDatabase(summary.id);

      expect(post).toHaveBeenCalledWith("/databases.convert", {
        documentId: summary.id,
      });
      expect(result.rowDocumentId).toEqual("row-1");
      expect(stores.database.isDatabase(summary.id)).toBe(true);
      expect(stores.database.viewsFor(summary.id).map((v) => v.id)).toEqual([
        "view-1",
      ]);
    });
  });

  describe("createRow", () => {
    const templates = [
      {
        id: "template-1",
        databaseId: summary.id,
        name: "Bug",
        title: null,
        icon: null,
        values: {},
        templateId: null,
        isDefault: true,
        index: "a",
      },
      {
        id: "template-2",
        databaseId: summary.id,
        name: "Feature",
        title: null,
        icon: null,
        values: {},
        templateId: null,
        isDefault: false,
        index: "b",
      },
    ];

    const created = async (attrs: {
      viewId?: string;
      rowTemplateId?: string | null;
    }) => {
      post.mockResolvedValue({
        data: { document: { id: "row-1", title: "" }, values: [] },
      });
      await stores.database.createRow(summary.id, attrs);
      return post.mock.lastCall?.[1];
    };

    it("should start rows from the template of the view", async () => {
      stores.database.rowTemplates.set(summary.id, templates);
      stores.database.views.set(summary.id, [
        {
          id: "view-1",
          databaseId: summary.id,
          name: "Features",
          type: DatabaseViewType.Table,
          config: { defaultRowTemplateId: "template-2" },
          index: "a",
        },
        {
          id: "view-2",
          databaseId: summary.id,
          name: "Blank",
          type: DatabaseViewType.Table,
          config: { defaultRowTemplateId: null },
          index: "b",
        },
      ]);

      expect(await created({ viewId: "view-1" })).toMatchObject({
        rowTemplateId: "template-2",
      });
      expect(await created({ viewId: "view-2" })).not.toHaveProperty(
        "rowTemplateId"
      );
      expect(await created({})).toMatchObject({ rowTemplateId: "template-1" });
      expect(
        await created({ viewId: "view-1", rowTemplateId: null })
      ).not.toHaveProperty("rowTemplateId");
      expect(await created({ viewId: "view-1" })).not.toHaveProperty("viewId");
    });
  });

  describe("createRow with a form view", () => {
    it("should send the view so that required questions are checked", async () => {
      stores.database.views.set(summary.id, [
        {
          id: "form-1",
          databaseId: summary.id,
          name: "Form",
          type: DatabaseViewType.Form,
          config: {},
          index: "a",
        },
      ]);
      post.mockResolvedValue({
        data: { document: { id: "row-1", title: "" }, values: [] },
      });
      await stores.database.createRow(summary.id, { viewId: "form-1" });

      expect(post.mock.lastCall?.[1]).toMatchObject({ viewId: "form-1" });
    });
  });

  describe("automations", () => {
    const automation = (id: string, index: string) => ({
      id,
      databaseId: summary.id,
      name: id,
      enabled: true,
      trigger: { type: "row_created" as const },
      actions: [],
      index,
      createdById: "user-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });

    beforeEach(() => stores.database.automations.clear());

    it("should list automations in order of their index", async () => {
      post.mockResolvedValue({
        data: [automation("b", "b"), automation("a", "a")],
      });
      await stores.database.fetchAutomations(summary.id);

      expect(
        stores.database.automationsFor(summary.id).map((a) => a.id)
      ).toEqual(["a", "b"]);
    });

    it("should keep the list up to date when changed and deleted", async () => {
      const first = automation("a", "a");
      post.mockResolvedValueOnce({ data: first });
      await stores.database.createAutomation(summary.id, {
        name: "a",
        trigger: first.trigger,
        actions: [],
      });
      post.mockResolvedValueOnce({ data: { ...first, name: "renamed" } });
      await stores.database.updateAutomation(first, { name: "renamed" });

      expect(stores.database.automationsFor(summary.id)).toHaveLength(1);
      expect(stores.database.automationsFor(summary.id)[0].name).toBe(
        "renamed"
      );

      post.mockResolvedValueOnce({});
      await stores.database.deleteAutomation(first);
      expect(stores.database.automationsFor(summary.id)).toEqual([]);
    });
  });

  describe("runButton", () => {
    it("should run the button and load the row again", async () => {
      post.mockImplementation(async (path: string) =>
        path === "/databaseRows.runButton"
          ? { data: { createdDocumentIds: ["row-2"] } }
          : { data: [], databaseId: summary.id }
      );
      const ids = await stores.database.runButton("row-1", "property-1");

      expect(ids).toEqual(["row-2"]);
      expect(post).toHaveBeenCalledWith("/databaseRows.runButton", {
        documentId: "row-1",
        propertyId: "property-1",
      });
      expect(post).toHaveBeenCalledWith("/documentProperties.list", {
        documentId: "row-1",
      });
    });
  });

  describe("parseSpreadsheet", () => {
    it("should send the file as a form and return the rows", async () => {
      post.mockResolvedValue({ data: { rows: [["Name"], ["A"]] } });
      const file = new File(["x"], "rows.xlsx");
      const rows = await stores.database.parseSpreadsheet(summary.id, file);

      expect(rows).toEqual([["Name"], ["A"]]);
      const body = post.mock.lastCall?.[1];
      expect(body).toBeInstanceOf(FormData);
      expect((body as FormData).get("databaseId")).toBe(summary.id);
    });
  });

  describe("calendar feeds", () => {
    it("should list, create and delete feeds", async () => {
      post.mockResolvedValueOnce({ data: [{ id: "feed-1" }] });
      expect(await stores.database.fetchCalendarFeeds("view-1")).toHaveLength(
        1
      );
      expect(post).toHaveBeenLastCalledWith("/databaseCalendarFeeds.list", {
        viewId: "view-1",
      });

      post.mockResolvedValueOnce({
        data: { feed: { id: "feed-2" }, url: "https://example.com/feed" },
      });
      const created = await stores.database.createCalendarFeed("view-1");
      expect(created.url).toBe("https://example.com/feed");

      post.mockResolvedValueOnce({});
      await stores.database.deleteCalendarFeed("feed-2");
      expect(post).toHaveBeenLastCalledWith("/databaseCalendarFeeds.delete", {
        id: "feed-2",
      });
    });
  });

  describe("charts", () => {
    it("should aggregate and list the rows of a group", async () => {
      post.mockResolvedValueOnce({ data: { groups: [], total: 0 } });
      expect(await stores.database.aggregate(summary.id, "view-1")).toEqual({
        groups: [],
        total: 0,
      });
      expect(post).toHaveBeenLastCalledWith("/databaseRows.aggregate", {
        databaseId: summary.id,
        viewId: "view-1",
      });

      post.mockResolvedValueOnce({ data: [] });
      await stores.database.chartRows(summary.id, "view-1", "group-1", {
        limit: 10,
      });
      expect(post).toHaveBeenLastCalledWith("/databaseRows.chartRows", {
        databaseId: summary.id,
        viewId: "view-1",
        groupId: "group-1",
        limit: 10,
      });
    });
  });

  describe("refreshDatabases", () => {
    it("should load the databases that were loaded before again", async () => {
      post.mockResolvedValue({ data: [] });
      await stores.database.fetchDatabasesIfNeeded("collection-1");
      post.mockResolvedValue({ data: [summary] });
      await stores.database.refreshDatabases();

      expect(post).toHaveBeenLastCalledWith("/databases.list", {
        collectionId: "collection-1",
      });
      expect(stores.database.isDatabase(summary.id)).toBe(true);
    });
  });
});
