import { randomUUID } from "node:crypto";
import { DatabaseCalculation, DatabasePropertyType } from "../types";
import { DatabaseRollupHelper } from "./DatabaseRollupHelper";

const computeRollup = (
  ...args: Parameters<typeof DatabaseRollupHelper.computeRollup>
) => DatabaseRollupHelper.computeRollup(...args);

const choiceA = randomUUID();
const choiceB = randomUUID();
const select = {
  type: DatabasePropertyType.Select,
  options: {
    choices: [
      { id: choiceA, name: "Todo", color: "#ff0000" },
      { id: choiceB, name: "Done" },
    ],
  },
};
const number = { type: DatabasePropertyType.Number };
const date = { type: DatabasePropertyType.Date };
const checkbox = { type: DatabasePropertyType.Checkbox };

describe("DatabaseRollupHelper", () => {
  describe("show_original", () => {
    it("should list titles and skip empty ones", () => {
      expect(
        computeRollup("title", ["A", "", undefined, "B"], "show_original")
      ).toEqual({ kind: "items", items: [{ text: "A" }, { text: "B" }] });
    });

    it("should name choices with their colors", () => {
      expect(
        computeRollup(select, [choiceA, undefined, choiceB], "show_original")
      ).toEqual({
        kind: "items",
        items: [{ text: "Todo", color: "#ff0000" }, { text: "Done" }],
      });
    });

    it("should name people and documents from the lookups", () => {
      const user = randomUUID();
      const doc = randomUUID();
      const lookups = {
        users: { [user]: { name: "Ann" } },
        documents: { [doc]: "Spec" },
      };
      expect(
        computeRollup(
          { type: DatabasePropertyType.Person },
          [[user, randomUUID()]],
          "show_original",
          lookups
        )
      ).toEqual({ kind: "items", items: [{ text: "Ann" }] });
      expect(
        computeRollup(
          { type: DatabasePropertyType.Relation },
          [[doc]],
          "show_original",
          lookups
        )
      ).toEqual({ kind: "items", items: [{ text: "Spec" }] });
    });

    it("should write dates as days, numbers as they are and checks as marks", () => {
      expect(
        computeRollup(
          date,
          [
            { start: "2026-01-02", end: "2026-01-02" },
            {
              start: "2026-02-01T10:00:00.000Z",
              end: "2026-02-03T10:00:00.000Z",
            },
          ],
          "show_original"
        )
      ).toEqual({
        kind: "items",
        items: [{ text: "2026-01-02" }, { text: "2026-02-01 → 2026-02-03" }],
      });
      expect(computeRollup(number, [3, 0, 1.5], "show_original")).toEqual({
        kind: "items",
        items: [{ text: "3" }, { text: "0" }, { text: "1.5" }],
      });
      expect(
        computeRollup(checkbox, [true, false, undefined], "show_original")
      ).toEqual({ kind: "items", items: [{ text: "✓" }] });
    });

    it("should give nothing when every value is empty", () => {
      expect(computeRollup(number, [undefined], "show_original")).toBeNull();
      expect(computeRollup(number, [], "show_original")).toBeNull();
    });
  });

  describe("calculations", () => {
    it("should count rows and values", () => {
      const tags = { type: DatabasePropertyType.MultiSelect };
      const values = [[choiceA, choiceB], undefined, [choiceA]];
      expect(computeRollup(tags, values, DatabaseCalculation.CountAll)).toEqual(
        { kind: "number", value: 3 }
      );
      expect(
        computeRollup(tags, values, DatabaseCalculation.CountValues)
      ).toEqual({ kind: "number", value: 3 });
      expect(
        computeRollup(tags, values, DatabaseCalculation.CountUnique)
      ).toEqual({ kind: "number", value: 2 });
      expect(
        computeRollup(tags, values, DatabaseCalculation.CountEmpty)
      ).toEqual({ kind: "number", value: 1 });
      expect(
        computeRollup(tags, values, DatabaseCalculation.CountNotEmpty)
      ).toEqual({ kind: "number", value: 2 });
    });

    it("should give percentages with one decimal", () => {
      expect(
        computeRollup(
          number,
          [1, undefined, undefined],
          DatabaseCalculation.PercentNotEmpty
        )
      ).toEqual({ kind: "percent", value: 33.3 });
      expect(
        computeRollup(number, [], DatabaseCalculation.PercentEmpty)
      ).toBeNull();
    });

    it("should aggregate numbers", () => {
      const values = [4, undefined, 1, 2, 9];
      const result = (calculation: DatabaseCalculation) =>
        computeRollup(number, values, calculation);
      expect(result(DatabaseCalculation.Sum)).toEqual({
        kind: "number",
        value: 16,
      });
      expect(result(DatabaseCalculation.Average)).toEqual({
        kind: "number",
        value: 4,
      });
      expect(result(DatabaseCalculation.Median)).toEqual({
        kind: "number",
        value: 3,
      });
      expect(result(DatabaseCalculation.Min)).toEqual({
        kind: "number",
        value: 1,
      });
      expect(result(DatabaseCalculation.Max)).toEqual({
        kind: "number",
        value: 9,
      });
      expect(result(DatabaseCalculation.Range)).toEqual({
        kind: "number",
        value: 8,
      });
      expect(
        computeRollup(number, [undefined], DatabaseCalculation.Sum)
      ).toBeNull();
    });

    it("should find the earliest and latest days", () => {
      const values = [
        { start: "2026-03-01", end: "2026-03-05" },
        { start: "2026-02-10", end: "2026-02-10" },
        undefined,
      ];
      expect(computeRollup(date, values, DatabaseCalculation.Min)).toEqual({
        kind: "date",
        value: { start: "2026-02-10", time: false },
      });
      expect(computeRollup(date, values, DatabaseCalculation.Max)).toEqual({
        kind: "date",
        value: { start: "2026-03-05", time: false },
      });
      expect(computeRollup(date, values, DatabaseCalculation.Range)).toEqual({
        kind: "number",
        value: 23,
      });
    });

    it("should count checked boxes", () => {
      const values = [true, false, true, undefined];
      expect(
        computeRollup(checkbox, values, DatabaseCalculation.Checked)
      ).toEqual({ kind: "number", value: 2 });
      expect(
        computeRollup(checkbox, values, DatabaseCalculation.Unchecked)
      ).toEqual({ kind: "number", value: 2 });
      expect(
        computeRollup(checkbox, values, DatabaseCalculation.PercentChecked)
      ).toEqual({ kind: "percent", value: 50 });
    });

    it("should refuse a calculation the type does not allow", () => {
      expect(computeRollup("title", ["A"], DatabaseCalculation.Sum)).toBeNull();
      expect(
        computeRollup(select, [choiceA], DatabaseCalculation.Min)
      ).toBeNull();
    });
  });
});

describe("DatabaseRollupHelper.formatText", () => {
  it("should write each kind of value as text", () => {
    const formatText = (
      ...args: Parameters<typeof DatabaseRollupHelper.formatText>
    ) => DatabaseRollupHelper.formatText(...args);
    expect(
      formatText({ kind: "items", items: [{ text: "A" }, { text: "B" }] })
    ).toEqual("A, B");
    expect(formatText({ kind: "number", value: 8 })).toEqual("8");
    expect(formatText({ kind: "percent", value: 50 })).toEqual("50%");
    expect(
      formatText({ kind: "date", value: { start: "2026-02-01" } })
    ).toEqual("2026-02-01");
    expect(formatText(null)).toEqual("");
  });
});
