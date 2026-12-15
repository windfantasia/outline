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
