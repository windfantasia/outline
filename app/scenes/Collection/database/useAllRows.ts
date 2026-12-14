import { useCallback, useEffect, useRef, useState } from "react";
import type { DatabaseFilterItem, DatabaseSort } from "@shared/types";
import useStores from "~/hooks/useStores";
import { showError } from "./common";
import useStructureKey from "./useStructureKey";

type Query = {
  filters: DatabaseFilterItem[];
  filterOperator?: "and" | "or";
  sorts: DatabaseSort[];
  datePropertyId?: string;
  range?: { start: string; end: string };
  withoutDate?: boolean;
};

const pageSize = 100;

/** Views that show every row at once stop loading at this many rows. */
export const maxRows = 1000;

/**
 * Loads all the rows of a collection that match a query, a page at a time,
 * for the views that lay rows out by a value instead of listing them.
 *
 * @param collectionId the collection to load rows of.
 * @param query the filters, sorts and period rows must match.
 * @param enabled whether to load, false while the view is not ready.
 * @returns the ids of the rows in order, whether the limit was reached, a
 * function to add a row that was just created, one to drop a row that was
 * deleted, and one to load the rows again.
 */
export default function useAllRows(
  collectionId: string,
  query: Query,
  enabled = true
) {
  const { database } = useStores();
  const [rowIds, setRowIds] = useState<string[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [version, setVersion] = useState(0);
  const request = useRef(0);
  const key = JSON.stringify(query);
  // Results of formulas are calculated again when a formula changes.
  const formulaRevision = database.formulaRevision;
  // Rows are loaded again when documents are added to or removed from the
  // collection, also by someone else.
  const structure = useStructureKey(collectionId);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const current = ++request.current;

    async function load() {
      const ids: string[] = [];
      let hasMore = true;
      try {
        while (hasMore && ids.length < maxRows) {
          const res = await database.fetchRows(collectionId, {
            ...(JSON.parse(key) as Query),
            offset: ids.length,
            limit: pageSize,
          });
          // A newer query has replaced this one, its result wins.
          if (current !== request.current) {
            return;
          }
          ids.push(...res.ids);
          hasMore = res.hasMore;
          setRowIds([...ids]);
        }
        setTruncated(hasMore);
      } catch (err) {
        showError(err);
      }
    }

    void load();
  }, [
    database,
    collectionId,
    key,
    enabled,
    version,
    formulaRevision,
    structure,
  ]);

  const addRow = useCallback(
    (id: string) => setRowIds((ids) => (ids.includes(id) ? ids : [...ids, id])),
    []
  );

  const removeRow = useCallback(
    (id: string) => setRowIds((ids) => ids.filter((other) => other !== id)),
    []
  );

  const reload = useCallback(() => setVersion((value) => value + 1), []);

  return { rowIds, truncated, addRow, removeRow, reload };
}
