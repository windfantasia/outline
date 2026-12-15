import {
  DatabaseNoValueGroupId,
  type DatabaseBoardConfig,
  type DatabasePropertyChoice,
} from "@shared/types";

/** A group of the board: a choice of the property, or rows without a value. */
export interface BoardGroup {
  /** The id of the choice, or the id of the group of rows without a value. */
  id: string;
  name: string;
  color: string;
}

/** A row with the groups it belongs to. */
export interface BoardRow {
  id: string;
  /** The id of its column. */
  column: string;
  /** The id of its sub group, undefined when the board has none. */
  section?: string;
}

/** A column of the layout. */
export interface BoardColumnLayout extends BoardGroup {
  /** Whether the column is shown as a narrow strip. */
  collapsed: boolean;
  /** The number of rows in the column, over all sub groups. */
  count: number;
}

/** A sub group of the layout, with the rows of each column in it. */
export interface BoardSectionLayout extends BoardGroup {
  /** Whether the sub group has a header, false for the one of a board without sub groups. */
  header: boolean;
  /** Whether the sub group is collapsed. */
  collapsed: boolean;
  /** The number of rows in the sub group. */
  count: number;
  /** The row ids of each column, by column id. */
  cards: Record<string, string[]>;
}

/** The arrangement of a board. */
export interface BoardLayout {
  /** The columns that are shown, in order. */
  columns: BoardColumnLayout[];
  /** The columns the user hid, with their number of rows. */
  hidden: BoardColumnLayout[];
  /** The sub groups, a single one without a header when the board has none. */
  sections: BoardSectionLayout[];
}

/** The id of the sub group of a board that has none. */
export const singleSectionId = "";

const separator = "::";

/** The color of the group of rows without a value. */
const noValueColor = "#8a94a6";

/**
 * Builds the groups of a property: one for rows without a value, then one for
 * each choice.
 *
 * @param choices the choices of the property.
 * @param noValueName the name of the group of rows without a value.
 * @returns the groups, in order.
 */
export function boardGroups(
  choices: DatabasePropertyChoice[],
  noValueName: string
): BoardGroup[] {
  return [
    { id: DatabaseNoValueGroupId, name: noValueName, color: noValueColor },
    ...choices.map((choice) => ({
      id: choice.id,
      name: choice.name,
      color: choice.color ?? noValueColor,
    })),
  ];
}

/**
 * Tells the group a value belongs to.
 *
 * @param value the value of the property.
 * @param known the ids of the choices of the property.
 * @returns the id of the choice, or the id of the group without a value.
 */
export function groupIdOf(value: unknown, known: ReadonlySet<string>): string {
  return typeof value === "string" && known.has(value)
    ? value
    : DatabaseNoValueGroupId;
}

/**
 * Builds the id of the place on the board where a card can be dropped.
 *
 * @param sectionId the id of the sub group, singleSectionId when there is none.
 * @param columnId the id of the column.
 * @returns the id.
 */
export function cellId(sectionId: string, columnId: string): string {
  return `${sectionId}${separator}${columnId}`;
}

/**
 * Splits the id of a place on the board.
 *
 * @param id the id made by cellId.
 * @returns the ids of the sub group and the column.
 */
export function parseCellId(id: string): { section: string; column: string } {
  const at = id.indexOf(separator);
  return at < 0
    ? { section: singleSectionId, column: id }
    : {
        section: id.slice(0, at),
        column: id.slice(at + separator.length),
      };
}

/**
 * Returns a list with an id added or removed.
 *
 * @param list the ids, possibly unset.
 * @param id the id to toggle.
 * @param present whether the id should be in the list.
 * @returns a new list.
 */
export function withId(
  list: string[] | undefined,
  id: string,
  present: boolean
): string[] {
  const others = (list ?? []).filter((item) => item !== id);
  return present ? [...others, id] : others;
}

/**
 * Arranges the rows of a board into columns and sub groups, leaving out the
 * columns that are hidden or empty as the settings say.
 *
 * @param columns all groups of the grouping property.
 * @param sections all groups of the sub grouping property, undefined when the
 * board has none.
 * @param rows the rows with their groups, in display order.
 * @param config the settings of the board.
 * @returns the layout.
 */
export function boardLayout(
  columns: BoardGroup[],
  sections: BoardGroup[] | undefined,
  rows: BoardRow[],
  config: DatabaseBoardConfig | undefined
): BoardLayout {
  const hiddenIds = new Set(config?.hiddenGroupIds);
  const collapsedIds = new Set(config?.collapsedGroupIds);
  const collapsedSectionIds = new Set(config?.collapsedSubGroupIds);
  const counts = new Map<string, number>();
  const sectionCounts = new Map<string, number>();
  const cards = new Map<string, string[]>();
  for (const row of rows) {
    const section = row.section ?? singleSectionId;
    const key = cellId(section, row.column);
    cards.set(key, [...(cards.get(key) ?? []), row.id]);
    counts.set(row.column, (counts.get(row.column) ?? 0) + 1);
    sectionCounts.set(section, (sectionCounts.get(section) ?? 0) + 1);
  }

  const all: BoardColumnLayout[] = columns.map((column) => ({
    ...column,
    collapsed: collapsedIds.has(column.id),
    count: counts.get(column.id) ?? 0,
  }));
  const hidden = all.filter((column) => hiddenIds.has(column.id));
  const shown = all.filter(
    (column) =>
      !hiddenIds.has(column.id) && !(config?.hideEmptyGroups && !column.count)
  );

  const sectionGroups = sections ?? [
    { id: singleSectionId, name: "", color: noValueColor },
  ];
  const layouts = sectionGroups
    .map((group): BoardSectionLayout => ({
      ...group,
      header: !!sections,
      collapsed: !!sections && collapsedSectionIds.has(group.id),
      count: sectionCounts.get(group.id) ?? 0,
      cards: Object.fromEntries(
        shown.map((column) => [
          column.id,
          cards.get(cellId(group.id, column.id)) ?? [],
        ])
      ),
    }))
    .filter(
      (section) => !(sections && config?.hideEmptyGroups && !section.count)
    );

  return { columns: shown, hidden, sections: layouts };
}
