/** The key of the section of rows that have no value. */
export const noSectionKey = "none";

/** A row with the section it belongs to, null for rows without a value. */
export type SectionRow = {
  id: string;
  /** The choice id of the section the row is in, null when it has none. */
  section: string | null;
};

/** What the lines of a timeline are laid out from. */
export type SectionInput = {
  /** The dated rows in display order. */
  rows: SectionRow[];
  /**
   * The ids of the choices rows are grouped by, in order. Undefined when the
   * timeline is not grouped. Rows whose section is not listed here are placed
   * in the section without a value.
   */
  choices?: string[];
  /** The keys of the sections whose rows are hidden. */
  collapsed: ReadonlySet<string>;
  /** Whether a line to create a row in is added. */
  editable: boolean;
  /** Whether sections without rows are left out, as when rows are filtered. */
  hideEmpty?: boolean;
};

/** One line of the timeline, as tall as a row. */
export type TimelineLine =
  | {
      kind: "header";
      /** The choice id of the section, or the key of the one without a value. */
      key: string;
      /** The choice id, null for the section without a value. */
      value: string | null;
      /** The number of rows in the section, shown or not. */
      count: number;
      collapsed: boolean;
    }
  | { kind: "row"; id: string }
  | {
      kind: "add";
      /** The choice id of the section the line is in, null when it has none. */
      value: string | null;
    };

/** The lines of a timeline and where each row is. */
export type TimelineLayout = {
  lines: TimelineLine[];
  /** The index of the line of each visible row, by row id. */
  rowLine: Map<string, number>;
};

/**
 * Lays out the lines of a timeline. Without choices the rows follow each other
 * and a line to create a row ends them. With choices each section starts with
 * a header, followed by its rows and a line to create a row, unless it is
 * collapsed. Sections follow the order of the choices, empty or not, and the
 * rows without a value come last.
 *
 * @param input the rows, the choices to group by and the collapsed sections.
 * @returns the lines in display order and the line of each visible row.
 */
export function layoutTimeline(input: SectionInput): TimelineLayout {
  const lines: TimelineLine[] = [];
  const rowLine = new Map<string, number>();

  const pushRows = (rows: SectionRow[]) => {
    for (const row of rows) {
      rowLine.set(row.id, lines.length);
      lines.push({ kind: "row", id: row.id });
    }
  };

  if (!input.choices) {
    pushRows(input.rows);
    if (input.editable) {
      lines.push({ kind: "add", value: null });
    }
    return { lines, rowLine };
  }

  const known = new Set(input.choices);
  const sections: { key: string; value: string | null; rows: SectionRow[] }[] =
    [
      ...input.choices.map((id) => ({
        key: id,
        value: id as string | null,
        rows: [] as SectionRow[],
      })),
      { key: noSectionKey, value: null, rows: [] },
    ];
  const byKey = new Map(sections.map((section) => [section.key, section]));
  for (const row of input.rows) {
    const key =
      row.section !== null && known.has(row.section)
        ? row.section
        : noSectionKey;
    byKey.get(key)?.rows.push(row);
  }

  for (const section of sections) {
    if (input.hideEmpty && section.rows.length === 0) {
      continue;
    }
    const collapsed = input.collapsed.has(section.key);
    lines.push({
      kind: "header",
      key: section.key,
      value: section.value,
      count: section.rows.length,
      collapsed,
    });
    if (collapsed) {
      continue;
    }
    pushRows(section.rows);
    if (input.editable) {
      lines.push({ kind: "add", value: section.value });
    }
  }
  return { lines, rowLine };
}
