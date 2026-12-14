import { embedPath, parseDatabaseViewUrl } from "./databaseViewUrl";

const origin = "https://wiki.example.com";
const viewId = "0b5d1c6e-3f4a-4c2b-9d7e-1a2b3c4d5e6f";

describe("parseDatabaseViewUrl", () => {
  it("reads the slug of a database address", () => {
    expect(
      parseDatabaseViewUrl(
        `${origin}/collection/tasks-aB3dE5gH7j/database`,
        origin
      )
    ).toEqual({ slug: "tasks-aB3dE5gH7j", viewId: undefined });
  });

  it("reads the view id", () => {
    expect(
      parseDatabaseViewUrl(
        `${origin}/collection/tasks-aB3dE5gH7j/database?view=${viewId}`,
        origin
      )
    ).toEqual({ slug: "tasks-aB3dE5gH7j", viewId });
  });

  it("drops a view id that is not a UUID", () => {
    expect(
      parseDatabaseViewUrl(
        `${origin}/collection/tasks/database?view=../../x`,
        origin
      )
    ).toEqual({ slug: "tasks", viewId: undefined });
  });

  it("rejects another origin", () => {
    expect(
      parseDatabaseViewUrl(
        "https://evil.example/collection/tasks/database",
        origin
      )
    ).toBeUndefined();
    expect(
      parseDatabaseViewUrl(
        "http://wiki.example.com/collection/tasks/database",
        origin
      )
    ).toBeUndefined();
  });

  it("rejects other paths", () => {
    expect(
      parseDatabaseViewUrl(`${origin}/collection/tasks/overview`, origin)
    ).toBeUndefined();
    expect(
      parseDatabaseViewUrl(`${origin}/collection/tasks/database/x`, origin)
    ).toBeUndefined();
    expect(
      parseDatabaseViewUrl(`${origin}/collection/ta sks/database`, origin)
    ).toBeUndefined();
    expect(
      parseDatabaseViewUrl(`${origin}/doc/tasks/database`, origin)
    ).toBeUndefined();
  });

  it("rejects unsafe or malformed addresses", () => {
    expect(parseDatabaseViewUrl("javascript:alert(1)", origin)).toBeUndefined();
    expect(parseDatabaseViewUrl("not a url", origin)).toBeUndefined();
    expect(parseDatabaseViewUrl("", origin)).toBeUndefined();
  });
});

describe("embedPath", () => {
  it("builds the path from the slug", () => {
    expect(embedPath({ slug: "tasks-aB3dE5gH7j" })).toBe(
      "/embed/database/tasks-aB3dE5gH7j"
    );
  });

  it("adds the view id", () => {
    expect(embedPath({ slug: "tasks", viewId })).toBe(
      `/embed/database/tasks?view=${viewId}`
    );
  });

  it("leaves out a view id that is not a UUID", () => {
    expect(embedPath({ slug: "tasks", viewId: "a&b=c" })).toBe(
      "/embed/database/tasks"
    );
  });
});
