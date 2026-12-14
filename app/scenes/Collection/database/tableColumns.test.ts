import {
  clampColumnWidth,
  columnWidthOf,
  movePropertyId,
  setPropertyVisible,
  visibleProperties,
} from "./tableColumns";

const properties = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("tableColumns", () => {
  it("shows every property in schema order unless a list is saved", () => {
    expect(visibleProperties(properties).map((p) => p.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(
      visibleProperties(properties, ["c", "gone", "a", "c"]).map((p) => p.id)
    ).toEqual(["c", "a"]);
  });

  it("shows, hides and moves properties", () => {
    expect(setPropertyVisible(properties, ["a", "c"], "b", true)).toEqual([
      "a",
      "c",
      "b",
    ]);
    expect(setPropertyVisible(properties, undefined, "b", false)).toEqual([
      "a",
      "c",
    ]);
    expect(movePropertyId(properties, undefined, "c", -1)).toEqual([
      "a",
      "c",
      "b",
    ]);
    expect(movePropertyId(properties, undefined, "a", -1)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("limits and defaults column widths", () => {
    expect(clampColumnWidth(10)).toBe(60);
    expect(clampColumnWidth(5000)).toBe(800);
    expect(clampColumnWidth(120.4)).toBe(120);
    expect(columnWidthOf(undefined, "title")).toBe(240);
    expect(columnWidthOf({ a: 90 }, "a")).toBe(90);
    expect(columnWidthOf({ a: 90 }, "b")).toBe(160);
  });
});
