import { useActiveSidebarContext } from "~/hooks/useActiveSidebarContext";
import { useComputed } from "~/hooks/useComputed";
import useStores from "~/hooks/useStores";
import type { SidebarContextType } from "../components/SidebarContext";
import { isActiveSidebarContext } from "../components/SidebarContext";

/** What a sidebar row needs to know when its document may be a database. */
export interface DatabaseRowState {
  /** Whether the document is a database. */
  isDatabase: boolean;
  /** Whether the database has at least one view, not counting linked views. */
  hasViews: boolean;
  /**
   * Whether a document that is a row of the database is open. Those documents
   * are not listed in the sidebar, so the database is highlighted instead.
   */
  isRowOpen: boolean;
}

/**
 * Reads the database state of the document of a sidebar row.
 *
 * @param documentId The id of the document of the row.
 * @param sidebarContext The sidebar context that the row is shown in.
 * @returns whether the document is a database, has views and has a row open.
 */
export function useDatabaseRowState(
  documentId: string,
  sidebarContext: SidebarContextType
): DatabaseRowState {
  const { database, documents } = useStores();
  const activeSidebarContext = useActiveSidebarContext();

  // A database is told apart from other documents by its icon, unless it was
  // given one of its own.
  const isDatabase = useComputed(
    () => database.isDatabase(documentId),
    [database, documentId]
  );
  const hasViews = useComputed(
    () => database.viewsFor(documentId).length > 0,
    [database, documentId]
  );
  const isRowOpen = useComputed(
    () =>
      isDatabase &&
      isActiveSidebarContext(sidebarContext, activeSidebarContext) &&
      database.databaseIdFor(documents.active?.id ?? "") === documentId,
    [
      database,
      documents,
      documentId,
      isDatabase,
      sidebarContext,
      activeSidebarContext,
    ]
  );

  return { isDatabase, hasViews, isRowOpen };
}
