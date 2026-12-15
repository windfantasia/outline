import {
  changeEmbedView,
  embedPath,
  isEmbedReadyMessage,
  parseDatabaseViewUrl,
  readEmbedEditable,
  readEmbedViewChange,
} from "./databaseViewUrl";

const origin = "https://wiki.example.com";
const viewId = "0b5d1c6e-3f4a-4c2b-9d7e-1a2b3c4d5e6f";
const sourceViewId = "9f8e7d6c-5b4a-4321-8fed-cba987654321";

describe("parseDatabaseViewUrl", () => {
  it("reads the slug and the view id of a database view address", () => {
    expect(
      parseDatabaseViewUrl(
        `${origin}/doc/tasks-aB3dE5gH7j?view=${viewId}`,
        origin
      )
    ).toEqual({ slug: "tasks-aB3dE5gH7j", viewId });
  });

  it("a /doc link without view is not an embed", () => {
    expect(
      parseDatabaseViewUrl(`${origin}/doc/tasks-aB3dE5gH7j`, origin)
    ).toBeUndefined();
  });

  it("rejects a view id that is not a UUID", () => {
    expect(
      parseDatabaseViewUrl(`${origin}/doc/tasks?view=../../x`, origin)
    ).toBeUndefined();
  });

  it("the old URL is not recognised", () => {
    expect(
      parseDatabaseViewUrl(
        `${origin}/collection/tasks-aB3dE5gH7j/database?view=${viewId}`,
        origin
      )
    ).toBeUndefined();
  });

  it("rejects another origin", () => {
    expect(
      parseDatabaseViewUrl(
        `https://evil.example/doc/tasks?view=${viewId}`,
        origin
      )
    ).toBeUndefined();
    expect(
      parseDatabaseViewUrl(
        `http://wiki.example.com/doc/tasks?view=${viewId}`,
        origin
      )
    ).toBeUndefined();
  });

  it("rejects other paths", () => {
    expect(
      parseDatabaseViewUrl(`${origin}/doc/tasks/edit?view=${viewId}`, origin)
    ).toBeUndefined();
    expect(
      parseDatabaseViewUrl(`${origin}/doc/ta sks?view=${viewId}`, origin)
    ).toBeUndefined();
  });

  it("rejects unsafe or malformed addresses", () => {
    expect(parseDatabaseViewUrl("javascript:alert(1)", origin)).toBeUndefined();
    expect(parseDatabaseViewUrl("not a url", origin)).toBeUndefined();
    expect(parseDatabaseViewUrl("", origin)).toBeUndefined();
  });
});

describe("embedPath", () => {
  it("builds the path from the slug and the view id", () => {
    expect(embedPath({ slug: "tasks", viewId })).toBe(
      `/embed/database/tasks?view=${viewId}`
    );
  });

  it("keeps the view a linked view was copied from", () => {
    expect(embedPath({ slug: "tasks", viewId, sourceViewId })).toBe(
      `/embed/database/tasks?view=${viewId}&source=${sourceViewId}`
    );
  });
});

describe("source parameter", () => {
  it("reads the view a linked view was copied from", () => {
    expect(
      parseDatabaseViewUrl(
        `${origin}/doc/tasks?view=${viewId}&source=${sourceViewId}`,
        origin
      )
    ).toEqual({ slug: "tasks", viewId, sourceViewId });
  });

  it("ignores a source that is not a UUID", () => {
    expect(
      parseDatabaseViewUrl(
        `${origin}/doc/tasks?view=${viewId}&source=../x`,
        origin
      )
    ).toEqual({ slug: "tasks", viewId });
  });
});

describe("changeEmbedView", () => {
  it("sets the view and the source and keeps the rest", () => {
    const href = changeEmbedView(`${origin}/doc/tasks?view=${sourceViewId}#x`, {
      viewId,
      sourceViewId,
    });
    expect(href).toBe(
      `${origin}/doc/tasks?view=${viewId}&source=${sourceViewId}#x`
    );
  });

  it("removes the source when going back to the original view", () => {
    expect(
      changeEmbedView(
        `${origin}/doc/tasks?view=${viewId}&source=${sourceViewId}`,
        { viewId: sourceViewId }
      )
    ).toBe(`${origin}/doc/tasks?view=${sourceViewId}`);
  });

  it("returns undefined for an address that cannot be read", () => {
    expect(changeEmbedView("not a url", { viewId })).toBeUndefined();
  });
});

describe("messages", () => {
  it("reads a view change with UUIDs only", () => {
    expect(
      readEmbedViewChange({ type: "database-embed-view", viewId, sourceViewId })
    ).toEqual({ viewId, sourceViewId });
    expect(
      readEmbedViewChange({ type: "database-embed-view", viewId })
    ).toEqual({ viewId });
    expect(
      readEmbedViewChange({ type: "database-embed-view", viewId: "x" })
    ).toBeUndefined();
    expect(
      readEmbedViewChange({
        type: "database-embed-view",
        viewId,
        sourceViewId: 1,
      })
    ).toBeUndefined();
    expect(
      readEmbedViewChange({ type: "database-embed-height", viewId })
    ).toBeUndefined();
    expect(readEmbedViewChange(null)).toBeUndefined();
    expect(readEmbedViewChange("database-embed-view")).toBeUndefined();
  });

  it("reads whether the embed may change", () => {
    expect(
      readEmbedEditable({ type: "database-embed-editable", editable: true })
    ).toBe(true);
    expect(
      readEmbedEditable({ type: "database-embed-editable", editable: false })
    ).toBe(false);
    expect(
      readEmbedEditable({ type: "database-embed-editable", editable: "yes" })
    ).toBeUndefined();
    expect(
      readEmbedEditable({ type: "other", editable: true })
    ).toBeUndefined();
  });

  it("recognises the ready message", () => {
    expect(isEmbedReadyMessage({ type: "database-embed-ready" })).toBe(true);
    expect(isEmbedReadyMessage({ type: "database-embed-view" })).toBe(false);
    expect(isEmbedReadyMessage(undefined)).toBe(false);
  });
});
