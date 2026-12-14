/** The calendar fields of a moment. */
export type ZoneParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
  /** 1 for Monday up to 7 for Sunday. */
  weekday: number;
};

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatterFor(timeZone: string): Intl.DateTimeFormat | null {
  if (formatters.has(timeZone)) {
    return formatters.get(timeZone) ?? null;
  }
  let formatter: Intl.DateTimeFormat | null = null;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    formatter = null;
  }
  if (formatters.size > 100) {
    formatters.clear();
  }
  formatters.set(timeZone, formatter);
  return formatter;
}

function weekdayOf(date: Date): number {
  return ((date.getUTCDay() + 6) % 7) + 1;
}

/**
 * Reads the calendar fields of a moment. A calendar day has no time zone, so
 * it is always read at UTC.
 *
 * @param ms the moment, in milliseconds since the epoch.
 * @param time whether the moment has a time of day.
 * @param timeZone the IANA time zone to read a moment in, UTC when unset or
 * not valid.
 * @returns the fields of the moment.
 */
export function zoneParts(
  ms: number,
  time: boolean,
  timeZone?: string
): ZoneParts {
  const date = new Date(ms);
  const utc = (): ZoneParts => ({
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    millisecond: date.getUTCMilliseconds(),
    weekday: weekdayOf(date),
  });

  const formatter = time && timeZone ? formatterFor(timeZone) : null;
  if (!formatter) {
    return utc();
  }

  const parts: Record<string, number> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") {
      parts[part.type] = Number(part.value);
    }
  }
  const { year, month, day } = parts;
  if (![year, month, day].every(Number.isFinite)) {
    return utc();
  }
  const local = new Date(Date.UTC(2000, month - 1, day));
  local.setUTCFullYear(year);
  return {
    year,
    month,
    day,
    hour: (parts.hour ?? 0) % 24,
    minute: parts.minute ?? 0,
    second: parts.second ?? 0,
    millisecond: date.getUTCMilliseconds(),
    weekday: weekdayOf(local),
  };
}

/**
 * Builds a date whose local fields are the given fields, which date-fns reads
 * to format a moment in a time zone other than the one of the machine.
 *
 * @param parts the calendar fields.
 * @returns the date.
 */
export function localDateOf(parts: ZoneParts): Date {
  const date = new Date(2000, 0, 1, 0, 0, 0, 0);
  date.setFullYear(parts.year, parts.month - 1, parts.day);
  date.setHours(parts.hour, parts.minute, parts.second, parts.millisecond);
  return date;
}

/**
 * The calendar day of a moment, as the UTC midnight that starts it.
 *
 * @param ms the moment.
 * @param timeZone the time zone to read the day in.
 * @returns the start of the day at UTC.
 */
export function dayStartOf(ms: number, timeZone?: string): number {
  const { year, month, day } = zoneParts(ms, true, timeZone);
  const date = new Date(Date.UTC(2000, month - 1, day));
  date.setUTCFullYear(year);
  return date.getTime();
}

/**
 * Adds calendar months, keeping the day of the month where the target month
 * is long enough and the last day of it otherwise.
 *
 * @param ms the moment, read at UTC.
 * @param months the number of months to add, may be negative.
 * @returns the new moment.
 */
export function addMonths(ms: number, months: number): number {
  const date = new Date(ms);
  const total = date.getUTCMonth() + months;
  const year = date.getUTCFullYear() + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const lastDay = new Date(0);
  lastDay.setUTCFullYear(year, month + 1, 0);
  date.setUTCFullYear(
    year,
    month,
    Math.min(date.getUTCDate(), lastDay.getUTCDate())
  );
  return date.getTime();
}

/**
 * The number of whole months from b to a, counted towards zero.
 *
 * @param a the later moment for a positive result.
 * @param b the moment to count from.
 * @returns the whole months between them.
 */
export function monthsBetween(a: number, b: number): number {
  const da = new Date(a);
  const db = new Date(b);
  let total =
    (da.getUTCFullYear() - db.getUTCFullYear()) * 12 +
    (da.getUTCMonth() - db.getUTCMonth());
  const rest = a - addMonths(b, total);
  if (total > 0 && rest < 0) {
    total--;
  } else if (total < 0 && rest > 0) {
    total++;
  }
  return total;
}
