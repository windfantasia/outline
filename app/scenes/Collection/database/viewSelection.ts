/**
 * Reads the id of the view from the query string of an address.
 *
 * @param search the query string of the address, such as "?view=abc".
 * @returns the id of the view, or undefined when the address has none.
 */
export function viewIdFromSearch(search: string): string | undefined {
  return new URLSearchParams(search).get("view") || undefined;
}

/**
 * Chooses the view to show. A view that does not exist, or no id, selects the
 * first view.
 *
 * @param views the views in display order.
 * @param viewId the id of the wanted view.
 * @returns the view to show, or undefined when there are no views.
 */
export function selectView<T extends { id: string }>(
  views: T[],
  viewId: string | undefined
): T | undefined {
  return views.find((item) => item.id === viewId) ?? views[0];
}

/**
 * Chooses the view to show among every view of a database. A linked view
 * belongs to an embed in a document, so it is only shown inside an embed.
 * Anywhere else an address with a linked view selects the first tab.
 *
 * @param views every view of the database in display order, linked included.
 * @param viewId the id of the wanted view.
 * @param embedded whether the database is shown inside a document.
 * @returns the view to show, or undefined when there are no views.
 */
export function selectShownView<
  T extends { id: string; config: { linked?: boolean } },
>(views: T[], viewId: string | undefined, embedded: boolean): T | undefined {
  if (embedded) {
    const linked = views.find(
      (item) => item.id === viewId && item.config.linked
    );
    if (linked) {
      return linked;
    }
  }
  return selectView(
    views.filter((item) => !item.config.linked),
    viewId
  );
}
