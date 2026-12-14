import { DatabaseValidation } from "../DatabasePropertyHelper";
import { formulaReferences } from "./references";
import { parseFormula } from "./parser";
import { tokenize } from "./tokenizer";

const errorOf = (source: string) => {
  const result = parseFormula(source);
  if (!("error" in result)) {
    throw new Error(`Expected an error for ${source}`);
  }
  return result.error;
};

describe("parseFormula", () => {
  it("should read literals", () => {
    expect(parseFormula("12")).toMatchObject({
      ast: { type: "number", value: 12 },
    });
    expect(parseFormula("3.5")).toMatchObject({ ast: { value: 3.5 } });
    expect(parseFormula("true")).toMatchObject({
      ast: { type: "boolean", value: true },
    });
    expect(parseFormula("FALSE")).toMatchObject({
      ast: { type: "boolean", value: false },
    });
    expect(parseFormula('"a"')).toMatchObject({
      ast: { type: "string", value: "a" },
    });
  });

  it("should unescape quotes and backslashes in strings", () => {
    expect(parseFormula('"a\\"b\\\\c"')).toMatchObject({
      ast: { type: "string", value: 'a"b\\c' },
    });
  });

  it("should reject other escapes and unterminated strings", () => {
    expect(errorOf('"a\\nb"').message).toContain("escape");
    expect(errorOf('"abc').message).toBe("Unterminated string");
    expect(errorOf('"abc').position).toBe(0);
  });

  it("should read a property reference", () => {
    expect(parseFormula('prop("Name")')).toMatchObject({
      ast: { type: "prop", key: "Name" },
    });
    expect(parseFormula('PROP("x")')).toMatchObject({
      ast: { type: "prop", key: "x" },
    });
    expect(errorOf("prop(1)").message).toContain("prop()");
    expect(errorOf('prop("a", "b")').message).toContain("prop()");
  });

  it("should give multiplication a higher precedence than addition", () => {
    expect(parseFormula("1 + 2 * 3")).toMatchObject({
      ast: {
        type: "binary",
        operator: "+",
        right: { type: "binary", operator: "*" },
      },
    });
  });

  it("should group left to right except for the power", () => {
    expect(parseFormula("1 - 2 - 3")).toMatchObject({
      ast: { operator: "-", left: { operator: "-" }, right: { value: 3 } },
    });
    expect(parseFormula("2 ^ 3 ^ 2")).toMatchObject({
      ast: { operator: "^", left: { value: 2 }, right: { operator: "^" } },
    });
  });

  it("should bind the unary minus tighter than the power", () => {
    expect(parseFormula("-2 ^ 2")).toMatchObject({
      ast: { operator: "^", left: { type: "unary", operator: "-" } },
    });
  });

  it("should order the logic operators", () => {
    expect(parseFormula("true or true and true")).toMatchObject({
      ast: { operator: "or", right: { operator: "and" } },
    });
    expect(parseFormula("1 < 2 == true")).toMatchObject({
      ast: { operator: "==", left: { operator: "<" } },
    });
    expect(parseFormula("true || false && true")).toMatchObject({
      ast: { operator: "or", right: { operator: "and" } },
    });
  });

  it("should read not, ! and calls named like operators", () => {
    expect(parseFormula("not true")).toMatchObject({
      ast: { type: "unary", operator: "not" },
    });
    expect(parseFormula("!true")).toMatchObject({
      ast: { type: "unary", operator: "not" },
    });
    expect(parseFormula("not(true)")).toMatchObject({
      ast: { type: "call", name: "not" },
    });
    expect(parseFormula("and(true, false)")).toMatchObject({
      ast: { type: "call", name: "and" },
    });
  });

  it("should read calls with any number of arguments", () => {
    expect(parseFormula("now()")).toMatchObject({
      ast: { type: "call", args: [] },
    });
    expect(parseFormula("max(1, 2 + 3, abs(-4))")).toMatchObject({
      ast: { type: "call", name: "max", args: [{}, {}, { type: "call" }] },
    });
  });

  it("should ignore whitespace and line breaks", () => {
    expect(parseFormula("  1\n+\n\t2 ")).toMatchObject({
      ast: { operator: "+" },
    });
  });

  it("should report errors with positions", () => {
    expect(errorOf("")).toEqual({
      message: "Unexpected end of formula",
      position: 0,
    });
    expect(errorOf("1 +").message).toBe("Unexpected end of formula");
    expect(errorOf("(1").message).toBe("Missing closing parenthesis");
    expect(errorOf("1)")).toEqual({
      message: "Unexpected closing parenthesis",
      position: 1,
    });
    expect(errorOf("1 2")).toEqual({
      message: "Unexpected token",
      position: 2,
    });
    expect(errorOf("1 = 1")).toEqual({
      message: 'Unexpected character "="',
      position: 2,
    });
    expect(errorOf("1 + @").position).toBe(4);
    expect(errorOf("abs(1 2)").message).toBe("Expected , or )");
    expect(errorOf("name").message).toContain("prop(");
    expect(errorOf("12abc").message).toBe("Invalid number");
  });

  it("should limit the length of a formula", () => {
    expect(
      "ast" in
        parseFormula("1" + " ".repeat(DatabaseValidation.maxFormulaLength - 1))
    ).toBe(true);
    expect(
      errorOf("1".repeat(DatabaseValidation.maxFormulaLength + 1)).message
    ).toContain("characters or less");
  });

  it("should limit the nesting of a formula", () => {
    const nested = (levels: number) =>
      "(".repeat(levels) + "1" + ")".repeat(levels);
    expect("ast" in parseFormula(nested(49))).toBe(true);
    expect(errorOf(nested(60)).message).toContain("nested");
    expect(errorOf("-".repeat(60) + "1").message).toContain("nested");
    expect(errorOf(Array(60).fill("1").join(" ^ ")).message).toContain(
      "nested"
    );
    expect(errorOf("abs(".repeat(60) + "1" + ")".repeat(60)).message).toContain(
      "nested"
    );
  });
});

describe("formulaReferences", () => {
  it("should list each property once in order", () => {
    const parsed = parseFormula(
      'prop("B") + if(prop("a"), prop("B"), prop("title"))'
    );
    expect("ast" in parsed && formulaReferences(parsed.ast)).toEqual([
      "B",
      "a",
      "title",
    ]);
  });
});

describe("tokenize", () => {
  it("should give the positions of the tokens", () => {
    const result = tokenize('prop("a") + 1');
    expect("tokens" in result && result.tokens.map((t) => t.start)).toEqual([
      0, 4, 5, 8, 10, 12, 13,
    ]);
  });
});
