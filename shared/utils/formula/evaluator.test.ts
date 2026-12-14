import { evaluateFormula } from "./evaluator";
import { parseFormula } from "./parser";
import type { FormulaInput } from "./types";

const now = new Date("2026-03-15T10:30:00.000Z");

const run = (
  source: string,
  values: Record<string, FormulaInput> = {},
  options: { now?: Date; timeZone?: string } = {}
) => {
  const parsed = parseFormula(source);
  if ("error" in parsed) {
    throw new Error(`${source}: ${parsed.error.message}`);
  }
  return evaluateFormula(parsed.ast, {
    getValue: (key) => values[key] ?? { kind: "empty" },
    now: options.now ?? now,
    timeZone: options.timeZone,
  });
};

const num = (value: number): FormulaInput => ({ kind: "number", value });
const text = (value: string): FormulaInput => ({ kind: "text", value });
const bool = (value: boolean): FormulaInput => ({ kind: "boolean", value });
const day = (start: string, end?: string): FormulaInput => ({
  kind: "date",
  value: { start, ...(end ? { end } : {}), time: false },
});
const moment = (start: string): FormulaInput => ({
  kind: "date",
  value: { start, time: true },
});
const failed = (source: string, message?: string) => {
  const result = run(source);
  expect(result?.kind).toBe("error");
  if (message) {
    expect((result as { message: string }).message).toContain(message);
  }
};

describe("evaluateFormula operators", () => {
  it("should follow the precedence of the operators", () => {
    expect(run("1 + 2 * 3")).toEqual(num(7));
    expect(run("(1 + 2) * 3")).toEqual(num(9));
    expect(run("10 - 4 - 3")).toEqual(num(3));
    expect(run("100 / 10 / 5")).toEqual(num(2));
    expect(run("10 / 4")).toEqual(num(2.5));
    expect(run("7 % 4")).toEqual(num(3));
    expect(run("1 + 2 == 3")).toEqual(bool(true));
    expect(run("1 < 2 == true")).toEqual(bool(true));
  });

  it("should group the power from the right", () => {
    expect(run("2 ^ 3 ^ 2")).toEqual(num(512));
    expect(run("-2 ^ 2")).toEqual(num(4));
    expect(run("2 * 3 ^ 2")).toEqual(num(18));
  });

  it("should combine logic with and above or", () => {
    expect(run("true or false and false")).toEqual(bool(true));
    expect(run("(true or false) and false")).toEqual(bool(false));
    expect(run("1 < 2 and 2 < 3")).toEqual(bool(true));
    expect(run("false || true && true")).toEqual(bool(true));
    expect(run("not true")).toEqual(bool(false));
    expect(run("!false")).toEqual(bool(true));
  });

  it("should not calculate the right side when the left decides", () => {
    expect(run("false and 1 / 0 > 1")).toEqual(bool(false));
    expect(run("true or 1 / 0 > 1")).toEqual(bool(true));
  });

  it("should add numbers and join text with +", () => {
    expect(run('"a" + "b"')).toEqual(text("ab"));
    expect(run('"a" + 1')).toEqual(text("a1"));
    expect(run('1 + "a"')).toEqual(text("1a"));
    expect(run('"x" + true')).toEqual(text("xtrue"));
    expect(run('0.1 + 0.2 + ""')).toEqual(text("0.3"));
    failed("1 + true", "expects numbers");
  });

  it("should compare numbers, text and dates", () => {
    expect(run('"a" < "b"')).toEqual(bool(true));
    expect(run('"b" >= "b"')).toEqual(bool(true));
    expect(run("2 > 3")).toEqual(bool(false));
    expect(run('parseDate("2026-01-01") < parseDate("2026-02-01")')).toEqual(
      bool(true)
    );
    expect(run('parseDate("2026-01-01") == parseDate("2026-01-01")')).toEqual(
      bool(true)
    );
    expect(run('"a" != "b"')).toEqual(bool(true));
    failed('1 == "1"', "Cannot compare");
    failed("true < false", "cannot compare");
  });

  it("should fail on type mismatches in arithmetic", () => {
    failed('"a" - 1', "expects numbers");
    failed("true * 2", "expects numbers");
    failed('-"a"', "expects a number");
    failed("1 and true", "expects true or false");
  });

  it("should fail on division by zero and non finite results", () => {
    failed("1 / 0", "Division by zero");
    failed("1 % 0", "Division by zero");
    failed("10 ^ 1000", "not a finite number");
    failed("0 ^ -1", "not a finite number");
  });

  it("should handle a long chain of operators", () => {
    expect(run("1" + "+1".repeat(900))).toEqual(num(901));
  });
});

describe("evaluateFormula properties", () => {
  it("should read values of properties", () => {
    expect(run('prop("a") * 2 + prop("b")', { a: num(4), b: num(1) })).toEqual(
      num(9)
    );
    expect(run('prop("t") + "!"', { t: text("hi") })).toEqual(text("hi!"));
    expect(run('prop("d")', { d: day("2026-03-15") })).toEqual(
      day("2026-03-15")
    );
  });

  it("should give null for an empty result", () => {
    expect(run('prop("missing")')).toBeNull();
    expect(run('prop("t")', { t: text("") })).toBeNull();
  });

  it("should fail when another formula failed", () => {
    expect(
      run('prop("f") + 1', { f: { kind: "error", message: "boom" } })
    ).toEqual({ kind: "error", message: "boom" });
  });

  it("should not throw when reading a value throws", () => {
    const parsed = parseFormula('prop("a")');
    if ("error" in parsed) {
      throw new Error("unexpected");
    }
    expect(
      evaluateFormula(parsed.ast, {
        getValue: () => {
          throw new Error("secret");
        },
        now,
      })
    ).toEqual({ kind: "error", message: "Formula could not be calculated" });
  });
});

describe("evaluateFormula empty values", () => {
  it("should make arithmetic empty", () => {
    expect(run('prop("x") + 1')).toBeNull();
    expect(run('1 - prop("x")')).toBeNull();
    expect(run('-prop("x")')).toBeNull();
    expect(run('abs(prop("x"))')).toBeNull();
    expect(run('sum(1, prop("x"))')).toBeNull();
    expect(run('round(prop("x"), 2)')).toBeNull();
  });

  it("should read empty as an empty text", () => {
    expect(run('prop("x") + "a"')).toEqual(text("a"));
    expect(run('upper(prop("x"))')).toEqual(text(""));
    expect(run('length(prop("x"))')).toEqual(num(0));
    expect(run('concat("a", prop("x"), "b")')).toEqual(text("ab"));
  });

  it("should only make empty equal to empty", () => {
    expect(run('prop("x") == prop("y")')).toEqual(bool(true));
    expect(run('prop("x") != prop("y")')).toEqual(bool(false));
    expect(run('prop("x") == 1')).toEqual(bool(false));
    expect(run('prop("x") != 1')).toEqual(bool(true));
    expect(run('prop("x") < 1')).toEqual(bool(false));
    expect(run('prop("x") >= 1')).toEqual(bool(false));
  });

  it("should read empty as false in conditions", () => {
    expect(run('if(prop("x"), 1, 2)')).toEqual(num(2));
    expect(run('not(prop("x"))')).toEqual(bool(true));
    expect(run('empty(prop("x"))')).toEqual(bool(true));
  });
});

describe("evaluateFormula safety", () => {
  it("should not find functions on the prototype", () => {
    for (const name of [
      "constructor",
      "__proto__",
      "toString",
      "hasOwnProperty",
      "valueOf",
      "prototype",
    ]) {
      failed(`${name}("x")`, "Unknown function");
    }
  });

  it("should fail on unknown functions and wrong argument counts", () => {
    failed("nope(1)", "Unknown function");
    failed("abs()", "wrong number");
    failed("abs(1, 2)", "wrong number");
    failed("if(true, 1)", "wrong number");
    failed("ifs(true, 1)", "wrong number");
    failed("now(1)", "wrong number");
    failed('substring("a")', "wrong number");
  });
});

describe("evaluateFormula dates", () => {
  it("should tell the time", () => {
    expect(run("now()")).toEqual(moment("2026-03-15T10:30:00.000Z"));
    expect(run("today()")).toEqual(day("2026-03-15"));
  });

  it("should read the time zone", () => {
    const late = new Date("2026-03-15T20:30:00.000Z");
    const options = { now: late, timeZone: "Asia/Seoul" };
    expect(run("today()", {}, options)).toEqual(day("2026-03-16"));
    expect(run("hour(now())", {}, options)).toEqual(num(5));
    expect(run("day(now())", {}, options)).toEqual(num(16));
    expect(run("hour(now())", {}, { now: late })).toEqual(num(20));
    expect(
      run("hour(now())", {}, { now: late, timeZone: "Not/AZone" })
    ).toEqual(num(20));
    expect(run('formatDate(now(), "yyyy-MM-dd HH:mm")', {}, options)).toEqual(
      text("2026-03-16 05:30")
    );
  });

  it("should add and subtract units", () => {
    expect(run('dateAdd(today(), 1, "months")')).toEqual(day("2026-04-15"));
    expect(run('dateAdd(parseDate("2026-01-31"), 1, "months")')).toEqual(
      day("2026-02-28")
    );
    expect(run('dateAdd(parseDate("2026-03-15"), 1, "years")')).toEqual(
      day("2027-03-15")
    );
    expect(run('dateAdd(parseDate("2026-03-15"), 1, "quarters")')).toEqual(
      day("2026-06-15")
    );
    expect(run('dateAdd(parseDate("2026-03-15"), 2, "weeks")')).toEqual(
      day("2026-03-29")
    );
    expect(run('dateSubtract(parseDate("2026-03-01"), 1, "days")')).toEqual(
      day("2026-02-28")
    );
    expect(run('dateAdd(parseDate("2026-03-15"), 36, "hours")')).toEqual(
      moment("2026-03-16T12:00:00.000Z")
    );
    expect(run('dateAdd(now(), 30, "minutes")')).toEqual(
      moment("2026-03-15T11:00:00.000Z")
    );
    expect(run('dateAdd(prop("x"), 1, "days")')).toBeNull();
    failed('dateAdd(today(), 1, "fortnights")', "unit");
    failed('dateAdd(1, 1, "days")', "expects a date");
  });

  it("should count whole units between dates", () => {
    const between = (a: string, b: string, unit: string) =>
      run(`dateBetween(parseDate("${a}"), parseDate("${b}"), "${unit}")`);
    expect(between("2026-03-15", "2025-03-15", "years")).toEqual(num(1));
    expect(between("2026-03-15", "2025-03-16", "years")).toEqual(num(0));
    expect(between("2026-03-14", "2026-01-15", "months")).toEqual(num(1));
    expect(between("2026-01-15", "2026-03-14", "months")).toEqual(num(-1));
    expect(between("2026-07-01", "2026-01-01", "quarters")).toEqual(num(2));
    expect(between("2026-03-15", "2026-03-01", "days")).toEqual(num(14));
    expect(between("2026-03-01", "2026-03-15", "days")).toEqual(num(-14));
    expect(between("2026-03-15", "2026-03-01", "weeks")).toEqual(num(2));
    expect(
      between("2026-03-15T10:00:00Z", "2026-03-15T08:30:00Z", "minutes")
    ).toEqual(num(90));
    expect(
      between("2026-03-15T10:00:00Z", "2026-03-15T08:30:00Z", "hours")
    ).toEqual(num(1));
  });

  it("should read the parts of a date", () => {
    const values = { d: day("2026-03-15"), m: day("2026-03-16") };
    expect(run('year(prop("d"))', values)).toEqual(num(2026));
    expect(run('month(prop("d"))', values)).toEqual(num(3));
    expect(run('day(prop("d"))', values)).toEqual(num(15));
    expect(run('weekday(prop("d"))', values)).toEqual(num(7));
    expect(run('weekday(prop("m"))', values)).toEqual(num(1));
    expect(run("hour(now())")).toEqual(num(10));
    expect(run("minute(now())")).toEqual(num(30));
    expect(run('hour(prop("d"))', values)).toEqual(num(0));
    expect(run('year(prop("x"))')).toBeNull();
  });

  it("should give the start and end of a range", () => {
    const values = { r: day("2026-03-01", "2026-03-10") };
    expect(run('dateStart(prop("r"))', values)).toEqual(day("2026-03-01"));
    expect(run('dateEnd(prop("r"))', values)).toEqual(day("2026-03-10"));
    expect(run('dateEnd(prop("x"))')).toBeNull();
    expect(run('prop("r")', values)).toEqual(day("2026-03-01", "2026-03-10"));
  });

  it("should format dates with date-fns patterns", () => {
    const values = { d: day("2026-03-15") };
    expect(run('formatDate(prop("d"), "yyyy/MM/dd")', values)).toEqual(
      text("2026/03/15")
    );
    expect(run('formatDate(prop("d"), "EEEE")', values)).toEqual(
      text("Sunday")
    );
    expect(run('formatDate(prop("x"), "yyyy")')).toEqual(text(""));
    failed('formatDate(today(), "YYYY")', "pattern");
    failed('formatDate(today(), "")', "pattern");
  });

  it("should parse ISO dates", () => {
    expect(run('parseDate("2026-03-15")')).toEqual(day("2026-03-15"));
    expect(run('parseDate("2026-03-15T10:30:00Z")')).toEqual(
      moment("2026-03-15T10:30:00.000Z")
    );
    expect(run('parseDate("")')).toBeNull();
    failed('parseDate("March 5")', "ISO 8601");
    failed('parseDate("2026-02-30")', "ISO 8601");
  });

  it("should read dates from text with toNumber and format", () => {
    expect(run('format(parseDate("2026-03-15"))')).toEqual(text("2026-03-15"));
    expect(
      run('format(prop("r"))', { r: day("2026-03-01", "2026-03-10") })
    ).toEqual(text("2026-03-01 → 2026-03-10"));
  });
});
