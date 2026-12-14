import { daysBetween, daysOf, monthGrid, shiftDays } from "./calendarDates";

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
