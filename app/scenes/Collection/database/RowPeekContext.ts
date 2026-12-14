import type { MouseEvent } from "react";
import { createContext, useContext } from "react";

/** What a database view can do to open a row. */
export type RowPeekContextValue = {
  /**
   * Opens a row the way the view is set to open pages: in a side panel, in a
   * window over the page, or as the page of its document.
   *
   * @param id the id of the document the row is of.
   * @param rowIds the ids of the rows in the order the view shows them, used
   * to move to the previous and next row from the peek.
   */
  openRow: (id: string, rowIds?: string[]) => void;
  /** The id of the row that is open in a peek, if any. */
  openRowId?: string;
  /** Whether a database provides the context, false outside of one. */
  available?: boolean;
  /**
   * Whether the database is shown inside a frame of a document, where links
   * to documents open in the top window.
   */
  embedded?: boolean;
};

/**
 * Opens a page of the app in the top window, from a database that is shown in
 * a frame. Only paths of this site are followed.
 *
 * @param path the path of the page to open.
 * @param newTab whether to open the page in a new tab instead.
 */
export function openInTop(path: string, newTab = false): void {
  if (!path.startsWith("/") || path.startsWith("//")) {
    return;
  }
  if (newTab) {
    window.open(path, "_blank", "noopener");
    return;
  }
  (window.top ?? window).location.assign(path);
}

/** Provides `openRow` to the views of a database. */
export const RowPeekContext = createContext<RowPeekContextValue>({
  openRow: () => undefined,
});

/**
 * Returns the function that opens a row in a peek or as a page, as the view
 * it is called from is set to open pages.
 *
 * @returns the context value of the nearest database.
 */
export function useRowPeek(): RowPeekContextValue {
  return useContext(RowPeekContext);
}

/**
 * Tells whether a click is a plain primary click, one that a link may take
 * over. Clicks with a modifier key keep the default behavior of a link, which
 * goes to the page of the document.
 *
 * @param event the click event.
 * @returns true when the click is a plain primary click.
 */
export function isPlainClick(event: MouseEvent): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}
