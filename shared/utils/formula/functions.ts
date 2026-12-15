import { format as formatWithPattern } from "date-fns";
import {
  addMonths,
  dayStartOf,
  localDateOf,
  monthsBetween,
  zoneParts,
} from "./dates";
import type { FormulaResultType } from "./types";
import {
  dateValue,
  emptyValue,
  fail,
  listSeparator,
  listValue,
  maxFormulaTextLength,
  numberValue,
  parseIsoMoment,
  textValue,
  toScalar,
  valueToText,
  type FormulaValue,
} from "./values";

/** The item a list function calculates an expression for. */
export type FormulaScope = {
  /** The item, read as current. */
  current: FormulaValue;
  /** The zero based position of the item, read as index. */
  index: number;
};

/** What a function can read besides its arguments. */
export type FormulaEnvironment = {
  now: Date;
  timeZone?: string;
};

/** A function a formula can call. */
export type FormulaFunction = {
  /** The least number of arguments. */
  min: number;
  /** The most number of arguments, unset when there is no limit. */
  max?: number;
  /** The type of the result, "same" when it is that of an argument. */
  returns: FormulaResultType | "same";
  /** Whether the arguments are calculated by the function itself, on use. */
  lazy?: boolean;
  /**
   * Whether the number of arguments must be odd, as for ifs().
   */
  odd?: boolean;
  /**
   * Whether the function takes lists and related rows as they are. The
   * arguments of other functions are read as single values, a list as its
   * text and a related row as its title.
   */
  lists?: boolean;
  run: (args: FormulaValue[], env: FormulaEnvironment) => FormulaValue;
  /**
   * Calculates a function that decides which arguments to calculate. An
   * argument calculated with a scope reads the item of the scope as current
   * and its position as index.
   */
  runLazy?: (
    args: Array<(scope?: FormulaScope) => FormulaValue>,
    env: FormulaEnvironment
  ) => FormulaValue;
};

type DateValue = Extract<FormulaValue, { kind: "date" }>;

const msPerMinute = 60_000;
const msPerHour = 3_600_000;
const msPerDay = 86_400_000;
const msPerWeek = 7 * msPerDay;

const units = [
  "years",
  "quarters",
  "months",
  "weeks",
  "days",
  "hours",
  "minutes",
];

/**
 * Reads a value as a condition. A missing value counts as false.
 *
 * @param value the value.
 * @param name the name of the function or operator, for the error.
 * @returns the condition.
 */
export function toCondition(value: FormulaValue, name: string): boolean {
  // A list reads as its text, so an empty list counts as false.
  const scalar = toScalar(value);
  if (scalar.kind === "boolean") {
    return scalar.value;
  }
  if (scalar.kind === "empty") {
    return false;
  }
  return fail(`${name} expects true or false`);
}

/**
 * Reads all values as numbers.
 *
 * @param name the name of the function, for the error.
 * @param values the values.
 * @returns the numbers, or null when any value is empty.
 */
function toNumbers(name: string, values: FormulaValue[]): number[] | null {
  let missing = false;
  const numbers: number[] = [];
  for (const value of values) {
    if (value.kind === "empty") {
      missing = true;
    } else if (value.kind === "number") {
      numbers.push(value.value);
    } else {
      fail(`${name}() expects numbers`);
    }
  }
  return missing ? null : numbers;
}

function toText(name: string, value: FormulaValue): string {
  if (value.kind === "text") {
    return value.value;
  }
  if (value.kind === "empty") {
    return "";
  }
  return fail(`${name}() expects text`);
}

function toInteger(name: string, value: FormulaValue | undefined): number {
  if (value?.kind !== "number") {
    return fail(`${name}() expects a number`);
  }
  return Math.trunc(value.value);
}

function toDate(name: string, value: FormulaValue): DateValue | null {
  if (value.kind === "date") {
    return value;
  }
  if (value.kind === "empty") {
    return null;
  }
  return fail(`${name}() expects a date`);
}

function toUnit(name: string, value: FormulaValue | undefined): string {
  const unit =
    value?.kind === "text" ? value.value.trim().toLowerCase() : undefined;
  if (!unit || !units.includes(unit)) {
    return fail(`${name}() expects a unit of ${units.join(", ")}`);
  }
  return unit;
}

function roundTo(value: number, digits: number): number {
  const abs = Math.abs(value);
  const text = String(abs);
  const rounded = text.includes("e")
    ? Math.round(abs * 10 ** digits) / 10 ** digits
    : Number(`${Math.round(Number(`${text}e${digits}`))}e${-digits}`);
  return value < 0 ? -rounded : rounded;
}

function shiftDate(
  name: string,
  value: DateValue,
  amount: number,
  unit: string
): FormulaValue {
  const shift = (ms: number): number => {
    switch (unit) {
      case "years":
        return addMonths(ms, amount * 12);
      case "quarters":
        return addMonths(ms, amount * 3);
      case "months":
        return addMonths(ms, amount);
      case "weeks":
        return ms + amount * msPerWeek;
      case "days":
        return ms + amount * msPerDay;
      case "hours":
        return ms + amount * msPerHour;
      default:
        return ms + amount * msPerMinute;
    }
  };
  const time = value.time || unit === "hours" || unit === "minutes";
  const start = shift(value.ms);
  const end = value.endMs === value.ms ? start : shift(value.endMs);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return fail(`${name}() result is not a valid date`);
  }
  return dateValue(start, end, time);
}

const registry = new Map<string, FormulaFunction>();

function define(name: string, definition: FormulaFunction) {
  registry.set(name.toLowerCase(), definition);
}

function defineNumber(
  name: string,
  calculate: (x: number) => number,
  checkInput?: (x: number) => void
) {
  define(name, {
    min: 1,
    max: 1,
    returns: "number",
    run: (args) => {
      const numbers = toNumbers(name, args);
      if (!numbers) {
        return emptyValue;
      }
      checkInput?.(numbers[0]);
      return numberValue(calculate(numbers[0]));
    },
  });
}

/**
 * Lists the items of a list and of the lists in it, without empty items.
 *
 * @param value the list.
 * @returns the items, each a single value.
 */
function flatItems(value: Extract<FormulaValue, { kind: "list" }>) {
  const items: FormulaValue[] = [];
  for (const item of value.items) {
    if (item.kind === "list") {
      items.push(...flatItems(item));
    } else if (item.kind !== "empty") {
      items.push(toScalar(item));
    }
  }
  return items;
}

/**
 * Tells whether a value is a list made by a formula, as opposed to a list read
 * from a property, which reads as its text for the functions that took it as
 * text before lists existed.
 *
 * @param value the value.
 * @returns true for a list made by a formula.
 */
function isMadeList(
  value: FormulaValue
): value is Extract<FormulaValue, { kind: "list" }> {
  return value.kind === "list" && value.text === undefined;
}

function defineAggregate(
  name: string,
  calculate: (numbers: number[]) => number
) {
  define(name, {
    min: 1,
    returns: "number",
    lists: true,
    run: (args) => {
      // The numbers of a list made by a formula are read as arguments, and
      // empty items skipped. A list read from a property reads as its text,
      // as it always has.
      const values = args.flatMap((arg) =>
        isMadeList(arg) ? flatItems(arg) : [toScalar(arg)]
      );
      const numbers = toNumbers(name, values);
      return numbers?.length ? numberValue(calculate(numbers)) : emptyValue;
    },
  });
}

function defineText(
  name: string,
  min: number,
  max: number | undefined,
  returns: FormulaResultType,
  run: (args: FormulaValue[]) => FormulaValue
) {
  define(name, { min, max, returns, run });
}

function defineDatePart(
  name: string,
  read: (parts: ReturnType<typeof zoneParts>) => number
) {
  define(name, {
    min: 1,
    max: 1,
    returns: "number",
    run: (args, env) => {
      const date = toDate(name, args[0]);
      return date
        ? numberValue(read(zoneParts(date.ms, date.time, env.timeZone)))
        : emptyValue;
    },
  });
}

// Logic. The lazy functions only calculate the arguments they use.
define("if", {
  min: 3,
  max: 3,
  returns: "same",
  lazy: true,
  run: () => emptyValue,
  runLazy: (args) => (toCondition(args[0](), "if()") ? args[1]() : args[2]()),
});
define("ifs", {
  min: 3,
  returns: "same",
  lazy: true,
  odd: true,
  run: () => emptyValue,
  runLazy: (args) => {
    let i = 0;
    for (; i + 1 < args.length; i += 2) {
      if (toCondition(args[i](), "ifs()")) {
        return args[i + 1]();
      }
    }
    return args[i]();
  },
});
define("and", {
  min: 2,
  returns: "boolean",
  lazy: true,
  run: () => emptyValue,
  runLazy: (args) => {
    for (const arg of args) {
      if (!toCondition(arg(), "and()")) {
        return { kind: "boolean", value: false };
      }
    }
    return { kind: "boolean", value: true };
  },
});
define("or", {
  min: 2,
  returns: "boolean",
  lazy: true,
  run: () => emptyValue,
  runLazy: (args) => {
    for (const arg of args) {
      if (toCondition(arg(), "or()")) {
        return { kind: "boolean", value: true };
      }
    }
    return { kind: "boolean", value: false };
  },
});
define("not", {
  min: 1,
  max: 1,
  returns: "boolean",
  run: (args) => ({ kind: "boolean", value: !toCondition(args[0], "not()") }),
});
define("empty", {
  min: 1,
  max: 1,
  returns: "boolean",
  run: ([value]) => ({
    kind: "boolean",
    value:
      value.kind === "empty" || (value.kind === "text" && value.value === ""),
  }),
});

// Numbers.
defineNumber("abs", Math.abs);
defineNumber("ceil", Math.ceil);
defineNumber("floor", Math.floor);
defineNumber("sqrt", Math.sqrt, (x) => {
  if (x < 0) {
    fail("sqrt() cannot take a negative number");
  }
});
defineNumber("sign", Math.sign);
define("round", {
  min: 1,
  max: 2,
  returns: "number",
  run: (args) => {
    const numbers = toNumbers("round", args);
    if (!numbers) {
      return emptyValue;
    }
    const digits = Math.trunc(numbers[1] ?? 0);
    if (digits < -15 || digits > 15) {
      return fail("round() digits must be between -15 and 15");
    }
    return numberValue(roundTo(numbers[0], digits));
  },
});
define("pow", {
  min: 2,
  max: 2,
  returns: "number",
  run: (args) => {
    const numbers = toNumbers("pow", args);
    return numbers ? numberValue(Math.pow(numbers[0], numbers[1])) : emptyValue;
  },
});
define("mod", {
  min: 2,
  max: 2,
  returns: "number",
  run: (args) => {
    const numbers = toNumbers("mod", args);
    if (!numbers) {
      return emptyValue;
    }
    if (numbers[1] === 0) {
      return fail("Division by zero");
    }
    return numberValue(numbers[0] % numbers[1]);
  },
});
defineAggregate("min", (numbers) => Math.min(...numbers));
defineAggregate("max", (numbers) => Math.max(...numbers));
defineAggregate("sum", (numbers) => numbers.reduce((a, b) => a + b, 0));
define("tonumber", {
  min: 1,
  max: 1,
  returns: "number",
  run: ([value]) => {
    switch (value.kind) {
      case "number":
        return value;
      case "boolean":
        return numberValue(value.value ? 1 : 0);
      case "date":
        return numberValue(value.ms);
      case "text": {
        const trimmed = value.value.trim();
        const number = trimmed === "" ? NaN : Number(trimmed);
        if (!Number.isFinite(number)) {
          return fail("toNumber() cannot read the text as a number");
        }
        return numberValue(number);
      }
      default:
        return emptyValue;
    }
  },
});

// Text.
define("concat", {
  min: 1,
  returns: "text",
  run: (args) => textValue(args.map(valueToText).join("")),
});
define("length", {
  min: 1,
  max: 1,
  returns: "number",
  lists: true,
  run: ([value]) =>
    value.kind === "list"
      ? numberValue(value.items.length)
      : numberValue(Array.from(toText("length", toScalar(value))).length),
});
defineText("lower", 1, 1, "text", ([s]) =>
  textValue(toText("lower", s).toLowerCase())
);
defineText("upper", 1, 1, "text", ([s]) =>
  textValue(toText("upper", s).toUpperCase())
);
defineText("trim", 1, 1, "text", ([s]) => textValue(toText("trim", s).trim()));
defineText("contains", 2, 2, "boolean", ([s, part]) => ({
  kind: "boolean",
  value: toText("contains", s).includes(toText("contains", part)),
}));
defineText("startsWith", 2, 2, "boolean", ([s, part]) => ({
  kind: "boolean",
  value: toText("startsWith", s).startsWith(toText("startsWith", part)),
}));
defineText("endsWith", 2, 2, "boolean", ([s, part]) => ({
  kind: "boolean",
  value: toText("endsWith", s).endsWith(toText("endsWith", part)),
}));
defineText("replace", 3, 3, "text", ([s, from, to]) => {
  const text = toText("replace", s);
  const search = toText("replace", from);
  const replacement = toText("replace", to);
  const at = search === "" ? -1 : text.indexOf(search);
  return textValue(
    at < 0
      ? text
      : text.slice(0, at) + replacement + text.slice(at + search.length)
  );
});
defineText("replaceAll", 3, 3, "text", ([s, from, to]) => {
  const text = toText("replaceAll", s);
  const search = toText("replaceAll", from);
  const replacement = toText("replaceAll", to);
  return textValue(search === "" ? text : text.split(search).join(replacement));
});
defineText("substring", 2, 3, "text", ([s, start, end]) => {
  const chars = Array.from(toText("substring", s));
  const from = Math.min(
    Math.max(toInteger("substring", start), 0),
    chars.length
  );
  const to =
    end === undefined
      ? chars.length
      : Math.min(Math.max(toInteger("substring", end), 0), chars.length);
  return textValue(to > from ? chars.slice(from, to).join("") : "");
});
defineText("repeat", 2, 2, "text", ([s, n]) => {
  const text = toText("repeat", s);
  const count = toInteger("repeat", n);
  if (count < 0) {
    return fail("repeat() count cannot be negative");
  }
  if (text.length * count > maxFormulaTextLength) {
    return fail(`Result is longer than ${maxFormulaTextLength} characters`);
  }
  return textValue(text.repeat(count));
});
defineText("format", 1, 1, "text", ([value]) => textValue(valueToText(value)));
define("join", {
  min: 1,
  returns: "text",
  lists: true,
  run: (args) => {
    // join(list, separator) joins the items of a list made by a formula, and
    // join(separator, a, b, ...) the values given. A property read as a list,
    // such as prop("Tags").join("-"), keeps the meaning it had as text, and
    // its items are joined with prop("Tags").map(current).join("-").
    const [first] = args;
    if (isMadeList(first) && args.length <= 2) {
      const separator =
        args.length === 2 ? toText("join", toScalar(args[1])) : listSeparator;
      return textValue(
        first.items
          .filter((item) => item.kind !== "empty")
          .map(valueToText)
          .join(separator)
      );
    }
    const [separator, ...items] = args.map(toScalar);
    return textValue(
      items
        .filter((item) => item.kind !== "empty")
        .map(valueToText)
        .join(toText("join", separator))
    );
  },
});

// Dates.
define("now", {
  min: 0,
  max: 0,
  returns: "date",
  run: (_args, env) => dateValue(env.now.getTime(), env.now.getTime(), true),
});
define("today", {
  min: 0,
  max: 0,
  returns: "date",
  run: (_args, env) => {
    const day = dayStartOf(env.now.getTime(), env.timeZone);
    return dateValue(day, day, false);
  },
});
define("dateAdd", {
  min: 3,
  max: 3,
  returns: "date",
  run: ([d, n, unit]) => {
    const date = toDate("dateAdd", d);
    const amount = toInteger("dateAdd", n);
    const name = toUnit("dateAdd", unit);
    return date ? shiftDate("dateAdd", date, amount, name) : emptyValue;
  },
});
define("dateSubtract", {
  min: 3,
  max: 3,
  returns: "date",
  run: ([d, n, unit]) => {
    const date = toDate("dateSubtract", d);
    const amount = toInteger("dateSubtract", n);
    const name = toUnit("dateSubtract", unit);
    return date ? shiftDate("dateSubtract", date, -amount, name) : emptyValue;
  },
});
define("dateBetween", {
  min: 3,
  max: 3,
  returns: "number",
  run: ([a, b, unit]) => {
    const first = toDate("dateBetween", a);
    const second = toDate("dateBetween", b);
    const name = toUnit("dateBetween", unit);
    if (!first || !second) {
      return emptyValue;
    }
    const months = monthsBetween(first.ms, second.ms);
    const diff = first.ms - second.ms;
    switch (name) {
      case "years":
        return numberValue(Math.trunc(months / 12));
      case "quarters":
        return numberValue(Math.trunc(months / 3));
      case "months":
        return numberValue(months);
      case "weeks":
        return numberValue(Math.trunc(diff / msPerWeek));
      case "days":
        return numberValue(Math.trunc(diff / msPerDay));
      case "hours":
        return numberValue(Math.trunc(diff / msPerHour));
      default:
        return numberValue(Math.trunc(diff / msPerMinute));
    }
  },
});
define("formatDate", {
  min: 2,
  max: 2,
  returns: "text",
  run: ([d, pattern], env) => {
    const date = toDate("formatDate", d);
    const text = toText("formatDate", pattern);
    if (!date) {
      return textValue("");
    }
    if (text.length === 0 || text.length > 100) {
      return fail("formatDate() pattern must be 1 to 100 characters");
    }
    try {
      return textValue(
        formatWithPattern(
          localDateOf(zoneParts(date.ms, date.time, env.timeZone)),
          text
        )
      );
    } catch {
      return fail("formatDate() pattern is not valid");
    }
  },
});
defineDatePart("year", (parts) => parts.year);
defineDatePart("month", (parts) => parts.month);
defineDatePart("day", (parts) => parts.day);
defineDatePart("weekday", (parts) => parts.weekday);
defineDatePart("hour", (parts) => parts.hour);
defineDatePart("minute", (parts) => parts.minute);
define("dateStart", {
  min: 1,
  max: 1,
  returns: "date",
  run: ([d]) => {
    const date = toDate("dateStart", d);
    return date ? dateValue(date.ms, date.ms, date.time) : emptyValue;
  },
});
define("dateEnd", {
  min: 1,
  max: 1,
  returns: "date",
  run: ([d]) => {
    const date = toDate("dateEnd", d);
    return date ? dateValue(date.endMs, date.endMs, date.time) : emptyValue;
  },
});
define("parseDate", {
  min: 1,
  max: 1,
  returns: "date",
  run: ([s]) => {
    const text = toText("parseDate", s).trim();
    if (text === "") {
      return emptyValue;
    }
    const moment = parseIsoMoment(text);
    if (!moment) {
      return fail("parseDate() expects an ISO 8601 date");
    }
    return dateValue(moment.ms, moment.ms, moment.time);
  },
});

// Lists.
/**
 * Reads a value as the items of a list. An empty value is an empty list.
 *
 * @param name the name of the function, for the error.
 * @param value the value.
 * @returns the items.
 */
function toItems(name: string, value: FormulaValue): FormulaValue[] {
  if (value.kind === "list") {
    return value.items;
  }
  if (value.kind === "empty") {
    return [];
  }
  return fail(`${name}() expects a list`);
}

const kindOrder = ["number", "text", "date", "boolean", "empty"];

/**
 * Compares two items to sort them. Items of the same kind are compared by
 * value, items of different kinds by kind, and empty items come last.
 *
 * @param a the first item.
 * @param b the second item.
 * @returns a negative number when a comes first, positive when b does.
 */
function compareItems(a: FormulaValue, b: FormulaValue): number {
  const x = toScalar(a);
  const y = toScalar(b);
  if (x.kind !== y.kind) {
    return kindOrder.indexOf(x.kind) - kindOrder.indexOf(y.kind);
  }
  if (x.kind === "number" && y.kind === "number") {
    return x.value - y.value;
  }
  if (x.kind === "text" && y.kind === "text") {
    return x.value < y.value ? -1 : x.value > y.value ? 1 : 0;
  }
  if (x.kind === "date" && y.kind === "date") {
    return x.ms - y.ms || x.endMs - y.endMs;
  }
  if (x.kind === "boolean" && y.kind === "boolean") {
    return Number(x.value) - Number(y.value);
  }
  return 0;
}

/**
 * Tells two items apart, as unique() and includes() do. Related rows are the
 * same when they are the same row, other items when they have the same kind
 * and value.
 *
 * @param value the item.
 * @returns a key that is the same for items that are the same.
 */
function itemKey(value: FormulaValue): string {
  if (value.kind === "row") {
    return `row:${value.id}`;
  }
  if (value.kind === "list") {
    return `list:${value.items.map(itemKey).join("\u0000")}`;
  }
  if (value.kind === "date") {
    return `date:${value.ms}:${value.endMs}`;
  }
  return `${value.kind}:${valueToText(value)}`;
}

/**
 * Tells whether two items are the same. Related rows are compared by id, and
 * a related row and a text by the title of the row.
 *
 * @param a the first item.
 * @param b the second item.
 * @returns true when the items are the same.
 */
function sameItem(a: FormulaValue, b: FormulaValue): boolean {
  if (a.kind === "row" && b.kind === "row") {
    return a.id === b.id;
  }
  return itemKey(toScalar(a)) === itemKey(toScalar(b));
}

define("map", {
  min: 2,
  max: 2,
  returns: "text",
  lazy: true,
  lists: true,
  run: () => emptyValue,
  runLazy: ([list, body]) =>
    listValue(
      toItems("map", list()).map((current, index) => body({ current, index }))
    ),
});
define("filter", {
  min: 2,
  max: 2,
  returns: "text",
  lazy: true,
  lists: true,
  run: () => emptyValue,
  runLazy: ([list, condition]) =>
    listValue(
      toItems("filter", list()).filter((current, index) =>
        toCondition(condition({ current, index }), "filter()")
      )
    ),
});
define("some", {
  min: 2,
  max: 2,
  returns: "boolean",
  lazy: true,
  lists: true,
  run: () => emptyValue,
  runLazy: ([list, condition]) => ({
    kind: "boolean",
    value: toItems("some", list()).some((current, index) =>
      toCondition(condition({ current, index }), "some()")
    ),
  }),
});
define("every", {
  min: 2,
  max: 2,
  returns: "boolean",
  lazy: true,
  lists: true,
  run: () => emptyValue,
  runLazy: ([list, condition]) => ({
    kind: "boolean",
    value: toItems("every", list()).every((current, index) =>
      toCondition(condition({ current, index }), "every()")
    ),
  }),
});
define("find", {
  min: 2,
  max: 2,
  returns: "unknown",
  lazy: true,
  lists: true,
  run: () => emptyValue,
  runLazy: ([list, condition]) =>
    toItems("find", list()).find((current, index) =>
      toCondition(condition({ current, index }), "find()")
    ) ?? emptyValue,
});
define("sort", {
  min: 1,
  max: 2,
  returns: "text",
  lazy: true,
  lists: true,
  run: () => emptyValue,
  runLazy: ([list, key]) => {
    const items = toItems("sort", list());
    // sort(list, expression) sorts by the expression calculated per item.
    const keys = key
      ? items.map((current, index) => key({ current, index }))
      : items;
    const order = items.map((_, index) => index);
    order.sort((a, b) => compareItems(keys[a], keys[b]));
    return listValue(order.map((index) => items[index]));
  },
});
define("reverse", {
  min: 1,
  max: 1,
  returns: "text",
  lists: true,
  run: ([list]) => listValue([...toItems("reverse", list)].reverse()),
});
define("unique", {
  min: 1,
  max: 1,
  returns: "text",
  lists: true,
  run: ([list]) => {
    const seen = new Set<string>();
    return listValue(
      toItems("unique", list).filter((item) => {
        const key = itemKey(item);
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      })
    );
  },
});
define("includes", {
  min: 2,
  max: 2,
  returns: "boolean",
  lists: true,
  run: ([list, value]) => ({
    kind: "boolean",
    value: toItems("includes", list).some((item) => sameItem(item, value)),
  }),
});
define("at", {
  min: 2,
  max: 2,
  returns: "unknown",
  lists: true,
  run: ([list, position]) => {
    const items = toItems("at", list);
    const index = toInteger("at", toScalar(position));
    return items[index < 0 ? items.length + index : index] ?? emptyValue;
  },
});
define("first", {
  min: 1,
  max: 1,
  returns: "unknown",
  lists: true,
  run: ([list]) => toItems("first", list)[0] ?? emptyValue,
});
define("last", {
  min: 1,
  max: 1,
  returns: "unknown",
  lists: true,
  run: ([list]) => {
    const items = toItems("last", list);
    return items[items.length - 1] ?? emptyValue;
  },
});

/**
 * Finds a function by name. Names are not case sensitive, and only the
 * functions of the table are found.
 *
 * @param name the name as written in the formula.
 * @returns the function, undefined if there is none of that name.
 */
export function findFormulaFunction(name: string): FormulaFunction | undefined {
  return registry.get(name.toLowerCase());
}
