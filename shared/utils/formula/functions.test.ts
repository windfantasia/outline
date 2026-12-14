import { evaluateFormula } from "./evaluator";
import { parseFormula } from "./parser";
import type { FormulaInput } from "./types";

const run = (source: string, values: Record<string, FormulaInput> = {}) => {
  const parsed = parseFormula(source);
  if ("error" in parsed) {
    throw new Error(`${source}: ${parsed.error.message}`);
  }
  return evaluateFormula(parsed.ast, {
    getValue: (key) => values[key] ?? { kind: "empty" },
    now: new Date("2026-03-15T10:30:00.000Z"),
  });
};

const num = (value: number) => ({ kind: "number", value });
const text = (value: string) => ({ kind: "text", value });
const bool = (value: boolean) => ({ kind: "boolean", value });
const failed = (source: string, message?: string) => {
  const result = run(source);
  expect(result?.kind).toBe("error");
  if (message) {
    expect((result as { message: string }).message).toContain(message);
  }
};

describe("logic functions", () => {
  it("should choose with if", () => {
    expect(run("if(true, 1, 2)")).toEqual(num(1));
    expect(run("if(false, 1, 2)")).toEqual(num(2));
    expect(run('if(1 > 2, "a", "b")')).toEqual(text("b"));
    expect(run("if(true, 1, 1 / 0)")).toEqual(num(1));
    failed("if(1, 2, 3)", "expects true or false");
  });

  it("should choose with ifs and a final else", () => {
    expect(run("ifs(false, 1, true, 2, 3)")).toEqual(num(2));
    expect(run("ifs(false, 1, false, 2, 3)")).toEqual(num(3));
    expect(run("ifs(true, 1, 1 / 0)")).toEqual(num(1));
    failed("ifs(true, 1, false, 2)", "wrong number");
  });

  it("should combine with and, or, not and empty", () => {
    expect(run("and(true, true, false)")).toEqual(bool(false));
    expect(run("and(true, true)")).toEqual(bool(true));
    expect(run("or(false, false, true)")).toEqual(bool(true));
    expect(run("or(false, false)")).toEqual(bool(false));
    expect(run("not(false)")).toEqual(bool(true));
    expect(run('empty("")')).toEqual(bool(true));
    expect(run('empty("a")')).toEqual(bool(false));
    expect(run("empty(0)")).toEqual(bool(false));
    expect(run("AND(true, true)")).toEqual(bool(true));
    failed("and(true)", "wrong number");
  });
});

describe("number functions", () => {
  it("should calculate", () => {
    expect(run("abs(-5)")).toEqual(num(5));
    expect(run("ceil(1.2)")).toEqual(num(2));
    expect(run("floor(-1.2)")).toEqual(num(-2));
    expect(run("round(2.5)")).toEqual(num(3));
    expect(run("round(-2.5)")).toEqual(num(-3));
    expect(run("round(1.005, 2)")).toEqual(num(1.01));
    expect(run("round(1234.567, -2)")).toEqual(num(1200));
    expect(run("round(3.14159, 3)")).toEqual(num(3.142));
    expect(run("sqrt(9)")).toEqual(num(3));
    expect(run("pow(2, 10)")).toEqual(num(1024));
    expect(run("min(3, 1, 2)")).toEqual(num(1));
    expect(run("max(3, 1, 2)")).toEqual(num(3));
    expect(run("sum(1, 2, 3)")).toEqual(num(6));
    expect(run("mod(7, 3)")).toEqual(num(1));
    expect(run("mod(-7, 3)")).toEqual(num(-1));
    expect(run("sign(-4)")).toEqual(num(-1));
    expect(run("sign(0)")).toEqual(num(0));
    expect(run("ABS(-1)")).toEqual(num(1));
    expect(run("min(5)")).toEqual(num(5));
  });

  it("should convert with toNumber", () => {
    expect(run('toNumber("12.5")')).toEqual(num(12.5));
    expect(run('toNumber(" 7 ")')).toEqual(num(7));
    expect(run("toNumber(true)")).toEqual(num(1));
    expect(run("toNumber(3)")).toEqual(num(3));
    expect(run('toNumber(prop("x"))')).toBeNull();
    failed('toNumber("abc")', "cannot read");
    failed('toNumber("")', "cannot read");
  });

  it("should fail on wrong types and values", () => {
    failed('abs("a")', "expects numbers");
    failed("sqrt(-1)", "negative");
    failed("pow(0, -1)", "not a finite number");
    failed("mod(1, 0)", "Division by zero");
    failed("round(1, 20)", "digits");
    failed("max()", "wrong number");
    failed('sum(1, "a")', "expects numbers");
  });
});

describe("text functions", () => {
  it("should join and measure", () => {
    expect(run('concat("a", 1, true)')).toEqual(text("a1true"));
    expect(run('length("héllo")')).toEqual(num(5));
    expect(run('length("😀a")')).toEqual(num(2));
    expect(run('lower("AbC")')).toEqual(text("abc"));
    expect(run('upper("AbC")')).toEqual(text("ABC"));
    expect(run('trim("  a b ")')).toEqual(text("a b"));
    expect(run('join(", ", "a", prop("x"), "b")')).toEqual(text("a, b"));
    expect(run('join("-", 1, 2)')).toEqual(text("1-2"));
    expect(run("format(1.5)")).toEqual(text("1.5"));
    expect(run("format(true)")).toEqual(text("true"));
    expect(run('format(prop("x"))')).toEqual(text(""));
  });

  it("should search", () => {
    expect(run('contains("hello", "ell")')).toEqual(bool(true));
    expect(run('contains("hello", "z")')).toEqual(bool(false));
    expect(run('startsWith("hello", "he")')).toEqual(bool(true));
    expect(run('endsWith("hello", "lo")')).toEqual(bool(true));
    expect(run('endsWith("hello", "he")')).toEqual(bool(false));
  });

  it("should replace text as it is", () => {
    expect(run('replace("a.b.c", ".", "-")')).toEqual(text("a-b.c"));
    expect(run('replaceAll("a.b.c", ".", "-")')).toEqual(text("a-b-c"));
    expect(run('replace("a+b", "+", "-")')).toEqual(text("a-b"));
    expect(run('replaceAll("a$b", "$", "$&")')).toEqual(text("a$&b"));
    expect(run('replaceAll("abc", "", "-")')).toEqual(text("abc"));
    expect(run('replace("abc", "x", "y")')).toEqual(text("abc"));
  });

  it("should cut and repeat", () => {
    expect(run('substring("hello", 1, 3)')).toEqual(text("el"));
    expect(run('substring("hello", 2)')).toEqual(text("llo"));
    expect(run('substring("hello", -5, 10)')).toEqual(text("hello"));
    expect(run('substring("hello", 3, 1)')).toEqual(text(""));
    expect(run('repeat("ab", 3)')).toEqual(text("ababab"));
    expect(run('repeat("ab", 0)')).toEqual(text(""));
    expect(run('length(repeat("ab", 5000))')).toEqual(num(10000));
  });

  it("should limit the length of the result", () => {
    failed('repeat("a", 10001)', "longer than");
    failed('replaceAll(repeat("a", 6000), "a", "bb")', "longer than");
    failed('repeat(repeat("a", 5000), 3)', "longer than");
    failed('repeat("a", -1)', "negative");
    failed('concat(repeat("a", 6000), repeat("a", 6000))', "longer than");
  });

  it("should fail on wrong types", () => {
    failed("length(1)", "expects text");
    failed("upper(true)", "expects text");
    failed('contains("a", 1)', "expects text");
    failed('substring("a", "b")', "expects a number");
  });
});
