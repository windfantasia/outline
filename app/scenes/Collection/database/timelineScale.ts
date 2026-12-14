import {
  addDays,
  addMonths,
  addQuarters,
  addYears,
  differenceInCalendarDays,
  endOfMonth,
  getQuarter,
  parseISO,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
} from "date-fns";
import type { DatabaseDateValue } from "@shared/types";
import { daysOf, toDay } from "./calendarDates";

/** How far the timeline is zoomed in. */
export type Zoom = "day" | "week" | "month" | "quarter";

/** The width of one day in pixels at each zoom. */
export const dayWidths: Record<Zoom, number> = {
  day: 48,
  week: 20,
  month: 6,
  quarter: 2,
};

/** The number of days a drag moves by at each zoom. */
export const dragUnits: Record<Zoom, number> = {
  day: 1,
  week: 1,
  month: 1,
  quarter: 7,
};

/** A labelled stretch of the scale above the bars. */
export type Segment = {
  /** The first day of the segment, formatted as YYYY-MM-DD. */
  day: string;
  /** The distance from the start of the timeline in pixels. */
  x: number;
  /** The width in pixels. */
  width: number;
};

/**
 * Returns the horizontal position of a day.
 *
 * @param day the day, formatted as YYYY-MM-DD.
 * @param origin the first day of the timeline, formatted as YYYY-MM-DD.
 * @param zoom the zoom of the timeline.
 * @returns the distance from the start of the timeline in pixels.
 */
export function dateToX(day: string, origin: string, zoom: Zoom): number {
  return (
    differenceInCalendarDays(parseISO(day), parseISO(origin)) * dayWidths[zoom]
  );
}

/**
 * Returns the day at a horizontal position.
 *
 * @param x the distance from the start of the timeline in pixels.
 * @param origin the first day of the timeline, formatted as YYYY-MM-DD.
 * @param zoom the zoom of the timeline.
 * @returns the day, formatted as YYYY-MM-DD.
 */
export function xToDate(x: number, origin: string, zoom: Zoom): string {
  return toDay(addDays(parseISO(origin), Math.floor(x / dayWidths[zoom])));
}

/**
 * Converts the distance a bar was dragged to a number of days, in steps of
 * the drag unit of the zoom.
 *
 * @param dx the distance dragged in pixels, negative to the left.
 * @param zoom the zoom of the timeline.
 * @returns the number of days to move by.
 */
export function dragToDays(dx: number, zoom: Zoom): number {
  const unit = dragUnits[zoom];
  const steps = Math.round(dx / (dayWidths[zoom] * unit));
  // Adding zero turns a negative zero into zero.
  return steps * unit + 0;
}

/**
 * Returns the period the timeline covers: from the month before the earliest
 * of the rows and today, to two months after the latest.
 *
 * @param values the date values of the rows shown.
 * @param today the current day, formatted as YYYY-MM-DD.
 * @returns the first and last day, formatted as YYYY-MM-DD.
 */
export function timelineRange(
  values: DatabaseDateValue[],
  today: string
): { start: string; end: string } {
  let first = today;
  let last = today;
  for (const value of values) {
    const { start, end } = daysOf(value);
    if (start < first) {
      first = start;
    }
    if (end > last) {
      last = end;
    }
  }
  return {
    start: toDay(startOfMonth(addMonths(parseISO(first), -1))),
    end: toDay(endOfMonth(addMonths(parseISO(last), 2))),
  };
}

/**
 * Splits a period into the segments of one row of the scale.
 *
 * @param start the first day of the timeline, formatted as YYYY-MM-DD.
 * @param end the last day of the timeline, formatted as YYYY-MM-DD.
 * @param zoom the zoom of the timeline.
 * @param unit the length of a segment.
 * @returns the segments in order, the first and last cut to the period.
 */
export function segments(
  start: string,
  end: string,
  zoom: Zoom,
  unit: "day" | "week" | "month" | "quarter" | "year"
): Segment[] {
  const first = parseISO(start);
  const limit = addDays(parseISO(end), 1);
  const startOf = {
    day: (date: Date) => date,
    week: (date: Date) => startOfWeek(date, { weekStartsOn: 1 }),
    month: startOfMonth,
    quarter: startOfQuarter,
    year: startOfYear,
  }[unit];
  const next = {
    day: (date: Date) => addDays(date, 1),
    week: (date: Date) => addDays(date, 7),
    month: (date: Date) => addMonths(date, 1),
    quarter: (date: Date) => addQuarters(date, 1),
    year: (date: Date) => addYears(date, 1),
  }[unit];

  const result: Segment[] = [];
  let cursor = startOf(first);
  while (cursor < limit) {
    const following = next(cursor);
    const from = cursor < first ? first : cursor;
    const to = following > limit ? limit : following;
    result.push({
      day: toDay(from),
      x: differenceInCalendarDays(from, first) * dayWidths[zoom],
      width: differenceInCalendarDays(to, from) * dayWidths[zoom],
    });
    cursor = following;
  }
  return result;
}

/** The units of the two rows of the scale at each zoom, top then bottom. */
export const scaleUnits: Record<
  Zoom,
  ["month" | "year", "day" | "week" | "month" | "quarter"]
> = {
  day: ["month", "day"],
  week: ["month", "week"],
  month: ["year", "month"],
  quarter: ["year", "quarter"],
};

/**
 * Returns the quarter a day falls in.
 *
 * @param day the day, formatted as YYYY-MM-DD.
 * @returns the quarter, from 1 to 4.
 */
export const quarterOf = (day: string) => getQuarter(parseISO(day));

/**
 * Changes one end of a date value by a number of days. The start does not
 * pass the end and the end does not pass the start.
 *
 * @param value the date value to change.
 * @param edge the end to change.
 * @param days the number of days to move it by.
 * @returns the changed date value.
 */
export function resizeDays(
  value: DatabaseDateValue,
  edge: "start" | "end",
  days: number
): DatabaseDateValue {
  const { start, end } = daysOf(value);
  const length = differenceInCalendarDays(parseISO(end), parseISO(start));
  const allowed =
    edge === "start" ? Math.min(days, length) : Math.max(days, -length);
  const shift = (text: string) =>
    value.time
      ? addDays(new Date(text), allowed).toISOString()
      : toDay(addDays(parseISO(text.slice(0, 10)), allowed));
  return edge === "start"
    ? { ...value, start: shift(value.start), end: value.end ?? value.start }
    : { ...value, end: shift(value.end ?? value.start) };
}
