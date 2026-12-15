import {
  dateToX,
  dragToDays,
  extendRange,
  resizeDays,
  segments,
  stepPeriod,
  timelineRange,
  xToDate,
  zoomOf,
} from "./timelineScale";

describe("timelineScale", () => {
  it("positions a day by the width of a day at each zoom", () => {
    expect(dateToX("2026-12-01", "2026-12-01", "month")).toBe(0);
    expect(dateToX("2026-12-11", "2026-12-01", "month")).toBe(400);
    expect(dateToX("2026-12-11", "2026-12-01", "week")).toBe(1400);
    expect(dateToX("2027-01-01", "2026-12-01", "year")).toBe(124);
    expect(dateToX("2026-11-30", "2026-12-01", "quarter")).toBe(-14);
  });

  it("returns the day at a position", () => {
    expect(xToDate(0, "2026-12-01", "month")).toBe("2026-12-01");
    expect(xToDate(39, "2026-12-01", "month")).toBe("2026-12-01");
    expect(xToDate(40, "2026-12-01", "month")).toBe("2026-12-02");
    expect(
      xToDate(dateToX("2027-02-14", "2026-12-01", "week"), "2026-12-01", "week")
    ).toBe("2027-02-14");
  });

  it("converts a drag to days in steps of the drag unit", () => {
    expect(dragToDays(85, "month")).toBe(2);
    expect(dragToDays(-430, "week")).toBe(-3);
    expect(dragToDays(3, "month")).toBe(0);
    expect(dragToDays(-3, "month")).toBe(0);
    // A year moves a week at a time, 28 pixels each.
    expect(dragToDays(20, "year")).toBe(7);
    expect(dragToDays(50, "year")).toBe(14);
  });

  it("shows views stored with an older zoom by month", () => {
    expect(zoomOf("day")).toBe("month");
    expect(zoomOf(undefined)).toBe("month");
    expect(zoomOf("biweek")).toBe("biweek");
  });

  it("moves a day by the period in sight", () => {
    expect(stepPeriod("2026-12-15", "week", 1)).toBe("2026-12-22");
    expect(stepPeriod("2026-12-15", "biweek", -1)).toBe("2026-12-01");
    expect(stepPeriod("2027-01-31", "month", 1)).toBe("2027-02-28");
    expect(stepPeriod("2026-12-15", "quarter", -1)).toBe("2026-09-15");
    expect(stepPeriod("2026-12-15", "year", 1)).toBe("2027-12-15");
  });

  it("extends a period in whole months, and keeps one that is long enough", () => {
    const range = { start: "2026-11-01", end: "2027-02-28" };
    expect(extendRange(range, "2026-11-01", "2027-02-01")).toBe(range);
    expect(extendRange(range, "2026-09-12", "2026-12-01")).toEqual({
      start: "2026-09-01",
      end: "2027-02-28",
    });
    expect(extendRange(range, "2026-12-01", "2027-04-02")).toEqual({
      start: "2026-11-01",
      end: "2027-04-30",
    });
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
    const months = segments("2026-12-15", "2027-01-10", "month", "month");
    expect(months).toEqual([
      { day: "2026-12-15", x: 0, width: 17 * 40 },
      { day: "2027-01-01", x: 17 * 40, width: 10 * 40 },
    ]);
    const weeks = segments("2026-12-01", "2026-12-31", "week", "week");
    expect(weeks[0]).toEqual({ day: "2026-12-01", x: 0, width: 6 * 140 });
    expect(weeks[1]).toEqual({ day: "2026-12-07", x: 840, width: 980 });
    const total = weeks.reduce((sum, week) => sum + week.width, 0);
    expect(total).toBe(31 * 140);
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
