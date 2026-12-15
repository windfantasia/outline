import {
  addDays,
  addMonths,
  addYears,
  differenceInCalendarDays,
  endOfMonth,
  parseISO,
  startOfMonth,
  startOfWeek,
  startOfYear,
} from "date-fns";
import type { DatabaseDateValue } from "@shared/types";
import { daysOf, toDay } from "./calendarDates";

/** How far the timeline is zoomed in, named after the period in sight. */
export type Zoom = "week" | "biweek" | "month" | "quarter" | "year";

/** The zooms from the closest to the widest. */
export const zooms: Zoom[] = ["week", "biweek", "month", "quarter", "year"];

/**
 * Returns the zoom a view is displayed at.
 *
 * @param stored the zoom stored in the view. Views stored before zooms were
 * named after the period in sight can hold "day", which is now "month".
 * @returns the zoom, a month when none is stored.
 */
export const zoomOf = (stored: string | undefined): Zoom =>
  zooms.find((zoom) => zoom === stored) ?? "month";

/** The width of one day in pixels at each zoom. */
export const dayWidths: Record<Zoom, number> = {
  week: 140,
  biweek: 72,
  month: 40,
  quarter: 14,
  year: 4,
};

/** The number of days a drag moves by at each zoom. */
export const dragUnits: Record<Zoom, number> = {
  week: 1,
  biweek: 1,
  month: 1,
  quarter: 1,
  year: 7,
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
  unit: "day" | "week" | "month" | "year"
): Segment[] {
  const first = parseISO(start);
  const limit = addDays(parseISO(end), 1);
  const startOf = {
    day: (date: Date) => date,
    week: (date: Date) => startOfWeek(date, { weekStartsOn: 1 }),
    month: startOfMonth,
    year: startOfYear,
  }[unit];
  const next = {
    day: (date: Date) => addDays(date, 1),
    week: (date: Date) => addDays(date, 7),
    month: (date: Date) => addMonths(date, 1),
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
  ["month" | "year", "day" | "week" | "month"]
> = {
  week: ["month", "day"],
  biweek: ["month", "day"],
  month: ["month", "day"],
  quarter: ["month", "week"],
  year: ["year", "month"],
};

/**
 * Moves a day by the period a zoom is named after.
 *
 * @param day the day, formatted as YYYY-MM-DD.
 * @param zoom the zoom of the timeline.
 * @param direction 1 to move forward, -1 to move back.
 * @returns the day, formatted as YYYY-MM-DD.
 */
export function stepPeriod(day: string, zoom: Zoom, direction: 1 | -1): string {
  const date = parseISO(day);
  return toDay(
    {
      week: () => addDays(date, 7 * direction),
      biweek: () => addDays(date, 14 * direction),
      month: () => addMonths(date, direction),
      quarter: () => addMonths(date, 3 * direction),
      year: () => addYears(date, direction),
    }[zoom]()
  );
}

/**
 * Extends a period so that it covers another one, in whole months.
 *
 * @param range the period to extend.
 * @param start the first day to cover, formatted as YYYY-MM-DD.
 * @param end the last day to cover, formatted as YYYY-MM-DD.
 * @returns the period that covers both, or the same one when it already does.
 */
export function extendRange(
  range: { start: string; end: string },
  start: string,
  end: string
): { start: string; end: string } {
  if (start >= range.start && end <= range.end) {
    return range;
  }
  return {
    start:
      start < range.start ? toDay(startOfMonth(parseISO(start))) : range.start,
    end: end > range.end ? toDay(endOfMonth(parseISO(end))) : range.end,
  };
}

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
