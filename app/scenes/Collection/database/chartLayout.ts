import type { DatabaseChartGroup } from "@shared/types";
import { DatabaseNoValueGroupId, DatabaseOtherGroupId } from "@shared/types";
import { databaseChoiceColors } from "@shared/utils/databaseColors";
import { defaultChoiceColor } from "./cells/choices";

/** The id of the one group of a chart that groups nothing. */
export const allGroupId = "all";

/** The period the groups of a date property stand for. */
export type ChartDateUnit = "day" | "week" | "month" | "quarter" | "year";

/** The words the special groups of a chart are called by. */
export type ChartLabels = {
  /** The rows without a value. */
  none: string;
  /** The remaining groups that were put together. */
  other: string;
  /** The one group of a chart that is not grouped. */
  all: string;
  /** The rows with a checked checkbox. */
  yes: string;
  /** The rows with an unchecked checkbox. */
  no: string;
};

/** What the names of the groups depend on besides the group itself. */
export type ChartLabelOptions = {
  /** The words the special groups are called by. */
  labels: ChartLabels;
  /** The period of the groups when the rows are grouped by a date. */
  dateUnit?: ChartDateUnit;
  /** Whether the rows are grouped by a checkbox. */
  checkbox?: boolean;
  /** The language dates are written in, the one of the browser if unset. */
  locale?: string;
};

/** A group of a chart, ready to be drawn. */
export type ChartItem = {
  /** The id of the group. */
  id: string;
  /** The name shown for the group. */
  label: string;
  /** The color of the group as a hex value. */
  color: string;
  /** The value of the group, 0 when there is nothing to calculate. */
  value: number;
  /** Whether there was a value to calculate. */
  hasValue: boolean;
  /** The number of rows in the group. */
  count: number;
};

/** The ticks of an axis and the range they span. */
export type ChartScale = {
  /** The values of the ticks, from the lowest to the highest. */
  ticks: number[];
  /** The lowest value of the axis. */
  min: number;
  /** The highest value of the axis. */
  max: number;
};

/** The angles of a slice of a donut, in radians clockwise from the top. */
export type ChartSlice = {
  /** Where the slice starts. */
  start: number;
  /** Where the slice ends. */
  end: number;
};

const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Writes the name of a date group by the period it stands for.
 *
 * @param id the first day of the period as YYYY-MM-DD.
 * @param unit the length of the period.
 * @param locale the language to write in.
 * @returns the name, or undefined if the id is not a date.
 */
function dateLabel(
  id: string,
  unit: ChartDateUnit,
  locale?: string
): string | undefined {
  const match = datePattern.exec(id);
  if (!match) {
    return undefined;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  switch (unit) {
    case "year":
      return String(year);
    case "quarter":
      return `Q${Math.floor((month - 1) / 3) + 1} ${year}`;
    case "month":
      return new Intl.DateTimeFormat(locale, {
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }).format(date);
    default:
      return new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: "UTC",
      }).format(date);
  }
}

/**
 * Gives the name a group is shown by.
 *
 * @param group the group of the chart.
 * @param options the words of the special groups, and what the rows are
 * grouped by.
 * @returns the name of the group.
 */
export function groupLabel(
  group: DatabaseChartGroup,
  options: ChartLabelOptions
): string {
  const { labels } = options;
  switch (group.id) {
    case DatabaseNoValueGroupId:
      return labels.none;
    case DatabaseOtherGroupId:
      return labels.other;
    case allGroupId:
      return labels.all;
    default:
      break;
  }
  if (options.checkbox) {
    if (group.id === "true") {
      return labels.yes;
    }
    if (group.id === "false") {
      return labels.no;
    }
  }
  if (options.dateUnit) {
    const label = dateLabel(group.id, options.dateUnit, options.locale);
    if (label) {
      return label;
    }
  }
  return group.name || group.id;
}

/**
 * Picks the color of a group: its own color if it has one, the gray of the
 * special groups, or the next color of the palette of a database.
 *
 * @param group the group of the chart.
 * @param index the position of the group in the chart.
 * @returns the color as a hex value.
 */
export function groupColor(group: DatabaseChartGroup, index: number): string {
  if (group.color && /^#[0-9a-f]{6}$/i.test(group.color)) {
    return group.color.toLowerCase();
  }
  if (
    group.id === DatabaseNoValueGroupId ||
    group.id === DatabaseOtherGroupId
  ) {
    return defaultChoiceColor;
  }
  return databaseChoiceColors[index % databaseChoiceColors.length];
}

/**
 * Prepares the groups of a chart to be drawn, in the order the server gave.
 *
 * @param groups the groups of the chart.
 * @param options the words of the special groups, and what the rows are
 * grouped by.
 * @returns the groups with their names and colors.
 */
export function chartItems(
  groups: DatabaseChartGroup[],
  options: ChartLabelOptions
): ChartItem[] {
  return groups.map((group, index) => ({
    id: group.id,
    label: groupLabel(group, options),
    color: groupColor(group, index),
    value: group.value ?? 0,
    hasValue: group.value !== null,
    count: group.count,
  }));
}

/**
 * Writes a value of a chart for people.
 *
 * @param value the value, null if there was nothing to calculate.
 * @param locale the language to write in.
 * @returns the value with at most two decimals, or a dash for none.
 */
export function formatChartValue(
  value: number | null,
  locale?: string
): string {
  if (value === null || !Number.isFinite(value)) {
    return "–";
  }
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
    value
  );
}

/**
 * Shortens a name that does not fit, ending it with an ellipsis.
 *
 * @param text the name.
 * @param max the most characters to keep, ellipsis included.
 * @returns the name, shortened if it was longer than max.
 */
export function truncateLabel(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) {
    return text;
  }
  return `${chars.slice(0, Math.max(1, max - 1)).join("")}…`;
}

/**
 * Chooses the ticks of an axis that starts at zero or below, a few at nice
 * steps such as 1, 2, 5 and 10 times a power of ten.
 *
 * @param min the lowest value drawn.
 * @param max the highest value drawn.
 * @param target about how many ticks to aim for.
 * @returns the ticks and the range of the axis, which holds all values.
 */
export function niceScale(min: number, max: number, target = 5): ChartScale {
  const low = Math.min(0, min);
  let high = Math.max(0, max);
  if (high === low) {
    high = low + 1;
  }
  const rough = (high - low) / Math.max(1, target);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normal = rough / magnitude;
  let factor = 10;
  if (normal <= 1) {
    factor = 1;
  } else if (normal <= 2) {
    factor = 2;
  } else if (normal <= 5) {
    factor = 5;
  }
  const step = factor * magnitude;
  const start = Math.floor(low / step) * step;
  const end = Math.ceil(high / step) * step;
  const ticks: number[] = [];
  const count = Math.round((end - start) / step);
  for (let i = 0; i <= count; i++) {
    ticks.push(Number((start + i * step).toFixed(10)));
  }
  return { ticks, min: ticks[0], max: ticks[ticks.length - 1] };
}

/**
 * Divides a circle among values. Values that are not positive get no slice.
 *
 * @param values the value of each group.
 * @returns the angles of the slices in order, empty if no value is positive.
 */
export function donutSlices(values: number[]): ChartSlice[] {
  const positive = values.map((value) => (value > 0 ? value : 0));
  const total = positive.reduce((sum, value) => sum + value, 0);
  if (total <= 0) {
    return [];
  }
  let angle = 0;
  return positive.map((value) => {
    const start = angle;
    angle += (value / total) * Math.PI * 2;
    return { start, end: angle };
  });
}

/**
 * Finds a point on a circle.
 *
 * @param cx the x of the center.
 * @param cy the y of the center.
 * @param radius the radius.
 * @param angle the angle in radians, clockwise from the top.
 * @returns the x and y of the point.
 */
export function polarPoint(
  cx: number,
  cy: number,
  radius: number,
  angle: number
): { x: number; y: number } {
  return {
    x: cx + radius * Math.sin(angle),
    y: cy - radius * Math.cos(angle),
  };
}

/**
 * Draws a slice of a donut as the path of an SVG element.
 *
 * @param cx the x of the center.
 * @param cy the y of the center.
 * @param outer the outer radius.
 * @param inner the inner radius.
 * @param slice the angles of the slice. A whole circle is drawn as a ring.
 * @returns the value of the d attribute.
 */
export function slicePath(
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  slice: ChartSlice
): string {
  const full = Math.PI * 2 - 0.0001;
  const end = Math.min(slice.end, slice.start + full);
  const large = end - slice.start > Math.PI ? 1 : 0;
  const a = polarPoint(cx, cy, outer, slice.start);
  const b = polarPoint(cx, cy, outer, end);
  const c = polarPoint(cx, cy, inner, end);
  const d = polarPoint(cx, cy, inner, slice.start);
  const f = (n: number) => Number(n.toFixed(3));
  return [
    `M ${f(a.x)} ${f(a.y)}`,
    `A ${outer} ${outer} 0 ${large} 1 ${f(b.x)} ${f(b.y)}`,
    `L ${f(c.x)} ${f(c.y)}`,
    `A ${inner} ${inner} 0 ${large} 0 ${f(d.x)} ${f(d.y)}`,
    "Z",
  ].join(" ");
}

/** A row of the table that gives the screen reader the values of a chart. */
export type ChartTableRow = {
  /** The name of the group. */
  label: string;
  /** The value written for people. */
  value: string;
  /** The number of rows in the group. */
  count: number;
};

/**
 * Prepares the table that gives the values of a chart to a screen reader.
 *
 * @param items the groups of the chart in order.
 * @param locale the language to write values in.
 * @returns a row for each group.
 */
export function chartTableRows(
  items: ChartItem[],
  locale?: string
): ChartTableRow[] {
  return items.map((item) => ({
    label: item.label,
    value: formatChartValue(item.hasValue ? item.value : null, locale),
    count: item.count,
  }));
}
