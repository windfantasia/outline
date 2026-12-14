import { flattenTree } from "./tableTree";

describe("flattenTree", () => {
  const rows = [
    { id: "a" },
    { id: "a1", parentId: "a" },
    { id: "b", parentId: null },
    { id: "a2", parentId: "a" },
    { id: "a11", parentId: "a1" },
    { id: "x", parentId: "missing" },
  ];

  it("places rows below their parent in the order given", () => {
    expect(flattenTree(rows, new Set())).toEqual([
      { id: "a", depth: 0, hasChildren: true },
      { id: "a1", depth: 1, hasChildren: true },
      { id: "a11", depth: 2, hasChildren: false },
      { id: "a2", depth: 1, hasChildren: false },
      { id: "b", depth: 0, hasChildren: false },
      { id: "x", depth: 0, hasChildren: false },
    ]);
  });

  it("leaves out the descendants of a collapsed row", () => {
    expect(flattenTree(rows, new Set(["a"])).map((entry) => entry.id)).toEqual([
      "a",
      "b",
      "x",
    ]);
    expect(flattenTree(rows, new Set(["a"]))[0].hasChildren).toBe(true);
  });

  it("does not loop on a cycle", () => {
    const entries = flattenTree(
      [
        { id: "a", parentId: "b" },
        { id: "b", parentId: "a" },
        { id: "c", parentId: "c" },
      ],
      new Set()
    );
    expect(entries.map((entry) => entry.id)).toEqual(["c"]);
  });
});
