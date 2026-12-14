import { layoutWeek } from "./calendarLayout";

const week = [
  "2026-12-14",
  "2026-12-15",
  "2026-12-16",
  "2026-12-17",
  "2026-12-18",
  "2026-12-19",
  "2026-12-20",
];

describe("layoutWeek", () => {
  it("places a one day row in its column", () => {
    expect(layoutWeek(week, [{ id: "a", start: "2026-12-16" }])).toEqual([
      {
        id: "a",
        startColumn: 2,
        span: 1,
        lane: 0,
        continuesBefore: false,
        continuesAfter: false,
      },
    ]);
  });

  it("treats a row without an end as one day", () => {
    const [bar] = layoutWeek(week, [
      { id: "a", start: "2026-12-15", end: "2026-12-15" },
    ]);
    expect(bar.span).toBe(1);
  });

  it("places a row inside the week over its days", () => {
    const [bar] = layoutWeek(week, [
      { id: "a", start: "2026-12-15", end: "2026-12-17" },
    ]);
    expect(bar).toMatchObject({
      startColumn: 1,
      span: 3,
      continuesBefore: false,
      continuesAfter: false,
    });
  });

  it("cuts a row that started before the week", () => {
    const [bar] = layoutWeek(week, [
      { id: "a", start: "2026-12-10", end: "2026-12-15" },
    ]);
    expect(bar).toMatchObject({
      startColumn: 0,
      span: 2,
      continuesBefore: true,
      continuesAfter: false,
    });
  });

  it("cuts a row that ends after the week", () => {
    const [bar] = layoutWeek(week, [
      { id: "a", start: "2026-12-18", end: "2026-12-25" },
    ]);
    expect(bar).toMatchObject({
      startColumn: 4,
      span: 3,
      continuesBefore: false,
      continuesAfter: true,
    });
  });

  it("cuts a row that spans the whole week from both sides", () => {
    const [bar] = layoutWeek(week, [
      { id: "a", start: "2026-12-01", end: "2026-12-31" },
    ]);
    expect(bar).toMatchObject({
      startColumn: 0,
      span: 7,
      continuesBefore: true,
      continuesAfter: true,
    });
  });

  it("leaves out rows outside the week", () => {
    expect(
      layoutWeek(week, [
        { id: "a", start: "2026-12-01", end: "2026-12-13" },
        { id: "b", start: "2026-12-21" },
      ])
    ).toEqual([]);
  });

  it("stacks overlapping rows on separate lanes", () => {
    const bars = layoutWeek(week, [
      { id: "b", start: "2026-12-16", end: "2026-12-18" },
      { id: "a", start: "2026-12-14", end: "2026-12-16" },
      { id: "c", start: "2026-12-17", end: "2026-12-17" },
    ]);
    expect(bars.map((bar) => [bar.id, bar.lane])).toEqual([
      ["a", 0],
      ["c", 0],
      ["b", 1],
    ]);
  });

  it("reuses a lane once the row before it has ended", () => {
    const bars = layoutWeek(week, [
      { id: "a", start: "2026-12-14", end: "2026-12-15" },
      { id: "b", start: "2026-12-16", end: "2026-12-17" },
    ]);
    expect(bars.map((bar) => bar.lane)).toEqual([0, 0]);
  });

  it("puts the longer row first when rows start on the same day", () => {
    const bars = layoutWeek(week, [
      { id: "short", start: "2026-12-14" },
      { id: "long", start: "2026-12-14", end: "2026-12-18" },
    ]);
    expect(bars.map((bar) => [bar.id, bar.lane])).toEqual([
      ["long", 0],
      ["short", 1],
    ]);
  });
});
