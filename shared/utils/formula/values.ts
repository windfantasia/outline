import type { DatabaseDateValue } from "../../types";
import { DatabasePropertyHelper } from "../DatabasePropertyHelper";
import type { FormulaInput } from "./types";

/** The longest text a formula can produce. */
export const maxFormulaTextLength = 10_000;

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
  | { kind: "empty" };

/** Thrown while calculating, and turned into an error result at the top. */
export class FormulaRuntimeError extends Error {}

/** The value of a formula that has none. */
export const emptyValue: FormulaValue = { kind: "empty" };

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
    default:
      return "";
  }
}
