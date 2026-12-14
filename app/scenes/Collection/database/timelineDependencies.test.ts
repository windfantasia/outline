import {
  arrowPath,
  dependencyEdges,
  isConflict,
  successorsToShift,
  wouldCreateCycle,
} from "./timelineDependencies";

describe("timelineDependencies", () => {
  it("keeps only the edges between the rows that are given", () => {
    expect(
      dependencyEdges([
        { id: "a", predecessors: [] },
        { id: "b", predecessors: ["a", "gone", "a"] },
      ])
    ).toEqual([{ from: "a", to: "b" }]);
  });

  it("detects a cycle a new edge would close", () => {
    const edges = [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
    ];
    expect(wouldCreateCycle(edges, "c", "a")).toBe(true);
    expect(wouldCreateCycle(edges, "b", "a")).toBe(true);
    expect(wouldCreateCycle(edges, "a", "c")).toBe(false);
    expect(wouldCreateCycle(edges, "a", "a")).toBe(true);
  });

  it("accepts the edges of a diamond", () => {
    const edges = [
      { from: "a", to: "b" },
      { from: "a", to: "c" },
      { from: "b", to: "d" },
    ];
    expect(wouldCreateCycle(edges, "c", "d")).toBe(false);
    expect(wouldCreateCycle(edges, "d", "a")).toBe(true);
  });

  it("reports a conflict unless the successor starts after the end", () => {
    expect(isConflict("2026-12-10", "2026-12-09")).toBe(true);
    expect(isConflict("2026-12-10", "2026-12-10")).toBe(true);
    expect(isConflict("2026-12-10", "2026-12-11")).toBe(false);
  });

  it("draws an arrow with right angles to a successor on the right", () => {
    expect(arrowPath({ x: 100, y: 18 }, { x: 200, y: 54 })).toBe(
      "M 100 18 H 110 V 54 H 200"
    );
  });

  it("goes around the bars to a successor on the left", () => {
    expect(arrowPath({ x: 200, y: 18 }, { x: 100, y: 54 })).toBe(
      "M 200 18 H 210 V 36 H 90 V 54 H 100"
    );
    expect(arrowPath({ x: 200, y: 18 }, { x: 100, y: 18 })).toBe(
      "M 200 18 H 210 V 32 H 90 V 18 H 100"
    );
  });

  it("lists every successor once, without the row itself", () => {
    const edges = [
      { from: "a", to: "b" },
      { from: "a", to: "c" },
      { from: "b", to: "d" },
      { from: "c", to: "d" },
      { from: "x", to: "y" },
    ];
    expect(successorsToShift(edges, "a").sort()).toEqual(["b", "c", "d"]);
    expect(successorsToShift(edges, "d")).toEqual([]);
  });
});
