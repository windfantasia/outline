import { reaction } from "mobx";
import { useEffect, useState } from "react";
import type { NavigationNode } from "@shared/types";
import useStores from "~/hooks/useStores";

/**
 * Collects the ids of the documents of a collection from its tree.
 *
 * @param nodes the tree of the collection, undefined while it is not loaded.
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
 * Tells when documents were added to or removed from a collection, by this
 * user or, over the socket, by someone else. The views of a database load
 * their rows again when the returned key changes, so that rows appear and
 * disappear without loading the page again.
 *
 * @param collectionId the collection to watch.
 * @returns a key that changes when the set of documents changes. It stays
 * the same when the tree is loaded for the first time.
 */
export default function useStructureKey(collectionId: string): string {
  const { collections } = useStores();
  const [key, setKey] = useState("");

  useEffect(
    () =>
      reaction(
        () => structureKeyOf(collections.get(collectionId)?.documents),
        (next, previous) => {
          if (next !== undefined && previous !== undefined) {
            setKey(next);
          }
        }
      ),
    [collections, collectionId]
  );

  return key;
}
