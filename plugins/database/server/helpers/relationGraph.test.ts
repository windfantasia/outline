import { createsCycle } from "./relationGraph";

describe("createsCycle", () => {
  it("should detect a direct cycle", () => {
    const edges = new Map([["a", ["b"]]]);
    expect(createsCycle(edges, "b", ["a"])).toBe(true);
  });

  it("should detect a cycle of three documents", () => {
    const edges = new Map([
      ["a", ["b"]],
      ["b", ["c"]],
    ]);
    expect(createsCycle(edges, "c", ["a"])).toBe(true);
  });

  it("should not report a chain as a cycle", () => {
    const edges = new Map([
      ["a", ["b"]],
      ["b", ["c"]],
    ]);
    expect(createsCycle(edges, "d", ["a"])).toBe(false);
    expect(createsCycle(edges, "c", [])).toBe(false);
  });

  it("should not report a diamond as a cycle", () => {
    const edges = new Map([
      ["b", ["a"]],
      ["c", ["a"]],
    ]);
    expect(createsCycle(edges, "d", ["b", "c"])).toBe(false);
  });

  it("should ignore the stored predecessors of the document", () => {
    const edges = new Map([["a", ["b"]]]);
    expect(createsCycle(edges, "a", ["c"])).toBe(false);
  });
});
