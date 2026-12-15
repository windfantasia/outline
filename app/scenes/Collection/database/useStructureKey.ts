import { reaction } from "mobx";
import { useEffect, useState } from "react";
import type { NavigationNode } from "@shared/types";
import useStores from "~/hooks/useStores";

/**
 * Collects the ids of the documents of a tree.
 *
 * @param nodes the tree, undefined while it is not loaded.
 * @returns the sorted ids joined to one string, undefined while not loaded.
 */
export function structureKeyOf(nodes?: NavigationNode[]): string | undefined {
  if (!nodes) {
    return undefined;
  }
  const ids: string[] = [];
  const walk = (list: NavigationNode[]) => {
    for (const node of list) {
      ids.push(node.id);
      walk(node.children ?? []);
    }
  };
  walk(nodes);
  return ids.sort().join(",");
}

/**
 * Finds a document in a tree.
 *
 * @param nodes the tree to search.
 * @param id the id of the document.
 * @returns the node of the document, undefined if it is not in the tree.
 */
function findNode(
  nodes: NavigationNode[],
  id: string
): NavigationNode | undefined {
  for (const node of nodes) {
    if (node.id === id) {
      return node;
    }
    const found = findNode(node.children ?? [], id);
    if (found) {
      return found;
    }
  }
  return undefined;
}

/**
 * Tells when documents were added to or removed from a database, by this
 * user or, over the socket, by someone else. The views of a database load
 * their rows again when the returned key changes, so that rows appear and
 * disappear without loading the page again.
 *
 * @param databaseId the database document to watch the descendants of.
 * @returns a key that changes when the set of documents changes. It stays
 * the same when the tree is loaded for the first time.
 */
export default function useStructureKey(databaseId: string): string {
  const { collections, documents } = useStores();
  const [key, setKey] = useState("");

  useEffect(
    () =>
      reaction(
        () => {
          const collectionId = documents.get(databaseId)?.collectionId;
          const tree = collectionId
            ? collections.get(collectionId)?.documents
            : undefined;
          if (!tree) {
            return undefined;
          }
          const node = findNode(tree, databaseId);
          return node ? structureKeyOf(node.children ?? []) : undefined;
        },
        (next, previous) => {
          if (next !== undefined && previous !== undefined) {
            setKey(next);
          }
        }
      ),
    [collections, documents, databaseId]
  );

  return key;
}
