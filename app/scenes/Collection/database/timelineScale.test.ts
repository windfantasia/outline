import {
  applyDelta,
  dateToX,
  dragDelta,
  dragToDays,
  dragToMinutes,
  dragToValue,
  extendRange,
  resizeDays,
  resizeMinutes,
  scaleUnits,
  segments,
  shiftMinutes,
  spanOf,
  stepDelta,
  stepPeriod,
  timelineRange,
  xToDate,
  zoomOf,
  zooms,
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

  it("reads the stored zoom, with day as month and hours as the new unit", () => {
    expect(zoomOf("day")).toBe("month");
    expect(zoomOf("hours")).toBe("hours");
    expect(zooms[0]).toBe("hours");
    expect(scaleUnits.hours).toEqual(["day", "hour"]);
  });

  it("gives a day 24 hour cells at the hours zoom", () => {
    const hours = segments("2026-12-01", "2026-12-02", "hours", "hour");
    expect(hours).toHaveLength(48);
    expect(hours[1]).toEqual({ day: "2026-12-01", hour: 1, x: 40, width: 40 });
    expect(hours[24]).toEqual({
      day: "2026-12-02",
      hour: 0,
      x: 960,
      width: 40,
    });
    expect(stepPeriod("2026-12-15", "hours", 1)).toBe("2026-12-16");
  });

  it("places a value with a time at its moments and one without over the whole day", () => {
    const local = (hour: number, minute = 0) =>
      new Date(2026, 11, 3, hour, minute).toISOString();
    const timed = { start: local(9), end: local(10, 30), time: true };
    // The origin is two days before, so the day starts at 2 * 960.
    expect(spanOf(timed, "2026-12-01", "hours")).toEqual({
      left: 1920 + 9 * 40,
      width: 60,
    });
    // Without the hours zoom, or without a time, the value covers its days.
    expect(spanOf(timed, "2026-12-01", "month")).toEqual({
      left: 80,
      width: 40,
    });
    expect(
      spanOf({ start: "2026-12-03", end: "2026-12-04" }, "2026-12-01", "hours")
    ).toEqual({ left: 1920, width: 1920 });
  });

  it("snaps a drag at the hours zoom to a quarter of an hour", () => {
    // A quarter of an hour is 10 pixels.
    expect(dragToMinutes(10, "hours")).toBe(15);
    expect(dragToMinutes(14, "hours")).toBe(15);
    expect(dragToMinutes(-24, "hours")).toBe(-30);
    expect(dragToMinutes(4, "hours")).toBe(0);
    expect(dragToMinutes(-4, "hours")).toBe(0);
    const timed = { start: "2026-12-03T09:00:00.000Z", time: true };
    expect(dragDelta(40, "hours", timed)).toEqual({ days: 0, minutes: 60 });
    // A value without a time only moves by days.
    expect(dragDelta(1000, "hours", { start: "2026-12-03" })).toEqual({
      days: 1,
      minutes: 0,
    });
    expect(dragDelta(400, "hours", { start: "2026-12-03" })).toEqual({
      days: 0,
      minutes: 0,
    });
    expect(stepDelta(1, "hours", timed)).toEqual({ days: 0, minutes: 15 });
    expect(stepDelta(-1, "hours", { start: "2026-12-03" })).toEqual({
      days: -1,
      minutes: 0,
    });
  });

  it("moves and resizes by minutes without passing the other end", () => {
    const value = {
      start: "2026-12-03T09:00:00.000Z",
      end: "2026-12-03T10:00:00.000Z",
      time: true,
    };
    expect(shiftMinutes(value, 30)).toEqual({
      start: "2026-12-03T09:30:00.000Z",
      end: "2026-12-03T10:30:00.000Z",
      time: true,
    });
    expect(resizeMinutes(value, "end", -90)).toEqual({
      ...value,
      end: "2026-12-03T09:00:00.000Z",
    });
    expect(resizeMinutes(value, "start", 15)).toEqual({
      ...value,
      start: "2026-12-03T09:15:00.000Z",
    });
    const day = { start: "2026-12-03" };
    expect(shiftMinutes(day, 15)).toBe(day);
    expect(applyDelta(day, "move", { days: 1, minutes: 0 })).toEqual({
      start: "2026-12-04",
      end: undefined,
    });
    expect(applyDelta(value, "move", { days: 0, minutes: 0 })).toBe(value);
  });

  it("draws a value from a drag, with a time only when it has one", () => {
    const timed = dragToValue(95, 112, "2026-12-01", "hours", true);
    expect(timed.time).toBe(true);
    expect(new Date(timed.start).getHours()).toBe(2);
    expect(new Date(timed.start).getMinutes()).toBe(15);
    expect(new Date(timed.end ?? "").getHours()).toBe(3);
    const press = dragToValue(100, 100, "2026-12-01", "hours", true);
    expect(
      new Date(press.end ?? "").getTime() - new Date(press.start).getTime()
    ).toBe(15 * 60000);
    expect(dragToValue(1000, 1000, "2026-12-01", "hours", false)).toEqual({
      start: "2026-12-02",
      end: "2026-12-02",
      time: false,
    });
  });
});
