/** A dependency between two rows, the row `from` precedes the row `to`. */
export type Edge = { from: string; to: string };

/** The distance an arrow runs straight out of and into a bar. */
const lead = 10;

/** How far below the bars an arrow detours when both are in one row. */
const detour = 14;

/**
 * Returns the dependencies between the rows that are given. Predecessors that
 * are not among the rows are dropped.
 *
 * @param rows the rows, each with the ids of its predecessors.
 * @returns the edges, from the predecessor to the row.
 */
export function dependencyEdges(
  rows: { id: string; predecessors: string[] }[]
): Edge[] {
  const known = new Set(rows.map((row) => row.id));
  const edges: Edge[] = [];
  for (const row of rows) {
    for (const from of new Set(row.predecessors)) {
      if (known.has(from)) {
        edges.push({ from, to: row.id });
      }
    }
  }
  return edges;
}

/**
 * Tells whether adding a dependency would make the rows depend on themselves,
 * directly or through other rows.
 *
 * @param edges the existing edges.
 * @param from the row that would become the predecessor.
 * @param to the row that would become the successor.
 * @returns true when the new edge would close a cycle.
 */
export function wouldCreateCycle(
  edges: Edge[],
  from: string,
  to: string
): boolean {
  if (from === to) {
    return true;
  }
  // A cycle is closed when `from` can already be reached from `to`.
  return reachable(edges, to).has(from);
}

/**
 * Tells whether a row is planned to start before its predecessor ends.
 *
 * @param predecessorEnd the last day of the predecessor, as YYYY-MM-DD.
 * @param successorStart the first day of the successor, as YYYY-MM-DD.
 * @returns true when the successor does not start after the predecessor ends.
 */
export function isConflict(
  predecessorEnd: string,
  successorStart: string
): boolean {
  return successorStart <= predecessorEnd;
}

/**
 * Builds the path of an arrow from the right end of a predecessor bar to the
 * left end of a successor bar, made of horizontal and vertical lines. When the
 * successor is not clearly to the right, the arrow goes around the bars.
 *
 * @param from the middle of the right end of the predecessor bar.
 * @param to the middle of the left end of the successor bar.
 * @returns the value of the `d` attribute of an SVG path.
 */
export function arrowPath(
  from: { x: number; y: number },
  to: { x: number; y: number }
): string {
  if (to.x >= from.x + lead) {
    return `M ${from.x} ${from.y} H ${from.x + lead} V ${to.y} H ${to.x}`;
  }
  const middle =
    to.y === from.y ? from.y + detour : from.y + (to.y - from.y) / 2;
  return [
    `M ${from.x} ${from.y}`,
    `H ${from.x + lead}`,
    `V ${middle}`,
    `H ${to.x - lead}`,
    `V ${to.y}`,
    `H ${to.x}`,
  ].join(" ");
}

/**
 * Returns the rows that follow a row, directly or through other rows.
 *
 * @param edges the edges between the rows.
 * @param movedId the row whose successors are wanted.
 * @returns the ids of the successors, each once and without the row itself.
 */
export function successorsToShift(edges: Edge[], movedId: string): string[] {
  const found = reachable(edges, movedId);
  found.delete(movedId);
  return [...found];
}

/** Returns the rows reached by following edges from a row, in visit order. */
function reachable(edges: Edge[], start: string): Set<string> {
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    next.set(edge.from, [...(next.get(edge.from) ?? []), edge.to]);
  }
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const id = queue.shift() as string;
    for (const to of next.get(id) ?? []) {
      if (!seen.has(to)) {
        seen.add(to);
        queue.push(to);
      }
    }
  }
  return seen;
}
