/** A row to place on the calendar, by the days it covers. */
export type CalendarItem = {
  id: string;
  /** The first day, formatted as YYYY-MM-DD. */
  start: string;
  /** The last day, formatted as YYYY-MM-DD. Equal to `start` when omitted. */
  end?: string;
};

/** The part of a row that falls in one week of the calendar. */
export type CalendarBar = {
  id: string;
  /** The column the bar starts in, 0 for the first day of the week. */
  startColumn: number;
  /** The number of days of the week the bar covers. */
  span: number;
  /** The line the bar is stacked on, 0 for the topmost. */
  lane: number;
  /** Whether the row started before this week. */
  continuesBefore: boolean;
  /** Whether the row ends after this week. */
  continuesAfter: boolean;
};

/**
 * Places the rows that fall in a week as bars. A row that spans several weeks
 * is cut at the week it is laid out for, and rows that overlap are stacked on
 * separate lanes, the earliest and longest first.
 *
 * @param week the days of the week in order, formatted as YYYY-MM-DD.
 * @param items the rows to place, in any order.
 * @returns the bars of the rows that fall in the week, ordered by lane and
 * then by column.
 */
export function layoutWeek(
  week: string[],
  items: CalendarItem[]
): CalendarBar[] {
  if (week.length === 0) {
    return [];
  }
  const first = week[0];
  const last = week[week.length - 1];

  const clipped = items
    .map((item) => {
      const end = item.end && item.end > item.start ? item.end : item.start;
      return { id: item.id, start: item.start, end };
    })
    .filter((item) => item.start <= last && item.end >= first)
    .sort((a, b) =>
      a.start !== b.start
        ? a.start < b.start
          ? -1
          : 1
        : a.end !== b.end
          ? a.end > b.end
            ? -1
            : 1
          : a.id < b.id
            ? -1
            : a.id > b.id
              ? 1
              : 0
    );

  // The last column each lane is occupied up to.
  const laneEnds: number[] = [];
  const bars: CalendarBar[] = [];

  for (const item of clipped) {
    const continuesBefore = item.start < first;
    const continuesAfter = item.end > last;
    const startColumn = continuesBefore ? 0 : week.indexOf(item.start);
    const endColumn = continuesAfter ? week.length - 1 : week.indexOf(item.end);

    let lane = laneEnds.findIndex((end) => end < startColumn);
    if (lane === -1) {
      lane = laneEnds.length;
    }
    laneEnds[lane] = endColumn;

    bars.push({
      id: item.id,
      startColumn,
      span: endColumn - startColumn + 1,
      lane,
      continuesBefore,
      continuesAfter,
    });
  }

  return bars.sort((a, b) =>
    a.lane !== b.lane ? a.lane - b.lane : a.startColumn - b.startColumn
  );
}
