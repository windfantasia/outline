import type { NavigationNode } from "@shared/types";
import type { FlattenedTreeNode } from "@shared/utils/tree";
import type { DatabaseView } from "~/stores/DatabaseStore";

/** Prefix of the keys of view rows, which keeps them apart from document ids. */
const VIEW_KEY_PREFIX = "view:";

/** A row of the sidebar tree that shows a document. */
export interface DocumentTreeRow extends FlattenedTreeNode {
  kind: "document";
  /** Key that is unique among the rows of the tree. */
  key: string;
  /** Whether the document is a database. */
  isDatabase: boolean;
  /** Whether the document is a database that has at least one view. */
  hasViews: boolean;
}

/** A row of the sidebar tree that shows a view of a database. */
export interface ViewTreeRow {
  kind: "view";
  /** Key that is unique among the rows of the tree. */
  key: string;
  /** The view that the row links to. */
  view: DatabaseView;
  /** Id of the database that the view belongs to. */
  databaseId: string;
  /** Depth of the row in the tree. */
  depth: number;
}

/** A row of the sidebar tree. */
export type SidebarTreeRow = DocumentTreeRow | ViewTreeRow;

/** Shared so that rows without trailing ancestors keep equal props. */
const noAncestors: FlattenedTreeNode[] = [];

/**
 * Flattens the expanded part of a sidebar document tree into rows in display
 * order. The children of a database are its views, followed by the databases
 * among its descendants. The documents that are rows of the database are not
 * listed.
 *
 * @param options.nodes The nodes at the root of the tree.
 * @param options.isExpanded Returns whether the node with the given id is expanded.
 * @param options.isDatabase Returns whether the document with the given id is a database.
 * @param options.getViews Returns the views of a database in display order.
 * @param options.getChildren Returns the children to show for a node, defaults
 *   to the children of the node.
 * @param options.depth Depth of the root nodes, defaults to 0.
 * @param options.parentId Id of the document that contains the root nodes, if any.
 * @returns the visible rows in display order.
 */
export function flattenSidebarTree({
  nodes,
  isExpanded,
  isDatabase,
  getViews,
  getChildren = (node) => node.children,
  depth = 0,
  parentId,
}: {
  nodes: NavigationNode[];
  isExpanded: (nodeId: string) => boolean;
  isDatabase: (documentId: string) => boolean;
  getViews: (databaseId: string) => DatabaseView[];
  getChildren?: (node: NavigationNode) => NavigationNode[];
  depth?: number;
  parentId?: string;
}): SidebarTreeRow[] {
  const flattened: SidebarTreeRow[] = [];

  // Adds the children of a database, or the root nodes below one, which is a
  // list of views followed by its databases. Their index stays the position
  // among all children, as that is the position a drop refers to.
  const visit = (
    siblings: NavigationNode[],
    siblingDepth: number,
    parent: DocumentTreeRow | undefined,
    owner: string | undefined
  ) => {
    const ownerIsDatabase = owner !== undefined && isDatabase(owner);
    if (ownerIsDatabase) {
      for (const view of getViews(owner)) {
        flattened.push({
          kind: "view",
          key: `${VIEW_KEY_PREFIX}${view.id}`,
          view,
          databaseId: owner,
          depth: siblingDepth,
        });
      }
    }

    const visible = siblings
      .map((node, index) => ({ node, index }))
      .filter(({ node }) => !ownerIsDatabase || isDatabase(node.id));

    visible.forEach(({ node, index }, position) => {
      const nodeIsDatabase = isDatabase(node.id);
      const hasViews = nodeIsDatabase && getViews(node.id).length > 0;
      const children = getChildren(node);
      const shownChildren = nodeIsDatabase
        ? children.filter((child) => isDatabase(child.id))
        : children;
      const item: DocumentTreeRow = {
        kind: "document",
        key: node.id,
        node,
        depth: siblingDepth,
        index,
        parentId: parent ? parent.node.id : parentId,
        hasChildren: shownChildren.length > 0 || hasViews,
        isDatabase: nodeIsDatabase,
        hasViews,
        trailingAncestors:
          parent && position === visible.length - 1
            ? [parent, ...parent.trailingAncestors]
            : noAncestors,
      };
      flattened.push(item);

      if (item.hasChildren && isExpanded(node.id)) {
        visit(children, siblingDepth + 1, item, node.id);
      }
    });
  };

  visit(nodes, depth, undefined, parentId);
  return flattened;
}

/**
 * Returns the search string that opens a view of a database.
 *
 * @param viewId The id of the view.
 * @returns the search string, including the question mark.
 */
export function databaseViewSearch(viewId: string): string {
  return `?view=${encodeURIComponent(viewId)}`;
}

/**
 * Returns the value of the view parameter of a location.
 *
 * @param search The search string of the location.
 * @returns the id in the view parameter, or null when there is none.
 */
export function getViewParam(search: string): string | null {
  return new URLSearchParams(search).get("view");
}

/**
 * Returns the view that is shown for a database. That is the view in the view
 * parameter, or the first view when there is no such view.
 *
 * @param views The views of the database in display order.
 * @param viewParam The id in the view parameter of the location, if any.
 * @returns the id of the view that is shown, or undefined without views.
 */
export function getActiveViewId(
  views: DatabaseView[],
  viewParam: string | null
): string | undefined {
  const match = viewParam
    ? views.find((view) => view.id === viewParam)
    : undefined;
  return (match ?? views[0])?.id;
}

/**
 * Returns whether the row of a database document is highlighted. The row of
 * an expanded database that has views leaves that to its current view, unless
 * one of the rows of the database is open.
 *
 * @param options.isAtDatabase Whether the current location is the database.
 * @param options.isRowOpen Whether a row of the database is open.
 * @param options.isExpanded Whether the database is expanded.
 * @param options.hasViews Whether the database has views.
 * @returns true if the row is highlighted.
 */
export function isDatabaseRowActive({
  isAtDatabase,
  isRowOpen,
  isExpanded,
  hasViews,
}: {
  isAtDatabase: boolean;
  isRowOpen: boolean;
  isExpanded: boolean;
  hasViews: boolean;
}): boolean {
  if (isRowOpen) {
    return true;
  }
  return isAtDatabase && !(isExpanded && hasViews);
}

/**
 * Returns whether the row of a view is highlighted.
 *
 * @param options.isAtDatabase Whether the current location is the database.
 * @param options.views The views of the database in display order.
 * @param options.viewId The id of the view of the row.
 * @param options.search The search string of the current location.
 * @returns true if the row is highlighted.
 */
export function isViewRowActive({
  isAtDatabase,
  views,
  viewId,
  search,
}: {
  isAtDatabase: boolean;
  views: DatabaseView[];
  viewId: string;
  search: string;
}): boolean {
  return (
    isAtDatabase && getActiveViewId(views, getViewParam(search)) === viewId
  );
}
