import {
  addDays,
  differenceInCalendarDays,
  endOfMonth,
  endOfWeek,
  format,
  parseISO,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import type { DatabaseDateValue } from "@shared/types";

const dayFormat = "yyyy-MM-dd";

/** Weeks of the calendar and the timeline start on Sunday. */
export const weekStartsOn = 0;

/**
 * Formats a date as a day in local time.
 *
 * @param date the date to format.
 * @returns the day formatted as YYYY-MM-DD.
 */
export const toDay = (date: Date) => format(date, dayFormat);

/**
 * Returns the days shown for a month: whole weeks from the week the month
 * starts in to the week it ends in.
 *
 * @param month any date in the month.
 * @returns the days formatted as YYYY-MM-DD, in order.
 */
export function monthGrid(month: Date): string[] {
  const first = startOfWeek(startOfMonth(month), { weekStartsOn });
  const last = endOfWeek(endOfMonth(month), { weekStartsOn });
  const count = differenceInCalendarDays(last, first) + 1;
  return Array.from({ length: count }, (_, index) =>
    toDay(addDays(first, index))
  );
}

/**
 * Returns the first and last day a date value covers, in local time.
 *
 * @param value the date value of a row.
 * @returns the start and end formatted as YYYY-MM-DD.
 */
export function daysOf(value: DatabaseDateValue): {
  start: string;
  end: string;
} {
  const day = (text: string) =>
    value.time ? toDay(new Date(text)) : text.slice(0, 10);
  const start = day(value.start);
  const end = value.end ? day(value.end) : start;
  return { start, end: end < start ? start : end };
}

/**
 * Moves a date value by a number of days, keeping its length and its time
 * of day.
 *
 * @param value the date value to move.
 * @param days the number of days to move by, negative to move earlier.
 * @returns the moved date value.
 */
export function shiftDays(
  value: DatabaseDateValue,
  days: number
): DatabaseDateValue {
  const shift = (text: string) =>
    value.time
      ? addDays(new Date(text), days).toISOString()
      : toDay(addDays(parseISO(text.slice(0, 10)), days));
  return {
    ...value,
    start: shift(value.start),
    end: value.end ? shift(value.end) : undefined,
  };
}

/**
 * Returns the number of days from one day to another.
 *
 * @param from the day to count from, formatted as YYYY-MM-DD.
 * @param to the day to count to, formatted as YYYY-MM-DD.
 * @returns the difference in days, negative if to is earlier.
 */
export const daysBetween = (from: string, to: string) =>
  differenceInCalendarDays(parseISO(to), parseISO(from));

/**
 * Returns the seven days of the week a date is in.
 *
 * @param date any date in the week.
 * @returns the days formatted as YYYY-MM-DD, starting on Sunday.
 */
export function weekGrid(date: Date): string[] {
  const first = startOfWeek(date, { weekStartsOn });
  return Array.from({ length: 7 }, (_, index) => toDay(addDays(first, index)));
}

/**
 * Moves the start or the end of a date value to a day, keeping the other end
 * and the time of day. The start never moves past the end and the end never
 * moves before the start.
 *
 * @param value the date value to change.
 * @param edge the end of the range to move.
 * @param day the day to move it to, formatted as YYYY-MM-DD.
 * @returns the changed date value.
 */
export function resizeRange(
  value: DatabaseDateValue,
  edge: "start" | "end",
  day: string
): DatabaseDateValue {
  const covered = daysOf(value);
  const moveTo = (text: string, from: string, to: string) =>
    value.time
      ? addDays(new Date(text), daysBetween(from, to)).toISOString()
      : to;

  if (edge === "start") {
    const target = day > covered.end ? covered.end : day;
    return {
      ...value,
      start: moveTo(value.start, covered.start, target),
      end: value.end ?? value.start,
    };
  }
  const target = day < covered.start ? covered.start : day;
  return {
    ...value,
    end: moveTo(value.end ?? value.start, covered.end, target),
  };
}
