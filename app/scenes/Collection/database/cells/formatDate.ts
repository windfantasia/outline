import { format } from "date-fns";
import type { Locale } from "date-fns";
import type { DatabaseDateValue } from "@shared/types";

/**
 * Parses a YYYY-MM-DD day as a local date.
 *
 * @param day the day, possibly followed by a time which is ignored.
 * @returns the date at the start of that day.
 */
export function parseLocalDay(day: string) {
  const [year, month, date] = day.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, date);
}

/**
 * Formats a date value as long dates, with an arrow between the start and the
 * end of a range.
 *
 * @param value the date value.
 * @param locale the locale to format in.
 * @returns the text to display, empty when the value has no start.
 */
export function formatDateValue(
  value: DatabaseDateValue,
  locale: Locale | undefined
): string {
  const start = value.start.slice(0, 10);
  if (!start) {
    return "";
  }
  const end = value.end?.slice(0, 10) ?? start;
  return [start, ...(end !== start ? [end] : [])]
    .map((day) => format(parseLocalDay(day), "PP", { locale }))
    .join(" → ");
}
