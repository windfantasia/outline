import {
  layoutTimeline,
  moveSection,
  orderedSectionKeys,
  reorderSection,
  scaleLines,
  toggleHidden,
} from "./timelineSections";

describe("layoutTimeline", () => {
  it("lists rows and ends with a line to add one when not grouped", () => {
    const { lines, rowLine } = layoutTimeline({
      rows: [
        { id: "1", section: null },
        { id: "2", section: null },
      ],
      table: true,
      collapsed: new Set(),
      editable: true,
    });
    expect(lines.map((line) => line.kind)).toEqual([
      "gap",
      "columns",
      "row",
      "row",
      "add",
    ]);
    expect(rowLine.get("2")).toBe(3);
  });

  it("adds no line when it is not editable", () => {
    const { lines } = layoutTimeline({
      rows: [{ id: "1", section: null }],
      table: true,
      collapsed: new Set(),
      editable: false,
    });
    expect(lines.map((line) => line.kind)).toEqual(["gap", "columns", "row"]);
  });

  it("groups by the order of the choices and puts rows without a value first", () => {
    const { lines, rowLine } = layoutTimeline({
      rows: [
        { id: "1", section: "b" },
        { id: "2", section: null },
        { id: "3", section: "a" },
        { id: "4", section: "gone" },
      ],
      choices: ["a", "b"],
      table: true,
      collapsed: new Set(),
      editable: true,
    });
    expect(lines.map((line) => line.kind)).toEqual([
      "header",
      "columns",
      "row",
      "row",
      "add",
      "gap",
      "header",
      "columns",
      "row",
      "add",
      "gap",
      "header",
      "columns",
      "row",
      "add",
      "gap",
    ]);
    expect(rowLine.get("2")).toBe(2);
    expect(rowLine.get("4")).toBe(3);
    expect(rowLine.get("3")).toBe(8);
    expect(rowLine.get("1")).toBe(13);
  });

  it("keeps the header of an empty choice but not of rows without a value", () => {
    const { lines } = layoutTimeline({
      rows: [],
      choices: ["a"],
      table: true,
      collapsed: new Set(),
      editable: false,
    });
    expect(lines).toEqual([
      { kind: "header", key: "a", value: "a", count: 0, collapsed: false },
      { kind: "columns" },
      { kind: "gap" },
    ]);
  });

  it("starts below the scale without a table", () => {
    const { lines, rowLine } = layoutTimeline({
      rows: [{ id: "1", section: "a" }],
      choices: ["a"],
      table: false,
      collapsed: new Set(),
      editable: true,
    });
    expect(lines.map((line) => line.kind)).toEqual([
      "gap",
      "gap",
      "header",
      "row",
      "add",
      "gap",
    ]);
    expect(rowLine.get("1")).toBe(3);
  });

  it("always has the lines beside the scale", () => {
    const { lines } = layoutTimeline({
      rows: [],
      choices: ["a"],
      table: true,
      collapsed: new Set(),
      editable: true,
      hideEmpty: true,
    });
    expect(lines).toHaveLength(scaleLines);
  });

  it("hides the rows and the add line of a collapsed section", () => {
    const { lines, rowLine } = layoutTimeline({
      rows: [
        { id: "1", section: "a" },
        { id: "2", section: "b" },
      ],
      choices: ["a", "b"],
      table: true,
      collapsed: new Set(["a"]),
      editable: true,
    });
    expect(rowLine.has("1")).toBe(false);
    expect(rowLine.get("2")).toBe(4);
    expect(lines[0]).toMatchObject({
      kind: "header",
      count: 1,
      collapsed: true,
    });
  });

  it("gives the add line the value of its section", () => {
    const { lines } = layoutTimeline({
      rows: [],
      choices: ["a"],
      table: true,
      collapsed: new Set(),
      editable: true,
    });
    const adds = lines.filter((line) => line.kind === "add");
    expect(adds).toEqual([{ kind: "add", value: "a" }]);
  });

  it("leaves hidden sections out and follows the stored order", () => {
    const { lines } = layoutTimeline({
      rows: [{ id: "1", section: "a" }],
      choices: ["a", "b", "c"],
      table: true,
      collapsed: new Set(),
      hidden: new Set(["b"]),
      order: ["c", "a"],
      editable: false,
    });
    const keys = lines.flatMap((line) =>
      line.kind === "header" ? [line.key] : []
    );
    expect(keys).toEqual(["c", "a"]);
  });
});

describe("section order", () => {
  it("puts sections missing from the stored order last and drops unknown ones", () => {
    expect(orderedSectionKeys(["a", "b", "c"])).toEqual([
      "none",
      "a",
      "b",
      "c",
    ]);
    expect(
      orderedSectionKeys(["a", "b", "c"], ["c", "gone", "a", "c"])
    ).toEqual(["c", "a", "none", "b"]);
  });

  it("moves a section past the nearest one that is shown", () => {
    const keys = ["none", "a", "b", "c"];
    expect(moveSection(keys, "c", -1, new Set(["b"]))).toEqual([
      "none",
      "c",
      "a",
      "b",
    ]);
    expect(moveSection(keys, "a", 1, new Set())).toEqual([
      "none",
      "b",
      "a",
      "c",
    ]);
    expect(moveSection(keys, "none", -1, new Set())).toBe(keys);
    expect(moveSection(keys, "c", 1, new Set())).toBe(keys);
    expect(moveSection(keys, "a", 1, new Set(["b", "c"]))).toBe(keys);
  });

  it("moves a dragged section to the place of another and toggles hiding", () => {
    expect(reorderSection(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
    expect(reorderSection(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    const same = ["a", "b"];
    expect(reorderSection(same, "a", "a")).toBe(same);
    expect(toggleHidden(undefined, "a")).toEqual(["a"]);
    expect(toggleHidden(["a", "b"], "a")).toEqual(["b"]);
  });
});
