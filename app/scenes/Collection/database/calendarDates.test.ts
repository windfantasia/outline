import {
  daysBetween,
  daysOf,
  monthGrid,
  resizeRange,
  shiftDays,
  weekGrid,
} from "./calendarDates";

describe("calendarDates", () => {
  it("lays a month out as whole weeks starting on Monday", () => {
    const grid = monthGrid(new Date(2026, 11, 14));
    expect(grid[0]).toBe("2026-11-30");
    expect(grid[grid.length - 1]).toBe("2027-01-03");
    expect(grid).toHaveLength(35);
  });

  it("covers six weeks when a month needs them", () => {
    const grid = monthGrid(new Date(2026, 7, 1));
    expect(grid[0]).toBe("2026-07-27");
    expect(grid[grid.length - 1]).toBe("2026-09-06");
    expect(grid).toHaveLength(42);
  });

  it("returns the days a value covers", () => {
    expect(daysOf({ start: "2026-12-15", end: "2026-12-17" })).toEqual({
      start: "2026-12-15",
      end: "2026-12-17",
    });
    expect(daysOf({ start: "2026-12-15" })).toEqual({
      start: "2026-12-15",
      end: "2026-12-15",
    });
  });

  it("moves a range and keeps its length", () => {
    expect(shiftDays({ start: "2026-12-30", end: "2027-01-01" }, 3)).toEqual({
      start: "2027-01-02",
      end: "2027-01-04",
    });
    expect(shiftDays({ start: "2026-03-01" }, -1)).toEqual({
      start: "2026-02-28",
      end: undefined,
    });
  });

  it("moves a value with a time and keeps the time of day", () => {
    const moved = shiftDays(
      { start: "2026-12-15T09:30:00.000Z", time: true },
      2
    );
    expect(moved.start).toBe("2026-12-17T09:30:00.000Z");
    expect(moved.time).toBe(true);
  });

  it("counts days between two days", () => {
    expect(daysBetween("2026-12-15", "2026-12-21")).toBe(6);
    expect(daysBetween("2026-12-15", "2026-12-01")).toBe(-14);
  });
});

describe("calendarDates resizing", () => {
  it("lays a week out starting on Monday", () => {
    const week = weekGrid(new Date(2026, 11, 17));
    expect(week[0]).toBe("2026-12-14");
    expect(week[6]).toBe("2026-12-20");
    expect(week).toHaveLength(7);
  });

  it("moves the end of a range", () => {
    expect(
      resizeRange(
        { start: "2026-12-15", end: "2026-12-16" },
        "end",
        "2026-12-19"
      )
    ).toEqual({ start: "2026-12-15", end: "2026-12-19" });
  });

  it("gives a value without an end one when its end moves", () => {
    expect(resizeRange({ start: "2026-12-15" }, "end", "2026-12-17")).toEqual({
      start: "2026-12-15",
      end: "2026-12-17",
    });
  });

  it("keeps the end when the start moves", () => {
    expect(resizeRange({ start: "2026-12-15" }, "start", "2026-12-13")).toEqual(
      { start: "2026-12-13", end: "2026-12-15" }
    );
  });

  it("does not move the start past the end", () => {
    expect(
      resizeRange(
        { start: "2026-12-15", end: "2026-12-16" },
        "start",
        "2026-12-20"
      )
    ).toEqual({ start: "2026-12-16", end: "2026-12-16" });
  });

  it("does not move the end before the start", () => {
    expect(
      resizeRange(
        { start: "2026-12-15", end: "2026-12-16" },
        "end",
        "2026-12-10"
      )
    ).toEqual({ start: "2026-12-15", end: "2026-12-15" });
  });
});
