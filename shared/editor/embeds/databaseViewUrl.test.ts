import { embedPath, parseDatabaseViewUrl } from "./databaseViewUrl";

const origin = "https://wiki.example.com";
const viewId = "0b5d1c6e-3f4a-4c2b-9d7e-1a2b3c4d5e6f";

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
});
