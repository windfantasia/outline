/** A row of the table with the row it is a sub-item of. */
export type TreeRow = {
  id: string;
  /** The parent of the row, none for rows at the top. */
  parentId?: string | null;
};

/** A row of the table in display order, with its place in the tree. */
export type TreeEntry = {
  id: string;
  /** How many parents the row has among the rows. */
  depth: number;
  /** Whether other rows are below this one, shown or not. */
  hasChildren: boolean;
};

/**
 * Orders rows as a tree: a row is placed right below its parent when the
 * parent is one of the rows, and at the top otherwise. Rows keep the order
 * they were given in among their siblings.
 *
 * @param rows the rows to order.
 * @param collapsed the ids of the rows whose descendants are not listed.
 * @returns the rows in display order, without those below a collapsed row.
 */
export function flattenTree(
  rows: TreeRow[],
  collapsed: Set<string>
): TreeEntry[] {
  const ids = new Set(rows.map((row) => row.id));
  const children = new Map<string, string[]>();
  const roots: string[] = [];

  for (const row of rows) {
    if (row.parentId && ids.has(row.parentId) && row.parentId !== row.id) {
      const siblings = children.get(row.parentId) ?? [];
      siblings.push(row.id);
      children.set(row.parentId, siblings);
    } else {
      roots.push(row.id);
    }
  }

  const result: TreeEntry[] = [];
  const visited = new Set<string>();

  const visit = (id: string, depth: number) => {
    if (visited.has(id)) {
      return;
    }
    visited.add(id);
    const below = children.get(id) ?? [];
    result.push({ id, depth, hasChildren: below.length > 0 });
    if (!collapsed.has(id)) {
      below.forEach((childId) => visit(childId, depth + 1));
    }
  };

  roots.forEach((id) => visit(id, 0));
  return result;
}
