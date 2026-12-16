import {
  addDays,
  addMinutes,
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
import { daysOf, shiftDays, toDay, weekStartsOn } from "./calendarDates";

/** How far the timeline is zoomed in, named after the period in sight. */
export type Zoom = "hours" | "week" | "biweek" | "month" | "quarter" | "year";

/** The zooms from the closest to the widest. */
export const zooms: Zoom[] = [
  "hours",
  "week",
  "biweek",
  "month",
  "quarter",
  "year",
];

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
  hours: 960,
  week: 140,
  biweek: 72,
  month: 40,
  quarter: 14,
  year: 4,
};

/** The number of days a drag moves by at each zoom. */
export const dragUnits: Record<Zoom, number> = {
  hours: 1,
  week: 1,
  biweek: 1,
  month: 1,
  quarter: 1,
  year: 7,
};

/** The number of hours in a day. */
const hoursPerDay = 24;

/** The number of minutes in a day. */
const minutesPerDay = 24 * 60;

/** The minutes that moving and resizing a bar by the hour snaps to. */
export const snapMinutes = 15;

/** The narrowest a bar between two moments is drawn, in pixels. */
const minSpanWidth = 12;

/** A labelled stretch of the scale above the bars. */
export type Segment = {
  /** The first day of the segment, formatted as YYYY-MM-DD. */
  day: string;
  /** The hour of the day the segment starts at, for segments of an hour. */
  hour?: number;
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
  unit: "hour" | "day" | "week" | "month" | "year"
): Segment[] {
  const first = parseISO(start);
  const limit = addDays(parseISO(end), 1);
  if (unit === "hour") {
    const hourWidth = dayWidths[zoom] / hoursPerDay;
    const hours: Segment[] = [];
    for (let cursor = first; cursor < limit; cursor = addDays(cursor, 1)) {
      const dayX = differenceInCalendarDays(cursor, first) * dayWidths[zoom];
      for (let hour = 0; hour < hoursPerDay; hour++) {
        hours.push({
          day: toDay(cursor),
          hour,
          x: dayX + hour * hourWidth,
          width: hourWidth,
        });
      }
    }
    return hours;
  }
  const startOf = {
    day: (date: Date) => date,
    week: (date: Date) => startOfWeek(date, { weekStartsOn }),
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
  ["day" | "month" | "year", "hour" | "day" | "week" | "month"]
> = {
  hours: ["day", "hour"],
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
      hours: () => addDays(date, direction),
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

/** How far a bar is moved: whole days, or minutes for a bar with a time. */
export type Delta = { days: number; minutes: number };

/**
 * Returns the width of one minute at a zoom.
 *
 * @param zoom the zoom of the timeline.
 * @returns the width in pixels.
 */
export const minuteWidth = (zoom: Zoom): number =>
  dayWidths[zoom] / minutesPerDay;

/**
 * Tells whether a date value is placed by its moments and not by its days.
 * Only the hours zoom shows the time of a value, and a value without a time
 * keeps covering whole days there.
 *
 * @param value the date value.
 * @param zoom the zoom of the timeline.
 * @returns true when the value is placed by the time of day.
 */
export const isTimed = (value: DatabaseDateValue, zoom: Zoom): boolean =>
  zoom === "hours" && !!value.time;

/**
 * Returns the horizontal position of a moment, including the time of day.
 *
 * @param moment the moment, an ISO 8601 timestamp.
 * @param origin the first day of the timeline, formatted as YYYY-MM-DD.
 * @param zoom the zoom of the timeline.
 * @returns the distance from the start of the timeline in pixels.
 */
export function momentToX(moment: string, origin: string, zoom: Zoom): number {
  const date = new Date(moment);
  const minutes = date.getHours() * 60 + date.getMinutes();
  return dateToX(toDay(date), origin, zoom) + minutes * minuteWidth(zoom);
}

/**
 * Returns where a bar is drawn for a date value. A value with a time is drawn
 * from its start to its end at the hours zoom, any other value covers whole
 * days.
 *
 * @param value the date value.
 * @param origin the first day of the timeline, formatted as YYYY-MM-DD.
 * @param zoom the zoom of the timeline.
 * @returns the distance from the start of the timeline and the width in pixels.
 */
export function spanOf(
  value: DatabaseDateValue,
  origin: string,
  zoom: Zoom
): { left: number; width: number } {
  if (isTimed(value, zoom)) {
    const left = momentToX(value.start, origin, zoom);
    const right = momentToX(value.end ?? value.start, origin, zoom);
    return { left, width: Math.max(right - left, minSpanWidth) };
  }
  const { start, end } = daysOf(value);
  const left = dateToX(start, origin, zoom);
  return { left, width: dateToX(end, origin, zoom) - left + dayWidths[zoom] };
}

/**
 * Converts the distance a bar was dragged to minutes, in steps of a quarter
 * of an hour.
 *
 * @param dx the distance dragged in pixels, negative to the left.
 * @param zoom the zoom of the timeline.
 * @returns the number of minutes to move by.
 */
export function dragToMinutes(dx: number, zoom: Zoom): number {
  const steps = Math.round(dx / (minuteWidth(zoom) * snapMinutes));
  // Adding zero turns a negative zero into zero.
  return steps * snapMinutes + 0;
}

/**
 * Converts the distance a bar was dragged to the change it makes to a value:
 * minutes for a value with a time at the hours zoom, otherwise days.
 *
 * @param dx the distance dragged in pixels, negative to the left.
 * @param zoom the zoom of the timeline.
 * @param value the date value that is dragged.
 * @returns the change.
 */
export function dragDelta(
  dx: number,
  zoom: Zoom,
  value: DatabaseDateValue
): Delta {
  return isTimed(value, zoom)
    ? { days: 0, minutes: dragToMinutes(dx, zoom) }
    : { days: dragToDays(dx, zoom), minutes: 0 };
}

/**
 * Returns the change a key press makes to a value.
 *
 * @param direction 1 to move forward, -1 to move back.
 * @param zoom the zoom of the timeline.
 * @param value the date value that is changed.
 * @returns a quarter of an hour for a value with a time at the hours zoom,
 * otherwise the drag unit of the zoom in days.
 */
export function stepDelta(
  direction: 1 | -1,
  zoom: Zoom,
  value: DatabaseDateValue
): Delta {
  return isTimed(value, zoom)
    ? { days: 0, minutes: direction * snapMinutes }
    : { days: direction * dragUnits[zoom], minutes: 0 };
}

/**
 * Moves both ends of a date value that has a time by a number of minutes.
 *
 * @param value the date value to move.
 * @param minutes the number of minutes to move by, negative to move earlier.
 * @returns the moved date value, the same one when it has no time.
 */
export function shiftMinutes(
  value: DatabaseDateValue,
  minutes: number
): DatabaseDateValue {
  if (!value.time) {
    return value;
  }
  const shift = (text: string) => addMinutes(new Date(text), minutes);
  return {
    ...value,
    start: shift(value.start).toISOString(),
    end: value.end ? shift(value.end).toISOString() : undefined,
  };
}

/**
 * Changes one end of a date value that has a time by a number of minutes.
 * The start does not pass the end and the end does not pass the start.
 *
 * @param value the date value to change.
 * @param edge the end to change.
 * @param minutes the number of minutes to move it by.
 * @returns the changed date value, the same one when it has no time.
 */
export function resizeMinutes(
  value: DatabaseDateValue,
  edge: "start" | "end",
  minutes: number
): DatabaseDateValue {
  if (!value.time) {
    return value;
  }
  const start = new Date(value.start);
  const end = new Date(value.end ?? value.start);
  const length = Math.max(
    Math.round((end.getTime() - start.getTime()) / 60000),
    0
  );
  const allowed =
    edge === "start" ? Math.min(minutes, length) : Math.max(minutes, -length);
  return edge === "start"
    ? {
        ...value,
        start: addMinutes(start, allowed).toISOString(),
        end: end.toISOString(),
      }
    : { ...value, end: addMinutes(end, allowed).toISOString() };
}

/**
 * Applies a drag to a date value.
 *
 * @param value the date value that is dragged.
 * @param mode whether the whole value moves or one of its ends changes.
 * @param delta the change in days or minutes.
 * @returns the changed date value, the same one when there is no change.
 */
export function applyDelta(
  value: DatabaseDateValue,
  mode: "move" | "start" | "end",
  delta: Delta
): DatabaseDateValue {
  if (delta.minutes !== 0) {
    return mode === "move"
      ? shiftMinutes(value, delta.minutes)
      : resizeMinutes(value, mode, delta.minutes);
  }
  if (delta.days === 0) {
    return value;
  }
  return mode === "move"
    ? shiftDays(value, delta.days)
    : resizeDays(value, mode, delta.days);
}

/**
 * Returns the date value that is drawn by dragging from one position of a line
 * to another. With a time it snaps to quarters of an hour and covers at least
 * one, otherwise it covers the days it touches.
 *
 * @param from the distance from the start of the timeline the drag began at.
 * @param to the distance from the start of the timeline the drag is at.
 * @param origin the first day of the timeline, formatted as YYYY-MM-DD.
 * @param zoom the zoom of the timeline.
 * @param withTime whether the value has a time, which only the hours zoom
 * can give it.
 * @returns the date value.
 */
export function dragToValue(
  from: number,
  to: number,
  origin: string,
  zoom: Zoom,
  withTime: boolean
): DatabaseDateValue {
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  if (zoom === "hours" && withTime) {
    const step = minuteWidth(zoom) * snapMinutes;
    const first = Math.floor(low / step) * snapMinutes;
    const last = Math.max(
      Math.ceil(high / step) * snapMinutes,
      first + snapMinutes
    );
    const at = (minutes: number) =>
      addMinutes(
        addDays(parseISO(origin), Math.floor(minutes / minutesPerDay)),
        minutes % minutesPerDay
      ).toISOString();
    return { start: at(first), end: at(last), time: true };
  }
  return {
    start: xToDate(low, origin, zoom),
    end: xToDate(high, origin, zoom),
    time: false,
  };
}

/**
 * Returns the distance from the start of the timeline of the current time of
 * day within its day, at a zoom.
 *
 * @param now the current moment.
 * @param zoom the zoom of the timeline.
 * @returns the distance into the day in pixels.
 */
export function timeOfDayX(now: Date, zoom: Zoom): number {
  return (now.getHours() * 60 + now.getMinutes()) * minuteWidth(zoom);
}
