import { layoutTimeline, scaleLines } from "./timelineSections";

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
});
