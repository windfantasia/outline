import { DatabasePropertyType } from "../../types";
import { evaluateFormula } from "./evaluator";
import { toFormulaInput, toFormulaListInput } from "./inputs";
import { parseFormula } from "./parser";
import { formulaReadsRelatedRows, toStoredFormula } from "./references";
import type { FormulaInput } from "./types";
import { maxFormulaListLength } from "./values";

const text = (value: string): FormulaInput => ({ kind: "text", value });
const num = (value: number): FormulaInput => ({ kind: "number", value });
const list = (items: FormulaInput[], joined?: string): FormulaInput => ({
  kind: "list",
  items,
  text:
    joined ??
    items
      .map((item) =>
        item.kind === "text" || item.kind === "number" ? String(item.value) : ""
      )
      .join(", "),
});
const row = (id: string, title: string): FormulaInput => ({
  kind: "row",
  id,
  title,
});

const values: Record<string, FormulaInput> = {
  Tags: list([text("b"), text("a"), text("c"), text("a")]),
  Numbers: list([num(3), num(1), num(2)]),
  Empty: list([], ""),
  Tasks: list(
    [row("r1", "One"), row("r2", "Two"), row("r3", "Three")],
    "One, Two, Three"
  ),
  Name: text("x"),
};

const related: Record<string, Record<string, FormulaInput>> = {
  r1: { hours: num(2), done: { kind: "boolean", value: true } },
  r2: { hours: num(5), done: { kind: "boolean", value: false } },
  r3: { hours: num(1), done: { kind: "boolean", value: true } },
};

const run = (source: string, input: Record<string, FormulaInput> = values) => {
  const parsed = parseFormula(source);
  if ("error" in parsed) {
    throw new Error(parsed.error.message);
  }
  return evaluateFormula(parsed.ast, {
    getValue: (key) => input[key] ?? { kind: "empty" },
    getRelatedValue: (rowId, key) => related[rowId]?.[key] ?? { kind: "empty" },
    now: new Date("2026-01-01T00:00:00Z"),
  });
};

describe("list functions", () => {
  it("should map, filter and find items", () => {
    expect(run('map(prop("Numbers"), current * 2)')).toEqual(text("6, 2, 4"));
    expect(run('filter(prop("Numbers"), current > 1)')).toEqual(text("3, 2"));
    expect(run('find(prop("Numbers"), current < 3)')).toEqual(num(1));
    expect(run('find(prop("Numbers"), current > 9)')).toBeNull();
  });

  it("should tell whether some or every item matches", () => {
    expect(run('some(prop("Tags"), current == "a")')).toEqual({
      kind: "boolean",
      value: true,
    });
    expect(run('every(prop("Numbers"), current > 1)')).toEqual({
      kind: "boolean",
      value: false,
    });
    expect(run('every(prop("Empty"), current > 1)')).toEqual({
      kind: "boolean",
      value: true,
    });
  });

  it("should count and pick items", () => {
    expect(run('length(prop("Tags"))')).toEqual(num(4));
    expect(run('length(prop("Empty"))')).toEqual(num(0));
    expect(run('at(prop("Tags"), 1)')).toEqual(text("a"));
    expect(run('at(prop("Tags"), -1)')).toEqual(text("a"));
    expect(run('at(prop("Tags"), 9)')).toBeNull();
    expect(run('first(prop("Tags"))')).toEqual(text("b"));
    expect(run('last(prop("Numbers"))')).toEqual(num(2));
    expect(run('first(prop("Empty"))')).toBeNull();
  });

  it("should sort, reverse and remove repeated items", () => {
    expect(run('sort(prop("Tags"))')).toEqual(text("a, a, b, c"));
    expect(run('sort(prop("Numbers"))')).toEqual(text("1, 2, 3"));
    expect(run('sort(prop("Numbers"), 0 - current)')).toEqual(text("3, 2, 1"));
    expect(run('reverse(prop("Numbers"))')).toEqual(text("2, 1, 3"));
    expect(run('unique(prop("Tags"))')).toEqual(text("b, a, c"));
  });

  it("should join, include and sum items", () => {
    expect(run('join(map(prop("Tags"), current), "-")')).toEqual(
      text("b-a-c-a")
    );
    expect(run('join(", ", "a", "b")')).toEqual(text("a, b"));
    expect(run('includes(prop("Tags"), "c")')).toEqual({
      kind: "boolean",
      value: true,
    });
    expect(run('includes(prop("Tags"), "z")')).toEqual({
      kind: "boolean",
      value: false,
    });
    expect(run('includes(prop("Tasks"), "Two")')).toEqual({
      kind: "boolean",
      value: true,
    });
    expect(run('sum(map(prop("Numbers"), current))')).toEqual(num(6));
    expect(run('sum(map(prop("Numbers"), current), 4)')).toEqual(num(10));
    expect(run('min(map(prop("Numbers"), current))')).toEqual(num(1));
    expect(run('max(map(prop("Empty"), current))')).toBeNull();
    expect(run("sum(1, 2)")).toEqual(num(3));
  });

  it("should read current and index inside the expression", () => {
    expect(run('map(prop("Tags"), current + index)')).toEqual(
      text("b0, a1, c2, a3")
    );
    expect(run('map(prop("Numbers"), map(prop("Tags"), index))')).toEqual(
      text("0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3")
    );
    expect(run("current + 1")).toMatchObject({ kind: "error" });
    expect(run("index")).toMatchObject({ kind: "error" });
  });

  it("should calculate methods as functions with the value first", () => {
    const pairs = [
      ['prop("Numbers").map(current * 2)', 'map(prop("Numbers"), current * 2)'],
      [
        'prop("Tags").filter(current != "a")',
        'filter(prop("Tags"), current != "a")',
      ],
      ['prop("Tags").sort().join("")', 'join(sort(prop("Tags")), "")'],
      [
        'prop("Numbers").map(current).sum()',
        'sum(map(prop("Numbers"), current))',
      ],
      ['prop("Tags").length()', 'length(prop("Tags"))'],
      ['prop("Name").upper()', 'upper(prop("Name"))'],
    ];
    for (const [method, call] of pairs) {
      expect(run(method)).toEqual(run(call));
    }
    expect(run('prop("Tags").unique().length()')).toEqual(num(3));
  });

  it("should read properties of related rows", () => {
    expect(run('prop("Tasks").map(current.prop("hours"))')).toEqual(
      text("2, 5, 1")
    );
    expect(run('prop("Tasks").map(current.prop("hours")).sum()')).toEqual(
      num(8)
    );
    expect(run('prop("Tasks").filter(current.prop("done"))')).toEqual(
      text("One, Three")
    );
    expect(run('prop("Tasks").first().prop("hours")')).toEqual(num(2));
    expect(run('prop("Tasks").map(current.prop("missing"))')).toBeNull();
    expect(run('prop("Tags").map(current.prop("hours"))')).toMatchObject({
      kind: "error",
    });
  });

  it("should read related rows as empty without a reader", () => {
    const parsed = parseFormula('prop("Tasks").first().prop("hours")');
    if ("error" in parsed) {
      throw new Error(parsed.error.message);
    }
    expect(
      evaluateFormula(parsed.ast, {
        getValue: (key) => values[key] ?? { kind: "empty" },
        now: new Date(),
      })
    ).toBeNull();
  });

  it("should fail when a list is too long", () => {
    const long = list(
      Array.from({ length: maxFormulaListLength + 1 }, (_, i) => num(i))
    );
    expect(run('prop("Long").length()', { Long: long })).toEqual(
      num(maxFormulaListLength + 1)
    );
    expect(run('prop("Long").map(current)', { Long: long })).toEqual({
      kind: "error",
      message: `List is longer than ${maxFormulaListLength} items`,
    });
  });

  it("should fail when the calculation takes too many steps", () => {
    const items = list(
      Array.from({ length: maxFormulaListLength }, (_, i) => num(i))
    );
    expect(
      run('prop("Items").map(prop("Items").map(current).length())', {
        Items: items,
      })
    ).toMatchObject({
      kind: "error",
      message: expect.stringContaining("steps"),
    });
  });

  it("should fail when the text of a list is too long", () => {
    const items = list(
      Array.from({ length: 20 }, () => text("x".repeat(600))),
      ""
    );
    expect(run('prop("Items").map(current)', { Items: items })).toMatchObject({
      kind: "error",
      message: expect.stringContaining("characters"),
    });
  });
});

describe("lists read as text", () => {
  it("should read a list as its text where text is expected", () => {
    expect(run('prop("Tags") == "b, a, c, a"')).toEqual({
      kind: "boolean",
      value: true,
    });
    expect(run('prop("Tags") + "!"')).toEqual(text("b, a, c, a!"));
    expect(run('contains(prop("Tags"), "c")')).toEqual({
      kind: "boolean",
      value: true,
    });
    expect(run('prop("Tasks")')).toEqual(text("One, Two, Three"));
    expect(run('empty(prop("Empty"))')).toEqual({
      kind: "boolean",
      value: true,
    });
    expect(run('prop("Empty")')).toBeNull();
  });

  it("should keep the text toFormulaInput gives", () => {
    const choices = [
      { id: "c1", name: "Todo" },
      { id: "c2", name: "Done" },
    ];
    const lookups = {
      users: { u1: { name: "Ann" }, u2: { name: "Bob" } },
      documents: { d1: "Doc one", d2: "Doc two" },
    };
    const cases: [Parameters<typeof toFormulaInput>[0], unknown][] = [
      [
        { type: DatabasePropertyType.MultiSelect, options: { choices } },
        ["c1", "c2"],
      ],
      [{ type: DatabasePropertyType.Person }, ["u1", "u2", "u9"]],
      [{ type: DatabasePropertyType.Relation }, ["d1", "d9", "d2"]],
      [
        { type: DatabasePropertyType.Rollup },
        { kind: "items", items: [{ text: "a" }, { text: "" }, { text: "b" }] },
      ],
      [
        { type: DatabasePropertyType.MultiSelect, options: { choices } },
        undefined,
      ],
    ];
    for (const [property, value] of cases) {
      const legacy = toFormulaInput(property, value, lookups);
      const input = toFormulaListInput(property, value, lookups);
      expect(input.kind).toBe("list");
      expect(
        evaluateFormula(
          { type: "prop", key: "x", position: 0 },
          { getValue: () => input, now: new Date() }
        )
      ).toEqual(
        evaluateFormula(
          { type: "prop", key: "x", position: 0 },
          { getValue: () => legacy, now: new Date() }
        )
      );
    }
    expect(
      toFormulaListInput(
        { type: DatabasePropertyType.Relation },
        ["d1", "d9", "d2"],
        lookups
      )
    ).toEqual({
      kind: "list",
      items: [row("d1", "Doc one"), row("d2", "Doc two")],
      text: "Doc one, Doc two",
    });
  });
});

describe("list properties in functions that read text", () => {
  const choices = [
    { id: "c1", name: "Todo" },
    { id: "c2", name: "Done" },
    { id: "c3", name: "5" },
  ];
  const lookups = {
    users: { u1: { name: "Ann" }, u2: { name: "Bob" } },
    documents: { d1: "Doc one", d2: "Doc two" },
  };
  const tags = { type: DatabasePropertyType.MultiSelect, options: { choices } };
  const properties: Record<
    string,
    [Parameters<typeof toFormulaInput>[0], unknown]
  > = {
    Tags: [tags, ["c1", "c2"]],
    One: [tags, ["c3"]],
    None: [tags, []],
    People: [{ type: DatabasePropertyType.Person }, ["u1", "u2"]],
    Tasks: [{ type: DatabasePropertyType.Relation }, ["d1", "d2"]],
    Rollup: [
      { type: DatabasePropertyType.Rollup },
      { kind: "items", items: [{ text: "3" }, { text: "4" }] },
    ],
  };
  const read = (convert: typeof toFormulaInput): Record<string, FormulaInput> =>
    Object.fromEntries(
      Object.entries(properties).map(([key, [property, value]]) => [
        key,
        convert(property, value, lookups),
      ])
    );
  const lists = read(toFormulaListInput);
  const texts = read(toFormulaInput);

  it("should count the items of a list property with length()", () => {
    expect(run('length(prop("Tags"))', lists)).toEqual(num(2));
    expect(run('length(prop("Tags"))', texts)).toEqual(num(10));
    expect(run('prop("People").length()', lists)).toEqual(num(2));
    expect(run('length(prop("None"))', lists)).toEqual(num(0));
    expect(run('length("abc")', lists)).toEqual(num(3));
    expect(run('length(prop("Tasks") + "")', lists)).toEqual(num(16));
  });

  it("should give the results the properties gave as text", () => {
    const formulas = [
      'contains(prop("Tags"), "Todo")',
      'empty(prop("Tags"))',
      'empty(prop("None"))',
      'prop("Tags") + "!"',
      'prop("None") + "!"',
      'concat(prop("Tags"), "-", prop("People"))',
      'prop("Tags") == "Todo, Done"',
      'prop("None") == ""',
      'prop("None") != prop("Tags")',
      'prop("Tags") < "Z"',
      'prop("Tasks") > "A"',
      'format(prop("Tasks"))',
      'toNumber(prop("One"))',
      'toNumber(prop("Tags"))',
      'if(prop("None"), 1, 2)',
      'if(prop("Tags"), 1, 2)',
      'if(true, prop("Tags"), "x")',
      'ifs(false, 1, prop("People"))',
      'prop("None") and true',
      'prop("None") or true',
      'and(prop("None"), true)',
      'not(prop("None"))',
      'not prop("None")',
      'replace(prop("Tags"), "Todo", "X")',
      'replaceAll(prop("People"), "n", "N")',
      'upper(prop("Tasks"))',
      'substring(prop("Tags"), 0, 4)',
      'startsWith(prop("Rollup"), "3")',
      'sum(prop("One"))',
      'sum(prop("None"), 4)',
      'sum(prop("Rollup"))',
      'min(prop("None"), 1)',
      'max(prop("Tags"), 1)',
      'join(prop("Tags"), "-")',
      'join("-", prop("Tags"), prop("People"))',
      'join(prop("None"), "-")',
      'prop("Rollup")',
      'prop("None")',
      'dateAdd(prop("None"), 1, "days")',
      'year(prop("Tags"))',
      'abs(prop("None"))',
      '-prop("None")',
      'prop("None") * 2',
    ];
    for (const formula of formulas) {
      expect([formula, run(formula, lists)]).toEqual([
        formula,
        run(formula, texts),
      ]);
    }
  });
});

describe("list syntax", () => {
  it("should read methods and variables", () => {
    const parsed = parseFormula('prop("A").map(current.prop("id") + index)');
    expect(parsed).toMatchObject({
      ast: {
        type: "call",
        name: "map",
        args: [
          { type: "prop", key: "A" },
          {
            type: "binary",
            left: {
              type: "call",
              name: "prop",
              args: [{ type: "variable", name: "current" }, { value: "id" }],
            },
            right: { type: "variable", name: "index" },
          },
        ],
      },
    });
    expect("ast" in parsed && formulaReadsRelatedRows(parsed.ast)).toBe(true);
    const plain = parseFormula('prop("A").length()');
    expect("ast" in plain && formulaReadsRelatedRows(plain.ast)).toBe(false);
  });

  it("should reject a malformed method", () => {
    expect(parseFormula('prop("A").')).toHaveProperty("error");
    expect(parseFormula('prop("A").map')).toHaveProperty("error");
    expect(parseFormula("current.prop(1)")).toHaveProperty("error");
  });

  it("should not rewrite the properties of related rows", () => {
    expect(
      toStoredFormula('prop("Tasks").map(current.prop("Hours"))', [
        { id: "p1", name: "Tasks", type: DatabasePropertyType.Relation },
      ])
    ).toEqual({ formula: 'prop("p1").map(current.prop("Hours"))' });
  });
});
