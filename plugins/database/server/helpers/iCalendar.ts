import type { DatabaseDateValue } from "@shared/types";

/** A moment of an event: a whole day, or an instant in time. */
export type ICalendarTime =
  | { kind: "date"; date: string }
  | { kind: "dateTime"; dateTime: Date };

/** An event of a calendar, with the start inclusive and the end exclusive. */
export type ICalendarEvent = {
  /** The globally unique identifier of the event. */
  uid: string;
  /** The title of the event. */
  summary: string;
  /** The address of the page of the event. */
  url?: string;
  /** When the event starts. */
  start: ICalendarTime;
  /** When the event ends, exclusive. A whole day ends on the next day. */
  end: ICalendarTime;
  /** When the information of the event was last changed. */
  stamp: Date;
};

/** The maximum length of a line of an iCalendar file, in octets. */
const maxLineOctets = 75;

const lineBreak = "\r\n";

const datePattern = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * Escapes text for a TEXT value of an iCalendar property. Control characters
 * other than line breaks are removed, line breaks become "\n".
 *
 * @param text the text to escape.
 * @returns the escaped text.
 */
export function escapeICalendarText(text: string): string {
  return (
    text
      // oxlint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .replace(/\\/g, "\\\\")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,")
      .replace(/\r\n|\r|\n/g, "\\n")
  );
}

/**
 * Folds a content line so that no line is longer than 75 octets. Each
 * continuation line starts with a space, and a line is never split inside a
 * character.
 *
 * @param line the content line, without a line break.
 * @returns the folded line, with CRLF between the parts.
 */
export function foldICalendarLine(line: string): string {
  if (Buffer.byteLength(line, "utf8") <= maxLineOctets) {
    return line;
  }

  const parts: string[] = [];
  let current = "";
  let octets = 0;
  // Continuation lines start with a space, which counts towards the limit.
  let limit = maxLineOctets;

  for (const character of line) {
    const size = Buffer.byteLength(character, "utf8");
    if (octets + size > limit) {
      parts.push(current);
      current = "";
      octets = 0;
      limit = maxLineOctets - 1;
    }
    current += character;
    octets += size;
  }
  parts.push(current);

  return parts.join(`${lineBreak} `);
}

/**
 * Formats a moment of an event as the value of a DTSTART or DTEND property,
 * including the parameter that marks a whole day.
 *
 * @param time the moment to format.
 * @returns the parameters and the value, starting with ";" or ":".
 */
function formatTime(time: ICalendarTime): string {
  if (time.kind === "date") {
    return `;VALUE=DATE:${time.date.replace(/-/g, "")}`;
  }
  return `:${formatUtc(time.dateTime)}`;
}

/**
 * Formats an instant as a UTC date with time, such as 20240102T030405Z.
 *
 * @param date the instant to format.
 * @returns the formatted instant.
 */
function formatUtc(date: Date): string {
  return date
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z")
    .replace(/[-:]/g, "");
}

/**
 * Converts the value of a date property to the start and end of an event. A
 * whole day value ends on the day after its last day, a value with a time
 * ends at its end, or at its start when it has no end.
 *
 * @param value the value of the date property.
 * @returns the start and the end, or null when the value is not a valid date.
 */
export function eventTimesOf(
  value: DatabaseDateValue
): { start: ICalendarTime; end: ICalendarTime } | null {
  if (!value.start) {
    return null;
  }

  if (value.time) {
    const start = new Date(value.start);
    if (isNaN(start.getTime())) {
      return null;
    }
    const end = value.end ? new Date(value.end) : start;
    return {
      start: { kind: "dateTime", dateTime: start },
      end: {
        kind: "dateTime",
        dateTime: isNaN(end.getTime()) || end < start ? start : end,
      },
    };
  }

  const start = parseDay(value.start);
  if (!start) {
    return null;
  }
  const last = (value.end ? parseDay(value.end) : null) ?? start;
  const end = nextDay(last < start ? start : last);
  return {
    start: { kind: "date", date: formatDay(start) },
    end: { kind: "date", date: formatDay(end) },
  };
}

/**
 * Parses a day as YYYY-MM-DD, ignoring a time that follows it.
 *
 * @param text the text to parse.
 * @returns the day at midnight UTC, or null when the text is not a day.
 */
function parseDay(text: string): Date | null {
  const match = datePattern.exec(text);
  if (!match) {
    return null;
  }
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  );
  // A day such as 2024-02-30 rolls over into the next month, it is rejected.
  return !isNaN(date.getTime()) && formatDay(date) === match[0] ? date : null;
}

/**
 * Gives the day after a day, counted in UTC so that daylight saving time in
 * the time zone of the server does not move it.
 *
 * @param date the day at midnight UTC.
 * @returns the next day at midnight UTC.
 */
function nextDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)
  );
}

/**
 * Formats a day at midnight UTC as YYYY-MM-DD.
 *
 * @param date the day to format.
 * @returns the formatted day.
 */
function formatDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Builds an iCalendar file of events, with CRLF line breaks and folded lines.
 *
 * @param options the name of the calendar and its events.
 * @returns the content of the file.
 */
export function buildICalendar(options: {
  name: string;
  events: ICalendarEvent[];
}): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Outline//Database calendar feed//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeICalendarText(options.name)}`,
  ];

  for (const event of options.events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${escapeICalendarText(event.uid)}`,
      `DTSTAMP:${formatUtc(event.stamp)}`,
      `DTSTART${formatTime(event.start)}`,
      `DTEND${formatTime(event.end)}`,
      `SUMMARY:${escapeICalendarText(event.summary)}`
    );
    if (event.url) {
      lines.push(`URL:${event.url.replace(/[\r\n]/g, "")}`);
    }
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");

  return lines.map(foldICalendarLine).join(lineBreak) + lineBreak;
}
