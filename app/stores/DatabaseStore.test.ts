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
