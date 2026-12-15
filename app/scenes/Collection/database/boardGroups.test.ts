import {
  boardGroups,
  boardLayout,
  cellId,
  groupIdOf,
  parseCellId,
  singleSectionId,
  withId,
} from "./boardGroups";

const columns = boardGroups(
  [
    { id: "a", name: "A" },
    { id: "b", name: "B", color: "#ff0000" },
  ],
  "No value"
);

describe("boardGroups", () => {
  it("puts the group without a value first", () => {
    expect(columns.map((column) => column.id)).toEqual(["none", "a", "b"]);
    expect(columns[2].color).toBe("#ff0000");
  });
});

describe("groupIdOf", () => {
  const known = new Set(["a", "b"]);

  it("keeps known choices", () => {
    expect(groupIdOf("a", known)).toBe("a");
  });

  it("falls back to no value", () => {
    expect(groupIdOf("x", known)).toBe("none");
    expect(groupIdOf(undefined, known)).toBe("none");
    expect(groupIdOf(3, known)).toBe("none");
  });
});

describe("cellId", () => {
  it("round trips", () => {
    expect(parseCellId(cellId("s", "c"))).toEqual({
      section: "s",
      column: "c",
    });
    expect(parseCellId(cellId(singleSectionId, "c"))).toEqual({
      section: "",
      column: "c",
    });
  });
});

describe("withId", () => {
  it("adds and removes without repeats", () => {
    expect(withId(undefined, "a", true)).toEqual(["a"]);
    expect(withId(["a"], "a", true)).toEqual(["a"]);
    expect(withId(["a", "b"], "a", false)).toEqual(["b"]);
  });
});

describe("boardLayout", () => {
  const rows = [
    { id: "r1", column: "a" },
    { id: "r2", column: "a" },
    { id: "r3", column: "b" },
  ];

  it("lists every column in one section without sub groups", () => {
    const layout = boardLayout(columns, undefined, rows, undefined);
    expect(layout.columns.map((column) => column.id)).toEqual([
      "none",
      "a",
      "b",
    ]);
    expect(layout.sections).toHaveLength(1);
    expect(layout.sections[0].header).toBe(false);
    expect(layout.sections[0].cards.a).toEqual(["r1", "r2"]);
    expect(layout.columns[1].count).toBe(2);
  });

  it("hides columns and lists them with their count", () => {
    const layout = boardLayout(columns, undefined, rows, {
      hiddenGroupIds: ["a"],
    });
    expect(layout.columns.map((column) => column.id)).toEqual(["none", "b"]);
    expect(layout.hidden).toHaveLength(1);
    expect(layout.hidden[0].count).toBe(2);
  });

  it("drops empty columns when asked", () => {
    const layout = boardLayout(columns, undefined, rows, {
      hideEmptyGroups: true,
    });
    expect(layout.columns.map((column) => column.id)).toEqual(["a", "b"]);
    expect(layout.hidden).toHaveLength(0);
  });

  it("marks collapsed columns", () => {
    const layout = boardLayout(columns, undefined, rows, {
      collapsedGroupIds: ["b"],
    });
    expect(layout.columns.map((column) => column.collapsed)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("splits columns into sub groups", () => {
    const sections = boardGroups([{ id: "x", name: "X" }], "No value");
    const layout = boardLayout(
      columns,
      sections,
      [
        { id: "r1", column: "a", section: "x" },
        { id: "r2", column: "a", section: "none" },
        { id: "r3", column: "b", section: "x" },
      ],
      { collapsedSubGroupIds: ["x"] }
    );
    expect(layout.sections.map((section) => section.id)).toEqual(["none", "x"]);
    expect(layout.sections[1].header).toBe(true);
    expect(layout.sections[1].collapsed).toBe(true);
    expect(layout.sections[1].count).toBe(2);
    expect(layout.sections[1].cards.a).toEqual(["r1"]);
    expect(layout.sections[0].cards.a).toEqual(["r2"]);
  });

  it("drops empty sub groups when asked", () => {
    const sections = boardGroups([{ id: "x", name: "X" }], "No value");
    const layout = boardLayout(
      columns,
      sections,
      [{ id: "r1", column: "a", section: "x" }],
      { hideEmptyGroups: true }
    );
    expect(layout.sections.map((section) => section.id)).toEqual(["x"]);
  });
});
