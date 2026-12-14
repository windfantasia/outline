import { layoutTimeline } from "./timelineSections";

describe("layoutTimeline", () => {
  it("lists rows and ends with a line to add one when not grouped", () => {
    const { lines, rowLine } = layoutTimeline({
      rows: [
        { id: "1", section: null },
        { id: "2", section: null },
      ],
      collapsed: new Set(),
      editable: true,
    });
    expect(lines.map((line) => line.kind)).toEqual(["row", "row", "add"]);
    expect(rowLine.get("2")).toBe(1);
  });

  it("adds no line when it is not editable", () => {
    const { lines } = layoutTimeline({
      rows: [{ id: "1", section: null }],
      collapsed: new Set(),
      editable: false,
    });
    expect(lines.map((line) => line.kind)).toEqual(["row"]);
  });

  it("groups by the order of the choices and puts rows without a value last", () => {
    const { lines, rowLine } = layoutTimeline({
      rows: [
        { id: "1", section: "b" },
        { id: "2", section: null },
        { id: "3", section: "a" },
        { id: "4", section: "gone" },
      ],
      choices: ["a", "b"],
      collapsed: new Set(),
      editable: true,
    });
    expect(lines.map((line) => line.kind)).toEqual([
      "header",
      "row",
      "add",
      "header",
      "row",
      "add",
      "header",
      "row",
      "row",
      "add",
    ]);
    expect(rowLine.get("3")).toBe(1);
    expect(rowLine.get("1")).toBe(4);
    expect(rowLine.get("2")).toBe(7);
    expect(rowLine.get("4")).toBe(8);
  });

  it("keeps the header of an empty section", () => {
    const { lines } = layoutTimeline({
      rows: [],
      choices: ["a"],
      collapsed: new Set(),
      editable: false,
    });
    expect(lines).toEqual([
      { kind: "header", key: "a", value: "a", count: 0, collapsed: false },
      { kind: "header", key: "none", value: null, count: 0, collapsed: false },
    ]);
  });

  it("hides the rows and the add line of a collapsed section", () => {
    const { lines, rowLine } = layoutTimeline({
      rows: [
        { id: "1", section: "a" },
        { id: "2", section: "b" },
      ],
      choices: ["a", "b"],
      collapsed: new Set(["a"]),
      editable: true,
    });
    expect(rowLine.has("1")).toBe(false);
    expect(rowLine.get("2")).toBe(2);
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
      collapsed: new Set(),
      editable: true,
    });
    const adds = lines.filter((line) => line.kind === "add");
    expect(adds).toEqual([
      { kind: "add", value: "a" },
      { kind: "add", value: null },
    ]);
  });
});
