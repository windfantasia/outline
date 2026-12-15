import { DatabaseViewType, type DatabasePropertyType } from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { visibleProperties } from "./tableColumns";

/**
 * Returns the select property a board is grouped by.
 *
 * @param properties the properties of the collection in schema order.
 * @param groupByPropertyId the saved id of the property to group by, if any.
 * @returns the saved property when it is a select, otherwise the first select
 * property, or undefined when there is none.
 */
export function boardGroupProperty<
  T extends { id: string; type: DatabasePropertyType },
>(properties: T[], groupByPropertyId?: string): T | undefined {
  const selects = properties.filter((property) =>
    DatabasePropertyHelper.isSingleChoice(property.type)
  );
  return (
    selects.find((property) => property.id === groupByPropertyId) ?? selects[0]
  );
}

/**
 * Returns the properties shown as columns of the table beside a timeline.
 *
 * @param properties the properties of the collection in schema order.
 * @param tableIds the saved ids of the properties to show, in order.
 * @returns the properties to show in the saved order, ignoring ids of deleted
 * properties, or none when no ids are saved.
 */
export function timelineTableProperties<T extends { id: string }>(
  properties: T[],
  tableIds?: string[]
): T[] {
  return tableIds ? visibleProperties(properties, tableIds) : [];
}

/**
 * Returns the properties a view shows for each row, in display order.
 *
 * A saved list of ids decides what is shown and in which order. Without one a
 * table shows every property and a board shows every property too, as a board
 * always did, while a list and a gallery show only the title.
 *
 * @param properties the properties of the collection in schema order.
 * @param type the layout of the view.
 * @param visibleIds the saved ids of the properties to show, in order.
 * @param excludeId the id of a property that is never shown, such as the
 * property a board is grouped by.
 * @returns the properties to show.
 */
export function viewProperties<T extends { id: string }>(
  properties: T[],
  type: DatabaseViewType | undefined,
  visibleIds?: string[],
  excludeId?: string
): T[] {
  const candidates = excludeId
    ? properties.filter((property) => property.id !== excludeId)
    : properties;
  if (visibleIds) {
    return visibleProperties(candidates, visibleIds);
  }
  switch (type) {
    case undefined:
    case DatabaseViewType.Table:
    case DatabaseViewType.Board:
      return candidates;
    default:
      return [];
  }
}
