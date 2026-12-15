import { useCallback, useEffect, useRef, useState } from "react";
import type { DatabaseFilterItem, DatabaseSort } from "@shared/types";
import useStores from "~/hooks/useStores";
import { showError } from "./common";
import { useDatabaseSearch } from "./DatabaseSearchContext";
import useStructureKey from "./useStructureKey";

type Query = {
  query?: string;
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
 * Loads all the rows of a database that match a query, a page at a time,
 * for the views that lay rows out by a value instead of listing them.
 *
 * @param databaseId the database to load rows of.
 * @param query the filters, sorts and period rows must match.
 * @param enabled whether to load, false while the view is not ready.
 * @returns the ids of the rows in order, whether all the rows have arrived,
 * whether the limit was reached, a
 * function to add a row that was just created, one to drop a row that was
 * deleted, and one to load the rows again.
 */
export default function useAllRows(
  databaseId: string,
  query: Query,
  enabled = true
) {
  const { database } = useStores();
  const [rowIds, setRowIds] = useState<string[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [version, setVersion] = useState(0);
  const request = useRef(0);
  const search = useDatabaseSearch();
  const key = JSON.stringify(search ? { ...query, query: search } : query);
  // Results of formulas are calculated again when a formula changes.
  const formulaRevision = database.formulaRevision;
  // Rows are loaded again when documents are added to or removed from the
  // database, also by someone else.
  const structure = useStructureKey(databaseId);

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
          const res = await database.fetchRows(databaseId, {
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
        setLoaded(true);
      } catch (err) {
        showError(err);
      }
    }

    void load();
  }, [database, databaseId, key, enabled, version, formulaRevision, structure]);

  const addRow = useCallback(
    (id: string) => setRowIds((ids) => (ids.includes(id) ? ids : [...ids, id])),
    []
  );

  const removeRow = useCallback(
    (id: string) => setRowIds((ids) => ids.filter((other) => other !== id)),
    []
  );

  const reload = useCallback(() => setVersion((value) => value + 1), []);

  return { rowIds, loaded, truncated, addRow, removeRow, reload };
}
