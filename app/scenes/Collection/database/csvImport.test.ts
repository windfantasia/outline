import { DatabasePropertyType } from "@shared/types";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import {
  buildRows,
  dataRows,
  guessMapping,
  importableProperties,
} from "./csvImport";

const property = (
  id: string,
  name: string,
  type: DatabasePropertyType,
  options: DatabaseProperty["options"] = {}
): DatabaseProperty => ({
  id,
  collectionId: "c",
  name,
  type,
  options,
  index: null,
});

const properties = [
  property("p1", "Notes", DatabasePropertyType.Text),
  property("p2", "Count", DatabasePropertyType.Number),
  property("p3", "Files", DatabasePropertyType.File),
  property("p4", "Created", DatabasePropertyType.CreatedTime),
  property("p5", "Stage", DatabasePropertyType.Select, {
    choices: [{ id: "c1", name: "Open", color: "#ff0000" }],
  }),
];

describe("importableProperties", () => {
  it("leaves out files and computed properties", () => {
    expect(importableProperties(properties).map((p) => p.id)).toEqual([
      "p1",
      "p2",
      "p5",
    ]);
  });
});

describe("guessMapping", () => {
  it("uses the column named like the title, whatever its position", () => {
    expect(guessMapping(["Notes", "제목"], properties)).toEqual([
      { kind: "property", propertyId: "p1" },
      { kind: "title" },
    ]);
  });

  it("uses the first column when none is named like the title", () => {
    expect(guessMapping(["Thing", "notes", "Other"], properties)).toEqual([
      { kind: "title" },
      { kind: "property", propertyId: "p1" },
      { kind: "new" },
    ]);
  });

  it("does not import into files and does not use a property twice", () => {
    expect(
      guessMapping(["Name", "Files", "Notes", "NOTES", ""], properties)
    ).toEqual([
      { kind: "title" },
      { kind: "new" },
      { kind: "property", propertyId: "p1" },
      { kind: "new" },
      { kind: "skip" },
    ]);
  });
});

describe("buildRows", () => {
  const table = [
    ["Name", "Notes", "Count", "Stage"],
    ["A", "hello", "3", "Open"],
    ["", "", "", ""],
    ["B", "", "x", "Closed"],
  ];
  const mapping = guessMapping(table[0], properties);

  it("skips empty rows", () => {
    expect(dataRows(table)).toHaveLength(2);
  });

  it("converts values and collects choices that do not exist", () => {
    const { rows, newChoices } = buildRows(table, mapping, properties);
    expect(rows[0]).toEqual({
      title: "A",
      values: { p1: "hello", p2: 3, p5: "c1" },
    });
    expect(rows[1].title).toBe("B");
    expect(rows[1].values.p2).toBeUndefined();
    expect(newChoices).toEqual({ p5: ["Closed"] });
  });

  it("ignores columns that are not imported", () => {
    const { rows } = buildRows(
      table,
      [{ kind: "title" }, { kind: "skip" }, { kind: "skip" }, { kind: "skip" }],
      properties
    );
    expect(rows[0]).toEqual({ title: "A", values: {} });
  });
});
