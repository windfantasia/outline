/** The key of the section of rows that have no value. */
export const noSectionKey = "none";

/**
 * The number of lines at the top of the table that are beside the scale of
 * days, and so have no line of their own below the scale.
 */
export const scaleLines = 2;

/** A row with the section it belongs to, null for rows without a value. */
export type SectionRow = {
  id: string;
  /** The choice id of the section the row is in, null when it has none. */
  section: string | null;
};

/** What the lines of a timeline are laid out from. */
export type SectionInput = {
  /** The rows in display order. */
  rows: SectionRow[];
  /**
   * The ids of the choices rows are grouped by, in order. Undefined when the
   * timeline is not grouped. Rows whose section is not listed here are placed
   * in the section without a value.
   */
  choices?: string[];
  /** The keys of the sections whose rows are hidden. */
  collapsed: ReadonlySet<string>;
  /** The keys of the sections that are left out altogether. */
  hidden?: ReadonlySet<string>;
  /**
   * The keys of the sections in the order they are shown, see
   * `orderedSectionKeys`. Undefined for the default order.
   */
  order?: string[];
  /** Whether the table of titles is shown beside the bars. */
  table: boolean;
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
  | { kind: "columns" }
  | { kind: "gap" }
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
 * Returns the keys of all the sections of a grouped timeline in the order they
 * are shown: the section without a value comes first and then the choices in
 * their order, unless an order is stored. A stored order is followed for the
 * sections it lists, the others come after them in the default order, and keys
 * of sections that no longer exist are left out.
 *
 * @param choices the ids of the choices rows are grouped by, in order.
 * @param order the stored order, by section key.
 * @returns the keys of every section, once each.
 */
export function orderedSectionKeys(
  choices: string[],
  order?: string[]
): string[] {
  const defaults = [noSectionKey, ...choices];
  const known = new Set(defaults);
  const listed = new Set<string>();
  for (const key of order ?? []) {
    if (known.has(key)) {
      listed.add(key);
    }
  }
  return [...listed, ...defaults.filter((key) => !listed.has(key))];
}

/**
 * Moves a section one place towards the start or the end of the order, past
 * the nearest section that is shown.
 *
 * @param keys the keys of every section in order.
 * @param key the section to move.
 * @param direction -1 to move it earlier, 1 to move it later.
 * @param hidden the keys of the sections that are left out, which are passed.
 * @returns a new list in the new order, or the same list when the section
 * cannot move that way.
 */
export function moveSection(
  keys: string[],
  key: string,
  direction: 1 | -1,
  hidden: ReadonlySet<string>
): string[] {
  const from = keys.indexOf(key);
  if (from < 0) {
    return keys;
  }
  let to = from + direction;
  while (to >= 0 && to < keys.length && hidden.has(keys[to])) {
    to += direction;
  }
  if (to < 0 || to >= keys.length) {
    return keys;
  }
  const next = [...keys];
  next.splice(from, 1);
  next.splice(to, 0, key);
  return next;
}

/**
 * Moves a section to the place of another one, as when it is dragged onto it.
 *
 * @param keys the keys of every section in order.
 * @param key the section to move.
 * @param target the section whose place it takes.
 * @returns a new list in the new order, or the same list when nothing moves.
 */
export function reorderSection(
  keys: string[],
  key: string,
  target: string
): string[] {
  const from = keys.indexOf(key);
  const to = keys.indexOf(target);
  if (from < 0 || to < 0 || from === to) {
    return keys;
  }
  const next = [...keys];
  next.splice(from, 1);
  next.splice(to, 0, key);
  return next;
}

/**
 * Adds a section to the hidden ones, or removes it when it is hidden.
 *
 * @param hidden the keys of the hidden sections.
 * @param key the section to hide or show.
 * @returns a new list of the keys of the hidden sections.
 */
export function toggleHidden(
  hidden: readonly string[] | undefined,
  key: string
): string[] {
  const current = hidden ?? [];
  return current.includes(key)
    ? current.filter((id) => id !== key)
    : [...current, key];
}

/**
 * Lays out the lines of a timeline. Without choices the rows follow each other
 * and a line to create a row ends them. With choices each section starts with
 * a header, followed by the names of the columns, its rows and a line to
 * create a row, unless it is collapsed, and ends with an empty line. The rows
 * without a value come first, when there are any, then the sections in the
 * order of the choices, empty or not.
 *
 * The first lines are beside the scale of days, see `scaleLines`. With a table
 * they hold the header and the columns of the first section, otherwise they
 * are empty.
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
    lines.push({ kind: "gap" }, { kind: input.table ? "columns" : "gap" });
    pushRows(input.rows);
    if (input.editable) {
      lines.push({ kind: "add", value: null });
    }
    return { lines, rowLine };
  }

  const known = new Set(input.choices);
  const sections: { key: string; value: string | null; rows: SectionRow[] }[] =
    [
      { key: noSectionKey, value: null, rows: [] },
      ...input.choices.map((id) => ({
        key: id,
        value: id as string | null,
        rows: [] as SectionRow[],
      })),
    ];
  const byKey = new Map(sections.map((section) => [section.key, section]));
  const shown = orderedSectionKeys(input.choices, input.order).flatMap(
    (key) => byKey.get(key) ?? []
  );
  for (const row of input.rows) {
    const key =
      row.section !== null && known.has(row.section)
        ? row.section
        : noSectionKey;
    byKey.get(key)?.rows.push(row);
  }

  if (!input.table) {
    lines.push({ kind: "gap" }, { kind: "gap" });
  }
  for (const section of shown) {
    if (input.hidden?.has(section.key)) {
      continue;
    }
    // Without choices the section without a value is the only one to add to.
    const optional =
      input.hideEmpty || (section.value === null && input.choices.length > 0);
    if (optional && section.rows.length === 0) {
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
    if (!collapsed) {
      if (input.table) {
        lines.push({ kind: "columns" });
      }
      pushRows(section.rows);
      if (input.editable) {
        lines.push({ kind: "add", value: section.value });
      }
    }
    lines.push({ kind: "gap" });
  }
  if (lines.length === 0) {
    lines.push({ kind: "gap" }, { kind: "columns" });
  }
  return { lines, rowLine };
}
