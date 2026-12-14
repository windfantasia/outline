import { DatabasePropertyType } from "../../types";
import { parseFormula } from "./parser";
import {
  formulaResultType,
  orderFormulas,
  toDisplayFormula,
  toStoredFormula,
} from "./references";
import type { FormulaProperty } from "./types";

const property = (
  id: string,
  name: string,
  type: DatabasePropertyType,
  formula?: string
): FormulaProperty => ({
  id,
  name,
  type,
  options: formula === undefined ? {} : { formula },
});

const properties = [
  property("p-price", "Price", DatabasePropertyType.Number),
  property("p-name", "Name", DatabasePropertyType.Text),
  property("p-done", "Done", DatabasePropertyType.Checkbox),
  property("p-due", "Due", DatabasePropertyType.Date),
  property("p-quote", 'He said "hi"', DatabasePropertyType.Text),
  property("p-title", "Title", DatabasePropertyType.Text),
];

describe("toStoredFormula", () => {
  it("should replace names with ids ignoring case", () => {
    expect(
      toStoredFormula('prop("price") * 2 + prop("NAME")', properties)
    ).toEqual({ formula: 'prop("p-price") * 2 + prop("p-name")' });
  });

  it("should keep ids and the title", () => {
    expect(
      toStoredFormula('prop("p-price") + prop("Title") + prop("title")', [
        properties[0],
      ])
    ).toEqual({ formula: 'prop("p-price") + prop("title") + prop("title")' });
  });

  it("should not touch text inside strings", () => {
    expect(
      toStoredFormula('concat("prop(\\"Price\\")", prop("price"))', properties)
    ).toEqual({ formula: 'concat("prop(\\"Price\\")", prop("p-price"))' });
    expect(toStoredFormula('"prop(\\"nope\\")"', properties)).toEqual({
      formula: '"prop(\\"nope\\")"',
    });
  });

  it("should escape names with quotes", () => {
    expect(toStoredFormula('prop("He said \\"hi\\"")', properties)).toEqual({
      formula: 'prop("p-quote")',
    });
  });

  it("should report a property that is not found", () => {
    expect(toStoredFormula('1 + prop("zzz")', properties)).toEqual({
      error: { message: 'Unknown property "zzz"', position: 9 },
    });
  });

  it("should report a formula that cannot be read", () => {
    const result = toStoredFormula('prop("a', properties);
    expect("error" in result && result.error.message).toBe(
      "Unterminated string"
    );
  });

  it("should not be fooled by names that look like functions", () => {
    expect(
      toStoredFormula('PROP ( "price" ) + notprop("price")', properties)
    ).toEqual({ formula: 'PROP ( "p-price" ) + notprop("price")' });
  });
});

describe("toDisplayFormula", () => {
  it("should replace ids with names", () => {
    expect(
      toDisplayFormula('prop("p-price") + prop("title")', properties)
    ).toEqual({ formula: 'prop("Price") + prop("title")' });
  });

  it("should quote names that contain quotes", () => {
    const result = toDisplayFormula('prop("p-quote")', properties);
    expect(result).toEqual({ formula: 'prop("He said \\"hi\\"")' });
    expect(
      toStoredFormula((result as { formula: string }).formula, properties)
    ).toEqual({ formula: 'prop("p-quote")' });
  });

  it("should keep the id of a property named title", () => {
    expect(toDisplayFormula('prop("p-title")', properties)).toEqual({
      formula: 'prop("p-title")',
    });
  });

  it("should report an id that is not found", () => {
    const result = toDisplayFormula('prop("gone")', properties);
    expect("error" in result && result.error.position).toBe(5);
  });

  it("should survive a rename", () => {
    const stored = toStoredFormula('prop("Price")', properties);
    const renamed = properties.map((item) =>
      item.id === "p-price" ? { ...item, name: "Cost" } : item
    );
    expect(
      toDisplayFormula((stored as { formula: string }).formula, renamed)
    ).toEqual({ formula: 'prop("Cost")' });
  });
});

describe("formulaResultType", () => {
  const typeOf = (source: string, list: FormulaProperty[] = properties) => {
    const parsed = parseFormula(source);
    if ("error" in parsed) {
      throw new Error(parsed.error.message);
    }
    return formulaResultType(parsed.ast, list);
  };

  it("should type literals and operators", () => {
    expect(typeOf("1")).toBe("number");
    expect(typeOf('"a"')).toBe("text");
    expect(typeOf("true")).toBe("boolean");
    expect(typeOf("1 * 2")).toBe("number");
    expect(typeOf("-1")).toBe("number");
    expect(typeOf("1 < 2")).toBe("boolean");
    expect(typeOf("not true")).toBe("boolean");
    expect(typeOf("1 + 2")).toBe("number");
    expect(typeOf('1 + "a"')).toBe("text");
    expect(typeOf('prop("p-due") + 1')).toBe("unknown");
  });

  it("should type properties", () => {
    expect(typeOf('prop("p-price")')).toBe("number");
    expect(typeOf('prop("Name")')).toBe("text");
    expect(typeOf('prop("p-done")')).toBe("boolean");
    expect(typeOf('prop("p-due")')).toBe("date");
    expect(typeOf('prop("title")')).toBe("text");
    expect(typeOf('prop("zzz")')).toBe("unknown");
  });

  it("should type functions", () => {
    expect(typeOf('upper("a")')).toBe("text");
    expect(typeOf("now()")).toBe("date");
    expect(typeOf('length("a")')).toBe("number");
    expect(typeOf('contains("a", "b")')).toBe("boolean");
    expect(typeOf("nope()")).toBe("unknown");
  });

  it("should type the branches of if and ifs", () => {
    expect(typeOf('if(true, "a", "b")')).toBe("text");
    expect(typeOf('if(true, 1, "b")')).toBe("unknown");
    expect(typeOf("ifs(true, 1, false, 2, 3)")).toBe("number");
    expect(typeOf('ifs(true, 1, false, "x", 3)')).toBe("unknown");
  });

  it("should follow other formulas and stop at cycles", () => {
    const list = [
      ...properties,
      property("f1", "F1", DatabasePropertyType.Formula, 'prop("p-price") > 1'),
      property("f2", "F2", DatabasePropertyType.Formula, 'prop("f3")'),
      property("f3", "F3", DatabasePropertyType.Formula, 'prop("f2")'),
    ];
    expect(typeOf('prop("f1")', list)).toBe("boolean");
    expect(typeOf('prop("f2")', list)).toBe("unknown");
  });

  it("should type rollups by their calculation", () => {
    const rollup = (rollupCalculation: string): FormulaProperty => ({
      id: "r",
      name: "R",
      type: DatabasePropertyType.Rollup,
      options: { rollupCalculation } as FormulaProperty["options"],
    });
    expect(typeOf('prop("r")', [rollup("count_all")])).toBe("number");
    expect(typeOf('prop("r")', [rollup("sum")])).toBe("number");
    expect(typeOf('prop("r")', [rollup("show_original")])).toBe("unknown");
    expect(typeOf('prop("r")', [rollup("min")])).toBe("unknown");
  });
});

describe("orderFormulas", () => {
  const formula = (id: string, source?: string) =>
    property(id, id.toUpperCase(), DatabasePropertyType.Formula, source);

  it("should put each formula after the ones it reads", () => {
    const result = orderFormulas([
      formula("a", 'prop("b") + 1'),
      formula("b", 'prop("c")'),
      formula("c", "1"),
      property("n", "N", DatabasePropertyType.Number),
    ]);
    expect(result.order).toEqual(["c", "b", "a"]);
    expect(result.cyclic).toEqual([]);
    expect(result.depth).toEqual({ c: 0, b: 1, a: 2 });
  });

  it("should find references by name", () => {
    const result = orderFormulas([
      formula("a", 'prop("B")'),
      formula("b", "1"),
    ]);
    expect(result.order).toEqual(["b", "a"]);
  });

  it("should find cycles and self references", () => {
    const result = orderFormulas([
      formula("x", 'prop("y")'),
      formula("y", 'prop("x")'),
      formula("z", 'prop("x") + prop("w")'),
      formula("w", "1"),
      formula("s", 'prop("s")'),
    ]);
    expect(result.cyclic).toEqual(["x", "y", "s"]);
    expect(result.order).toEqual(["w", "z"]);
    expect(result.depth.w).toBe(0);
  });

  it("should count formulas without a readable formula as reading nothing", () => {
    const result = orderFormulas([
      formula("a", "1 +"),
      formula("b"),
      formula("c", 'prop("a")'),
    ]);
    expect(result.order).toEqual(["a", "b", "c"]);
    expect(result.depth).toEqual({ a: 0, b: 0, c: 1 });
  });

  it("should measure a chain longer than the limit", () => {
    const chain = Array.from({ length: 12 }, (_, i) =>
      formula(`f${i}`, i === 0 ? "1" : `prop("f${i - 1}")`)
    );
    expect(orderFormulas(chain).depth.f11).toBe(11);
  });
});
