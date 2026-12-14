/**
 * Whether giving a document the listed predecessors would create a circular
 * dependency. Edges point from a document to the documents it depends on. The
 * edges of the document itself are replaced by the new predecessors before
 * the graph is searched, so its current value does not matter.
 *
 * @param edges the predecessors of each document by document id, as stored.
 * @param documentId the document whose predecessors are being replaced.
 * @param predecessorIds the new predecessors of the document.
 * @returns true if the document can reach itself by following predecessors.
 */
export function createsCycle(
  edges: Map<string, string[]>,
  documentId: string,
  predecessorIds: string[]
): boolean {
  const visited = new Set<string>();
  const stack = [...predecessorIds];

  while (stack.length) {
    const current = stack.pop() as string;
    if (current === documentId) {
      return true;
    }
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);
    stack.push(...(edges.get(current) ?? []));
  }

  return false;
}
