import {
  buildICalendar,
  escapeICalendarText,
  eventTimesOf,
  foldICalendarLine,
} from "./iCalendar";

describe("escapeICalendarText", () => {
  it("should escape backslashes, semicolons, commas and line breaks", () => {
    expect(escapeICalendarText("a\\b;c,d\ne\r\nf")).toEqual(
      "a\\\\b\\;c\\,d\\ne\\nf"
    );
  });

  it("should remove control characters", () => {
    expect(escapeICalendarText("a\u0000b\u0007c\td")).toEqual("abc\td");
  });
});

describe("foldICalendarLine", () => {
  it("should keep a short line", () => {
    expect(foldICalendarLine("SUMMARY:short")).toEqual("SUMMARY:short");
  });

  it("should fold a long line at 75 octets", () => {
    const line = `SUMMARY:${"a".repeat(200)}`;
    const parts = foldICalendarLine(line).split("\r\n");

    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0]).toHaveLength(75);
    for (const part of parts.slice(1)) {
      expect(part.startsWith(" ")).toBe(true);
      expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(75);
    }
    expect(parts.map((part, i) => (i ? part.slice(1) : part)).join("")).toEqual(
      line
    );
  });

  it("should not split a multibyte character", () => {
    const line = `SUMMARY:${"한글".repeat(40)}😀끝`;
    const parts = foldICalendarLine(line).split("\r\n");

    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(75);
      // A split inside a character would leave a replacement character.
      expect(Buffer.from(part, "utf8").toString("utf8").includes("�")).toBe(
        false
      );
      expect(part.includes("�")).toBe(false);
    }
    expect(parts.map((part, i) => (i ? part.slice(1) : part)).join("")).toEqual(
      line
    );
  });
});

describe("eventTimesOf", () => {
  it("should end a whole day on the next day", () => {
    expect(eventTimesOf({ start: "2024-01-31", time: false })).toEqual({
      start: { kind: "date", date: "2024-01-31" },
      end: { kind: "date", date: "2024-02-01" },
    });
  });

  it("should end a range of days on the day after its last day", () => {
    expect(
      eventTimesOf({ start: "2024-12-30", end: "2024-12-31", time: false })
    ).toEqual({
      start: { kind: "date", date: "2024-12-30" },
      end: { kind: "date", date: "2025-01-01" },
    });
  });

  it("should end a value with a time at its start when it has no end", () => {
    const times = eventTimesOf({
      start: "2024-03-10T09:30:00+09:00",
      time: true,
    });

    expect(times).toEqual({
      start: { kind: "dateTime", dateTime: new Date("2024-03-10T00:30:00Z") },
      end: { kind: "dateTime", dateTime: new Date("2024-03-10T00:30:00Z") },
    });
  });

  it("should give null for a value that is not a date", () => {
    expect(eventTimesOf({ start: "soon", time: false })).toBeNull();
    expect(eventTimesOf({ start: "2024-02-30", time: false })).toBeNull();
    expect(eventTimesOf({ start: "soon", time: true })).toBeNull();
  });
});

describe("buildICalendar", () => {
  it("should build a calendar with CRLF line breaks", () => {
    const calendar = buildICalendar({
      name: "Plans, 2024",
      events: [
        {
          uid: "row@example.com",
          summary: "Launch; review, ship",
          url: "https://example.com/doc/launch-abc",
          start: { kind: "date", date: "2024-01-02" },
          end: { kind: "date", date: "2024-01-03" },
          stamp: new Date("2024-01-01T10:20:30.456Z"),
        },
        {
          uid: "other@example.com",
          summary: "Call",
          start: {
            kind: "dateTime",
            dateTime: new Date("2024-01-05T01:02:03+09:00"),
          },
          end: {
            kind: "dateTime",
            dateTime: new Date("2024-01-05T02:02:03+09:00"),
          },
          stamp: new Date("2024-01-01T00:00:00Z"),
        },
      ],
    });

    expect(calendar.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(calendar.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    const lines = calendar.split("\r\n");
    expect(lines).toContain("X-WR-CALNAME:Plans\\, 2024");
    expect(lines).toContain("SUMMARY:Launch\\; review\\, ship");
    expect(lines).toContain("DTSTART;VALUE=DATE:20240102");
    expect(lines).toContain("DTEND;VALUE=DATE:20240103");
    expect(lines).toContain("DTSTAMP:20240101T102030Z");
    expect(lines).toContain("DTSTART:20240104T160203Z");
    expect(lines).toContain("DTEND:20240104T170203Z");
    expect(lines).toContain("URL:https://example.com/doc/launch-abc");
    expect(lines).toContain("UID:row@example.com");
  });
});
