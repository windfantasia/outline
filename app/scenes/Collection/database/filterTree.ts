import {
  DatabaseFilterOperator,
  DatabaseRowField,
  type DatabaseFilter,
  type DatabaseFilterGroup,
  type DatabaseFilterItem,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";

/** How the conditions of a list or a group are combined. */
export type FilterJoin = "and" | "or";

/**
 * Whether a filter has everything it needs to be applied.
 *
 * @param filter the filter to check.
 * @returns true when the operator needs no value or a value is set.
 */
export const isCompleteFilter = (filter: DatabaseFilter) =>
  filter.operator === DatabaseFilterOperator.IsEmpty ||
  filter.operator === DatabaseFilterOperator.IsNotEmpty ||
  (filter.value !== undefined && filter.value !== "");

/**
 * Removes the filters that are still being filled in, and the groups left
 * with no filters, so only what can be applied is sent to the server.
 *
 * @param items the filters and groups of a view.
 * @returns the items that are complete enough to apply.
 */
export function completeFilters(
  items: DatabaseFilterItem[]
): DatabaseFilterItem[] {
  const result: DatabaseFilterItem[] = [];
  for (const item of items) {
    if (DatabasePropertyHelper.isFilterGroup(item)) {
      const filters = item.filters.filter(isCompleteFilter);
      if (filters.length > 0) {
        result.push({ ...item, filters });
      }
    } else if (isCompleteFilter(item)) {
      result.push(item);
    }
  }
  return result;
}

/** @returns a new filter on the title that is not filled in yet. */
export const newFilter = (): DatabaseFilter => ({
  field: DatabaseRowField.Title,
  operator: DatabaseFilterOperator.Contains,
});

/**
 * Adds a filter at the end of the list, or at the end of a group.
 *
 * @param items the filters and groups of a view.
 * @param filter the filter to add.
 * @param groupIndex the index of the group to add to, the list when unset.
 * @returns the new list.
 */
export function addFilter(
  items: DatabaseFilterItem[],
  filter: DatabaseFilter,
  groupIndex?: number
): DatabaseFilterItem[] {
  if (groupIndex === undefined) {
    return [...items, filter];
  }
  return mapGroup(items, groupIndex, (group) => ({
    ...group,
    filters: [...group.filters, filter],
  }));
}

/**
 * Adds an empty group at the end of the list.
 *
 * @param items the filters and groups of a view.
 * @returns the new list.
 */
export const addGroup = (items: DatabaseFilterItem[]): DatabaseFilterItem[] => [
  ...items,
  { operator: "and", filters: [] },
];

/**
 * Replaces a filter of the list, or of a group.
 *
 * @param items the filters and groups of a view.
 * @param index the index of the filter in the list, or in the group.
 * @param filter the replacement.
 * @param groupIndex the index of the group the filter is in, if any.
 * @returns the new list.
 */
export function updateFilter(
  items: DatabaseFilterItem[],
  index: number,
  filter: DatabaseFilter,
  groupIndex?: number
): DatabaseFilterItem[] {
  if (groupIndex === undefined) {
    return items.map((item, i) => (i === index ? filter : item));
  }
  return mapGroup(items, groupIndex, (group) => ({
    ...group,
    filters: group.filters.map((item, i) => (i === index ? filter : item)),
  }));
}

/**
 * Removes a filter from the list, or from a group.
 *
 * @param items the filters and groups of a view.
 * @param index the index of the filter in the list, or in the group.
 * @param groupIndex the index of the group the filter is in, if any.
 * @returns the new list.
 */
export function removeFilter(
  items: DatabaseFilterItem[],
  index: number,
  groupIndex?: number
): DatabaseFilterItem[] {
  if (groupIndex === undefined) {
    return items.filter((_, i) => i !== index);
  }
  return mapGroup(items, groupIndex, (group) => ({
    ...group,
    filters: group.filters.filter((_, i) => i !== index),
  }));
}

/**
 * Removes a group and the filters in it.
 *
 * @param items the filters and groups of a view.
 * @param groupIndex the index of the group.
 * @returns the new list.
 */
export const removeGroup = (
  items: DatabaseFilterItem[],
  groupIndex: number
): DatabaseFilterItem[] => items.filter((_, i) => i !== groupIndex);

/**
 * Changes how the filters of a group are combined.
 *
 * @param items the filters and groups of a view.
 * @param groupIndex the index of the group.
 * @param operator the new operator.
 * @returns the new list.
 */
export const setGroupOperator = (
  items: DatabaseFilterItem[],
  groupIndex: number,
  operator: FilterJoin
): DatabaseFilterItem[] =>
  mapGroup(items, groupIndex, (group) => ({ ...group, operator }));

function mapGroup(
  items: DatabaseFilterItem[],
  groupIndex: number,
  update: (group: DatabaseFilterGroup) => DatabaseFilterGroup
): DatabaseFilterItem[] {
  return items.map((item, i) =>
    i === groupIndex && DatabasePropertyHelper.isFilterGroup(item)
      ? update(item)
      : item
  );
}
