import type { DatabaseDateValue } from "../../types";
import { DatabasePropertyHelper } from "../DatabasePropertyHelper";
import type { FormulaInput } from "./types";

/** The longest text a formula can produce. */
export const maxFormulaTextLength = 10_000;

/** The most items a list made by a formula can have. */
export const maxFormulaListLength = 1000;

/** The most steps the calculation of a formula for one row can take. */
export const maxFormulaSteps = 100_000;

/** The text that separates the items of a list read as text. */
export const listSeparator = ", ";

/** A value while a formula is calculated, dates held as moments. */
export type FormulaValue =
  | { kind: "number"; value: number }
  | { kind: "text"; value: string }
  | { kind: "boolean"; value: boolean }
  | {
      kind: "date";
      /** The first moment, as milliseconds since the epoch. */
      ms: number;
      /** The last moment, equal to ms when the date is not a range. */
      endMs: number;
      /** Whether the date has a time of day, or is a calendar day at UTC. */
      time: boolean;
    }
  | {
      kind: "list";
      items: FormulaValue[];
      /**
       * The list as text, for a list read from a property, so that it reads
       * as text the way the property always has. Unset for a list a formula
       * makes, which reads as its items separated by commas.
       */
      text?: string;
    }
  | {
      /** A related row, which reads as its title where text is expected. */
      kind: "row";
      id: string;
      title: string;
    }
  | { kind: "empty" };

/** A single value, which is what operators and most functions take. */
export type FormulaScalar = Exclude<FormulaValue, { kind: "list" | "row" }>;

/** Thrown while calculating, and turned into an error result at the top. */
export class FormulaRuntimeError extends Error {}

/** The value of a formula that has none. */
export const emptyValue: FormulaScalar = { kind: "empty" };

const maxMs = 253_402_300_799_999;
const earliestMs = -62_135_596_800_000;

/**
 * Stops a calculation with an error.
 *
 * @param message what went wrong.
 * @returns never.
 */
export function fail(message: string): never {
  throw new FormulaRuntimeError(message);
}

/**
 * Makes a number value.
 *
 * @param value the number, which must be finite.
 * @returns the value.
 */
export function numberValue(value: number): FormulaValue {
  if (!Number.isFinite(value)) {
    return fail("Result is not a finite number");
  }
  return { kind: "number", value: value === 0 ? 0 : value };
}

/**
 * Makes a text value.
 *
 * @param value the text, which must not be longer than the limit.
 * @returns the value.
 */
export function textValue(value: string): FormulaValue {
  if (value.length > maxFormulaTextLength) {
    return fail(`Result is longer than ${maxFormulaTextLength} characters`);
  }
  return { kind: "text", value };
}

/**
 * Makes a date value.
 *
 * @param ms the first moment.
 * @param endMs the last moment.
 * @param time whether the date has a time of day.
 * @returns the value.
 */
export function dateValue(
  ms: number,
  endMs: number,
  time: boolean
): FormulaValue {
  const valid = (value: number) =>
    Number.isFinite(value) && value >= earliestMs && value <= maxMs;
  if (!valid(ms) || !valid(endMs)) {
    return fail("Date is out of range");
  }
  return { kind: "date", ms, endMs, time };
}

/**
 * Makes a list value.
 *
 * @param items the items, which must not be more than the limit.
 * @returns the value.
 */
export function listValue(items: FormulaValue[]): FormulaValue {
  if (items.length > maxFormulaListLength) {
    return fail(`List is longer than ${maxFormulaListLength} items`);
  }
  return { kind: "list", items };
}

/**
 * Reads a value where a single value is expected. A list reads as its text,
 * and a related row as its title. An empty text reads as an empty value.
 *
 * @param value the value.
 * @returns the single value.
 */
export function toScalar(value: FormulaValue): FormulaScalar {
  switch (value.kind) {
    case "list": {
      if (value.text !== undefined) {
        return value.text === ""
          ? emptyValue
          : { kind: "text", value: value.text };
      }
      const text = valueToText(value);
      return text === "" ? emptyValue : textScalar(text);
    }
    case "row":
      return value.title === ""
        ? emptyValue
        : { kind: "text", value: value.title };
    default:
      return value;
  }
}

function textScalar(text: string): FormulaScalar {
  if (text.length > maxFormulaTextLength) {
    return fail(`Result is longer than ${maxFormulaTextLength} characters`);
  }
  return { kind: "text", value: text };
}

/**
 * Converts a value a formula reads to the value it calculates with.
 *
 * @param input the value of a property.
 * @returns the value.
 */
export function fromInput(input: FormulaInput): FormulaValue {
  switch (input.kind) {
    case "number":
      return Number.isFinite(input.value)
        ? { kind: "number", value: input.value }
        : emptyValue;
    case "text":
      return input.value === ""
        ? emptyValue
        : { kind: "text", value: input.value };
    case "boolean":
      return { kind: "boolean", value: input.value };
    case "error":
      return fail(input.message);
    case "list":
      return {
        kind: "list",
        items: input.items.map(fromInput),
        text: input.text,
      };
    case "row":
      return { kind: "row", id: input.id, title: input.title };
    case "date": {
      const start = parseMoment(input.value.start);
      if (!start) {
        return emptyValue;
      }
      const end =
        input.value.end !== undefined
          ? (parseMoment(input.value.end) ?? start)
          : start;
      const time = !!input.value.time || start.time;
      return dateValue(start.ms, end.ms, time);
    }
    default:
      return emptyValue;
  }
}

/**
 * Converts a date value to the value of a date property.
 *
 * @param value the date.
 * @returns the date as stored.
 */
export function toDateValue(value: {
  ms: number;
  endMs: number;
  time: boolean;
}): DatabaseDateValue {
  const format = (ms: number) =>
    value.time
      ? new Date(ms).toISOString()
      : new Date(ms).toISOString().slice(0, 10);
  const start = format(value.ms);
  const end = format(value.endMs);
  return end === start
    ? { start, time: value.time }
    : { start, end, time: value.time };
}

function parseMoment(text: string): { ms: number; time: boolean } | undefined {
  const day = DatabasePropertyHelper.parseDay(text);
  if (day) {
    return { ms: day.getTime(), time: false };
  }
  const moment = DatabasePropertyHelper.parseTimestamp(text);
  return moment ? { ms: moment.getTime(), time: true } : undefined;
}

/**
 * Parses an ISO 8601 day or timestamp.
 *
 * @param text the text to read.
 * @returns the moment, undefined if the text is not a day or timestamp.
 */
export function parseIsoMoment(
  text: string
): { ms: number; time: boolean } | undefined {
  const trimmed = text.trim();
  if (!/^\d{4}-\d{2}-\d{2}(T.*)?$/.test(trimmed)) {
    return undefined;
  }
  return parseMoment(trimmed);
}

/**
 * Writes a number as text, without the noise of floating point arithmetic.
 *
 * @param value the number.
 * @returns the number as text.
 */
export function numberToText(value: number): string {
  return String(Number(value.toPrecision(15)));
}

/**
 * Writes a value as text, the way concatenation shows it.
 *
 * @param value the value.
 * @returns the text, empty for an empty value.
 */
export function valueToText(value: FormulaValue): string {
  switch (value.kind) {
    case "number":
      return numberToText(value.value);
    case "text":
      return value.value;
    case "boolean":
      return value.value ? "true" : "false";
    case "date": {
      const { start, end } = toDateValue(value);
      return end ? `${start} → ${end}` : start;
    }
    case "list":
      return (
        value.text ??
        value.items
          .map(valueToText)
          .filter((item) => item !== "")
          .join(listSeparator)
      );
    case "row":
      return value.title;
    default:
      return "";
  }
}
