import {
  dateToX,
  dragToDays,
  resizeDays,
  segments,
  timelineRange,
  xToDate,
} from "./timelineScale";

describe("timelineScale", () => {
  it("positions a day by the width of a day at each zoom", () => {
    expect(dateToX("2026-12-01", "2026-12-01", "day")).toBe(0);
    expect(dateToX("2026-12-11", "2026-12-01", "day")).toBe(480);
    expect(dateToX("2026-12-11", "2026-12-01", "week")).toBe(200);
    expect(dateToX("2027-01-01", "2026-12-01", "month")).toBe(186);
    expect(dateToX("2026-11-30", "2026-12-01", "quarter")).toBe(-2);
  });

  it("returns the day at a position", () => {
    expect(xToDate(0, "2026-12-01", "day")).toBe("2026-12-01");
    expect(xToDate(47, "2026-12-01", "day")).toBe("2026-12-01");
    expect(xToDate(48, "2026-12-01", "day")).toBe("2026-12-02");
    expect(
      xToDate(dateToX("2027-02-14", "2026-12-01", "week"), "2026-12-01", "week")
    ).toBe("2027-02-14");
  });

  it("converts a drag to days in steps of the drag unit", () => {
    expect(dragToDays(100, "day")).toBe(2);
    expect(dragToDays(-70, "week")).toBe(-3);
    expect(dragToDays(3, "day")).toBe(0);
    expect(dragToDays(-3, "day")).toBe(0);
    // A quarter moves a week at a time, 14 pixels each.
    expect(dragToDays(20, "quarter")).toBe(7);
    expect(dragToDays(30, "quarter")).toBe(14);
  });

  it("covers the rows and today with whole months around them", () => {
    expect(
      timelineRange(
        [{ start: "2026-12-15", end: "2026-12-17" }, { start: "2027-02-03" }],
        "2026-12-14"
      )
    ).toEqual({ start: "2026-11-01", end: "2027-04-30" });
    expect(timelineRange([], "2026-12-14")).toEqual({
      start: "2026-11-01",
      end: "2027-02-28",
    });
  });

  it("splits the period into segments cut to its ends", () => {
    const months = segments("2026-12-15", "2027-01-10", "day", "month");
    expect(months).toEqual([
      { day: "2026-12-15", x: 0, width: 17 * 48 },
      { day: "2027-01-01", x: 17 * 48, width: 10 * 48 },
    ]);
    const weeks = segments("2026-12-01", "2026-12-31", "week", "week");
    expect(weeks[0]).toEqual({ day: "2026-12-01", x: 0, width: 6 * 20 });
    expect(weeks[1]).toEqual({ day: "2026-12-07", x: 120, width: 140 });
    const total = weeks.reduce((sum, week) => sum + week.width, 0);
    expect(total).toBe(31 * 20);
  });

  it("changes one end and does not let it pass the other", () => {
    const value = { start: "2026-12-15", end: "2026-12-17" };
    expect(resizeDays(value, "end", 3)).toEqual({
      start: "2026-12-15",
      end: "2026-12-20",
    });
    expect(resizeDays(value, "end", -5)).toEqual({
      start: "2026-12-15",
      end: "2026-12-15",
    });
    expect(resizeDays(value, "start", -2)).toEqual({
      start: "2026-12-13",
      end: "2026-12-17",
    });
    expect(resizeDays(value, "start", 9)).toEqual({
      start: "2026-12-17",
      end: "2026-12-17",
    });
    expect(resizeDays({ start: "2026-12-15" }, "end", 2)).toEqual({
      start: "2026-12-15",
      end: "2026-12-17",
    });
  });
});
