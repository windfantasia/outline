import {
  chartItems,
  chartTableRows,
  donutSlices,
  formatChartValue,
  groupColor,
  groupLabel,
  niceScale,
  slicePath,
  truncateLabel,
  type ChartLabels,
} from "./chartLayout";

const labels: ChartLabels = {
  none: "No value",
  other: "Other",
  all: "All",
  yes: "Checked",
  no: "Unchecked",
};

const group = (id: string, name = "", value: number | null = 1) => ({
  id,
  name,
  value,
  count: 1,
});

describe("groupLabel", () => {
  it("names the special groups", () => {
    expect(groupLabel(group("none"), { labels })).toBe("No value");
    expect(groupLabel(group("other"), { labels })).toBe("Other");
    expect(groupLabel(group("all"), { labels })).toBe("All");
  });

  it("names the groups of a checkbox", () => {
    expect(groupLabel(group("true"), { labels, checkbox: true })).toBe(
      "Checked"
    );
    expect(groupLabel(group("false"), { labels, checkbox: true })).toBe(
      "Unchecked"
    );
    expect(groupLabel(group("true", "true"), { labels })).toBe("true");
  });

  it("writes dates by their period", () => {
    const options = { labels, locale: "en-US" };
    expect(
      groupLabel(group("2026-01-01"), { ...options, dateUnit: "month" })
    ).toBe("Jan 2026");
    expect(
      groupLabel(group("2026-04-01"), { ...options, dateUnit: "quarter" })
    ).toBe("Q2 2026");
    expect(
      groupLabel(group("2026-01-01"), { ...options, dateUnit: "year" })
    ).toBe("2026");
    expect(
      groupLabel(group("2026-01-05"), { ...options, dateUnit: "week" })
    ).toBe("Jan 5, 2026");
  });

  it("keeps the name when the id is not a date", () => {
    expect(groupLabel(group("abc", "Abc"), { labels, dateUnit: "month" })).toBe(
      "Abc"
    );
  });
});

describe("groupColor", () => {
  it("uses the color of the group", () => {
    expect(groupColor({ ...group("a"), color: "#AABBCC" }, 0)).toBe("#aabbcc");
  });

  it("cycles through the palette", () => {
    expect(groupColor(group("a"), 0)).toBe(groupColor(group("b"), 7));
    expect(groupColor(group("a"), 0)).not.toBe(groupColor(group("b"), 1));
  });

  it("makes the special groups gray", () => {
    expect(groupColor(group("none"), 0)).toBe("#8a94a6");
  });
});

describe("niceScale", () => {
  it("starts at zero with round steps", () => {
    const scale = niceScale(0, 87);
    expect(scale.ticks).toEqual([0, 20, 40, 60, 80, 100]);
    expect(scale.min).toBe(0);
    expect(scale.max).toBe(100);
  });

  it("handles small values and decimals", () => {
    expect(niceScale(0, 1).ticks).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  });

  it("handles negative values", () => {
    const scale = niceScale(-30, 50);
    expect(scale.min).toBeLessThanOrEqual(-30);
    expect(scale.max).toBeGreaterThanOrEqual(50);
    expect(scale.ticks).toContain(0);
  });

  it("handles no values", () => {
    expect(niceScale(0, 0).ticks.length).toBeGreaterThan(1);
  });
});

describe("donutSlices", () => {
  it("shares the circle by value", () => {
    const slices = donutSlices([1, 3]);
    expect(slices[0].start).toBe(0);
    expect(slices[0].end).toBeCloseTo(Math.PI / 2);
    expect(slices[1].end).toBeCloseTo(Math.PI * 2);
  });

  it("gives no slice to values that are not positive", () => {
    const slices = donutSlices([0, 2, -1]);
    expect(slices[0].end).toBe(slices[0].start);
    expect(slices[2].end).toBe(slices[2].start);
  });

  it("returns nothing when no value is positive", () => {
    expect(donutSlices([0, -2])).toEqual([]);
  });
});

describe("slicePath", () => {
  it("draws a whole circle without collapsing", () => {
    const path = slicePath(50, 50, 40, 20, { start: 0, end: Math.PI * 2 });
    expect(path.startsWith("M")).toBe(true);
    expect(path).toContain("A 40 40 0 1 1");
  });
});

describe("truncateLabel", () => {
  it("shortens long names with an ellipsis", () => {
    expect(truncateLabel("abcdefghij", 5)).toBe("abcd…");
    expect(truncateLabel("abc", 5)).toBe("abc");
  });
});

describe("chartItems and chartTableRows", () => {
  it("keeps the order and writes values", () => {
    const items = chartItems(
      [group("a", "A", 1234.567), group("none", "", null)],
      { labels }
    );
    expect(items.map((item) => item.label)).toEqual(["A", "No value"]);
    expect(items[1].hasValue).toBe(false);
    expect(chartTableRows(items, "en-US")).toEqual([
      { label: "A", value: "1,234.57", count: 1 },
      { label: "No value", value: "–", count: 1 },
    ]);
  });

  it("writes a missing value as a dash", () => {
    expect(formatChartValue(null)).toBe("–");
  });
});
