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
};

const pageSize = 100;

/**
 * Loads the rows of a database that match a query a page of 100 at a time,
 * for the views that list rows and have a "Load more" button.
 *
 * @param databaseId the database to load rows of.
 * @param query the filters and sorts rows must match.
 * @returns the ids of the rows loaded in order, whether the first page has
 * arrived, whether there are more rows to load, a function to load the next page, and one to add a row that was
 * just created at the end.
 */
export default function usePagedRows(databaseId: string, query: Query) {
  const { database } = useStores();
  const [rowIds, setRowIds] = useState<string[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const request = useRef(0);
  const search = useDatabaseSearch();
  const key = JSON.stringify(search ? { ...query, query: search } : query);
  // Results of formulas are calculated again when a formula changes.
  const formulaRevision = database.formulaRevision;
  // Rows are loaded again when documents are added to or removed from the
  // database, also by someone else.
  const structure = useStructureKey(databaseId);

  const fetchPage = useCallback(
    async (offset: number) => {
      const current = ++request.current;
      try {
        const res = await database.fetchRows(databaseId, {
          ...(JSON.parse(key) as Query),
          offset,
          limit: pageSize,
        });
        // A newer request has replaced this one, its result wins.
        if (current !== request.current) {
          return;
        }
        setRowIds((ids) => (offset === 0 ? res.ids : [...ids, ...res.ids]));
        setHasMore(res.hasMore);
      } catch (err) {
        showError(err);
      }
    },
    [database, databaseId, key]
  );

  // The first page is requested again when the database or query changes.
  useEffect(() => {
    const current = ++request.current;
    database
      .fetchRows(databaseId, {
        ...(JSON.parse(key) as Query),
        offset: 0,
        limit: pageSize,
      })
      .then((res) => {
        if (current === request.current) {
          setRowIds(res.ids);
          setHasMore(res.hasMore);
          setLoaded(true);
        }
        return undefined;
      })
      .catch(showError);
  }, [database, databaseId, key, formulaRevision, structure]);

  const loadMore = useCallback(
    () => fetchPage(rowIds.length),
    [fetchPage, rowIds]
  );

  const addRow = useCallback(
    (id: string) => setRowIds((ids) => (ids.includes(id) ? ids : [...ids, id])),
    []
  );

  return { rowIds, loaded, hasMore, loadMore, addRow };
}
