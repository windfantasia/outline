import type { NavigationNode } from "@shared/types";
import { DatabaseViewType } from "@shared/types";
import type { DatabaseView } from "~/stores/DatabaseStore";
import {
  flattenSidebarTree,
  getActiveViewId,
  getViewParam,
  isDatabaseRowActive,
  isViewRowActive,
} from "./databaseViewRows";

const node = (id: string, children: NavigationNode[] = []): NavigationNode => ({
  id,
  title: id,
  url: `/doc/${id}`,
  children,
});

const view = (id: string, databaseId: string): DatabaseView => ({
  id,
  databaseId,
  name: id,
  type: DatabaseViewType.Table,
  config: {},
  index: null,
});

const views = new Map<string, DatabaseView[]>([
  ["db", [view("v1", "db"), view("v2", "db")]],
  ["sub", [view("v3", "sub")]],
]);

const flatten = (
  nodes: NavigationNode[],
  expanded: string[],
  parentId?: string
) =>
  flattenSidebarTree({
    nodes,
    parentId,
    isExpanded: (id) => expanded.includes(id),
    isDatabase: (id) => views.has(id),
    getViews: (id) => views.get(id) ?? [],
  });

describe("flattenSidebarTree", () => {
  const tree = [
    node("doc", [node("child")]),
    node("db", [node("row1"), node("sub", [node("row2")]), node("row3")]),
  ];

  it("should list views, then databases, and leave out rows", () => {
    const rows = flatten(tree, ["db", "sub"]);
    expect(rows.map((row) => row.key)).toEqual([
      "doc",
      "db",
      "view:v1",
      "view:v2",
      "sub",
      "view:v3",
    ]);
  });

  it("should not list the views of a collapsed database", () => {
    const rows = flatten(tree, []);
    expect(rows.map((row) => row.key)).toEqual(["doc", "db"]);
  });

  it("should let a database expand without child documents", () => {
    const rows = flatten([node("db")], ["db"]);
    expect(rows.map((row) => row.key)).toEqual(["db", "view:v1", "view:v2"]);
    expect(rows[0]).toMatchObject({ hasChildren: true, hasViews: true });
  });

  it("should keep the position of databases among all children", () => {
    const rows = flatten(tree, ["db"]);
    const sub = rows.find((row) => row.key === "sub");
    expect(sub).toMatchObject({ kind: "document", index: 1, parentId: "db" });
  });

  it("should put the views of the parent before the root nodes", () => {
    const rows = flatten([node("row1"), node("sub")], [], "db");
    expect(rows.map((row) => row.key)).toEqual(["view:v1", "view:v2", "sub"]);
    expect(rows[0]).toMatchObject({ kind: "view", depth: 0 });
  });

  it("should list other documents as before", () => {
    const rows = flatten(tree, ["doc"]);
    expect(rows.map((row) => row.key)).toEqual(["doc", "child", "db"]);
  });

  it("should give views the depth of the children", () => {
    const rows = flatten(tree, ["db"], undefined);
    expect(rows.filter((row) => row.kind === "view")).toEqual([
      expect.objectContaining({ depth: 1, databaseId: "db" }),
      expect.objectContaining({ depth: 1, databaseId: "db" }),
    ]);
  });
});

describe("getActiveViewId", () => {
  const list = views.get("db") ?? [];

  it("should return the view in the parameter", () => {
    expect(getActiveViewId(list, getViewParam("?view=v2"))).toBe("v2");
  });

  it("should return the first view without a parameter", () => {
    expect(getActiveViewId(list, getViewParam(""))).toBe("v1");
  });

  it("should return the first view for an unknown id", () => {
    expect(getActiveViewId(list, getViewParam("?view=nope"))).toBe("v1");
  });

  it("should return nothing without views", () => {
    expect(getActiveViewId([], null)).toBeUndefined();
  });
});

describe("isViewRowActive", () => {
  const list = views.get("db") ?? [];

  it("should highlight the view in the parameter", () => {
    const options = { isAtDatabase: true, views: list, search: "?view=v2" };
    expect(isViewRowActive({ ...options, viewId: "v2" })).toBe(true);
    expect(isViewRowActive({ ...options, viewId: "v1" })).toBe(false);
  });

  it("should highlight the first view without a parameter or for an unknown id", () => {
    for (const search of ["", "?view=nope"]) {
      const options = { isAtDatabase: true, views: list, search };
      expect(isViewRowActive({ ...options, viewId: "v1" })).toBe(true);
      expect(isViewRowActive({ ...options, viewId: "v2" })).toBe(false);
    }
  });

  it("should not highlight a view away from the database", () => {
    expect(
      isViewRowActive({
        isAtDatabase: false,
        views: list,
        viewId: "v1",
        search: "",
      })
    ).toBe(false);
  });
});

describe("isDatabaseRowActive", () => {
  it("should highlight a collapsed database that is open", () => {
    expect(
      isDatabaseRowActive({
        isAtDatabase: true,
        isRowOpen: false,
        isExpanded: false,
        hasViews: true,
      })
    ).toBe(true);
  });

  it("should leave an expanded database with views to its view", () => {
    expect(
      isDatabaseRowActive({
        isAtDatabase: true,
        isRowOpen: false,
        isExpanded: true,
        hasViews: true,
      })
    ).toBe(false);
  });

  it("should highlight an expanded database without views", () => {
    expect(
      isDatabaseRowActive({
        isAtDatabase: true,
        isRowOpen: false,
        isExpanded: true,
        hasViews: false,
      })
    ).toBe(true);
  });

  it("should highlight the database when one of its rows is open", () => {
    expect(
      isDatabaseRowActive({
        isAtDatabase: false,
        isRowOpen: true,
        isExpanded: true,
        hasViews: true,
      })
    ).toBe(true);
  });

  it("should not highlight another document", () => {
    expect(
      isDatabaseRowActive({
        isAtDatabase: false,
        isRowOpen: false,
        isExpanded: false,
        hasViews: true,
      })
    ).toBe(false);
  });
});
