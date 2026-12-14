import { DatabasePropertyType } from "../../types";
import { formatFormulaValue, toFormulaInput } from "./inputs";

const lookups = {
  users: { u1: { name: "Ann" }, u2: { name: "Bob" } },
  documents: { d1: "Doc one" },
};
const choices = [
  { id: "c1", name: "Todo" },
  { id: "c2", name: "Done" },
];

describe("toFormulaInput", () => {
  it("should convert numbers and ids", () => {
    expect(toFormulaInput({ type: DatabasePropertyType.Number }, 4)).toEqual({
      kind: "number",
      value: 4,
    });
    expect(toFormulaInput({ type: DatabasePropertyType.UniqueId }, 7)).toEqual({
      kind: "number",
      value: 7,
    });
    expect(
      toFormulaInput({ type: DatabasePropertyType.Number }, undefined)
    ).toEqual({ kind: "empty" });
  });

  it("should convert text like properties and the title", () => {
    for (const type of [
      DatabasePropertyType.Text,
      DatabasePropertyType.Url,
      DatabasePropertyType.Email,
      DatabasePropertyType.Phone,
    ]) {
      expect(toFormulaInput({ type }, "x")).toEqual({
        kind: "text",
        value: "x",
      });
    }
    expect(toFormulaInput("title", "Hello")).toEqual({
      kind: "text",
      value: "Hello",
    });
    expect(toFormulaInput("title", "")).toEqual({ kind: "empty" });
  });

  it("should convert checkboxes, a missing one reads as false", () => {
    const checkbox = { type: DatabasePropertyType.Checkbox };
    expect(toFormulaInput(checkbox, true)).toEqual({
      kind: "boolean",
      value: true,
    });
    expect(toFormulaInput(checkbox, undefined)).toEqual({
      kind: "boolean",
      value: false,
    });
  });

  it("should convert dates and times", () => {
    expect(
      toFormulaInput(
        { type: DatabasePropertyType.Date },
        { start: "2026-03-01", end: "2026-03-02", time: false }
      )
    ).toEqual({
      kind: "date",
      value: { start: "2026-03-01", end: "2026-03-02" },
    });
    expect(
      toFormulaInput(
        { type: DatabasePropertyType.CreatedTime },
        "2026-03-01T10:00:00.000Z"
      )
    ).toEqual({
      kind: "date",
      value: { start: "2026-03-01T10:00:00.000Z", time: true },
    });
    expect(
      toFormulaInput(
        { type: DatabasePropertyType.UpdatedTime },
        new Date("2026-03-01T10:00:00.000Z")
      )
    ).toEqual({
      kind: "date",
      value: { start: "2026-03-01T10:00:00.000Z", time: true },
    });
    expect(toFormulaInput({ type: DatabasePropertyType.Date }, "x")).toEqual({
      kind: "empty",
    });
  });

  it("should convert choices, people and relations to names", () => {
    const select = { type: DatabasePropertyType.Select, options: { choices } };
    expect(toFormulaInput(select, "c2")).toEqual({
      kind: "text",
      value: "Done",
    });
    expect(
      toFormulaInput(
        { type: DatabasePropertyType.MultiSelect, options: { choices } },
        ["c1", "c2"]
      )
    ).toEqual({ kind: "text", value: "Todo, Done" });
    expect(
      toFormulaInput(
        { type: DatabasePropertyType.Person },
        ["u1", "u2"],
        lookups
      )
    ).toEqual({ kind: "text", value: "Ann, Bob" });
    expect(
      toFormulaInput({ type: DatabasePropertyType.CreatedBy }, "u2", lookups)
    ).toEqual({ kind: "text", value: "Bob" });
    expect(
      toFormulaInput({ type: DatabasePropertyType.Relation }, ["d1"], lookups)
    ).toEqual({ kind: "text", value: "Doc one" });
    expect(toFormulaInput(select, undefined)).toEqual({ kind: "empty" });
  });

  it("should convert rollups", () => {
    const rollup = { type: DatabasePropertyType.Rollup };
    expect(toFormulaInput(rollup, { kind: "number", value: 3 })).toEqual({
      kind: "number",
      value: 3,
    });
    expect(toFormulaInput(rollup, { kind: "percent", value: 50 })).toEqual({
      kind: "number",
      value: 50,
    });
    expect(
      toFormulaInput(rollup, {
        kind: "date",
        value: { start: "2026-03-01", time: false },
      })
    ).toEqual({ kind: "date", value: { start: "2026-03-01" } });
    expect(
      toFormulaInput(rollup, {
        kind: "items",
        items: [{ text: "a" }, { text: "" }, { text: "b", color: "#fff" }],
      })
    ).toEqual({ kind: "text", value: "a, b" });
    expect(toFormulaInput(rollup, null)).toEqual({ kind: "empty" });
  });

  it("should convert formula results", () => {
    const formula = { type: DatabasePropertyType.Formula };
    expect(toFormulaInput(formula, { kind: "number", value: 2 })).toEqual({
      kind: "number",
      value: 2,
    });
    expect(toFormulaInput(formula, { kind: "boolean", value: false })).toEqual({
      kind: "boolean",
      value: false,
    });
    expect(
      toFormulaInput(formula, {
        kind: "date",
        value: { start: "2026-03-01" },
      })
    ).toEqual({ kind: "date", value: { start: "2026-03-01" } });
    expect(toFormulaInput(formula, { kind: "error", message: "bad" })).toEqual({
      kind: "error",
      message: "bad",
    });
    expect(toFormulaInput(formula, null)).toEqual({ kind: "empty" });
  });
});

describe("formatFormulaValue", () => {
  it("should write each kind", () => {
    expect(formatFormulaValue({ kind: "text", value: "a" })).toBe("a");
    expect(formatFormulaValue({ kind: "boolean", value: true })).toBe("true");
    expect(formatFormulaValue({ kind: "boolean", value: false })).toBe("false");
    expect(formatFormulaValue({ kind: "number", value: 0.1 + 0.2 })).toBe(
      "0.3"
    );
    expect(
      formatFormulaValue({
        kind: "date",
        value: { start: "2026-03-01", end: "2026-03-05" },
      })
    ).toBe("2026-03-01 → 2026-03-05");
    expect(
      formatFormulaValue({ kind: "date", value: { start: "2026-03-01" } })
    ).toBe("2026-03-01");
  });

  it("should write nothing for errors and no result", () => {
    expect(formatFormulaValue(null)).toBe("");
    expect(formatFormulaValue(undefined)).toBe("");
    expect(formatFormulaValue({ kind: "error", message: "x" })).toBe("");
  });

  it("should apply the number format", () => {
    const number = { kind: "number", value: 1234.5 } as const;
    expect(
      formatFormulaValue(number, { options: { numberFormat: "comma" } })
    ).toBe("1,234.5");
    expect(
      formatFormulaValue(number, { options: { numberFormat: "percent" } })
    ).toBe("1234.5%");
    expect(
      formatFormulaValue(number, { options: { numberFormat: "plain" } })
    ).toBe("1234.5");
  });
});
