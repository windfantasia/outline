import {
  DatabaseFilterOperator,
  DatabaseRowField,
  type DatabaseFilter,
  type DatabaseFilterGroup,
  type DatabaseFilterItem,
} from "@shared/types";
import {
  DatabasePropertyHelper,
  DatabaseValidation,
} from "@shared/utils/DatabasePropertyHelper";

/** How the conditions of a list or a group are combined. */
export type FilterJoin = "and" | "or";

/**
 * Where an entry is in a tree of filters: the index in the top level list,
 * followed by the index in each group below it. An empty path is the list.
 */
export type FilterPath = number[];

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
      const filters = completeFilters(item.filters);
      if (filters.length > 0) {
        result.push({ ...item, filters });
      }
    } else if (isCompleteFilter(item)) {
      result.push(item);
    }
  }
  return result;
}

/**
 * The depth of a tree of filters, where the list itself is the first level
 * and each level of groups inside it adds one.
 *
 * @param items the filters and groups of a view.
 * @returns the number of levels.
 */
export function filterDepth(items: DatabaseFilterItem[]): number {
  return (
    1 +
    Math.max(
      0,
      ...items.map((item) =>
        DatabasePropertyHelper.isFilterGroup(item)
          ? filterDepth(item.filters)
          : 0
      )
    )
  );
}

/**
 * Counts the conditions in a tree of filters, those in groups included.
 *
 * @param items the filters and groups of a view.
 * @returns the number of conditions.
 */
export function countConditions(items: DatabaseFilterItem[]): number {
  return items.reduce(
    (count, item) =>
      count +
      (DatabasePropertyHelper.isFilterGroup(item)
        ? countConditions(item.filters)
        : 1),
    0
  );
}

/**
 * Whether another condition fits in the tree.
 *
 * @param items the filters and groups of a view.
 * @returns true when the limit on the number of conditions is not reached.
 */
export const canAddCondition = (items: DatabaseFilterItem[]) =>
  countConditions(items) < DatabaseValidation.maxConditions;

/**
 * Whether a group can be added to the list or group at a path.
 *
 * @param groupPath the path of the group to add to, empty for the list.
 * @returns true when the new group would not be nested too deep.
 */
export const canAddGroup = (groupPath: FilterPath) =>
  groupPath.length + 2 <= DatabaseValidation.maxFilterDepth;

/**
 * Whether the condition at a path can be wrapped in a group of its own.
 *
 * @param path the path of the condition.
 * @returns true when the group would not be nested too deep.
 */
export const canWrapInGroup = (path: FilterPath) =>
  path.length + 1 <= DatabaseValidation.maxFilterDepth;

/** @returns a new filter on the title that is not filled in yet. */
export const newFilter = (): DatabaseFilter => ({
  field: DatabaseRowField.Title,
  operator: DatabaseFilterOperator.Contains,
});

/**
 * Returns the entry at a path.
 *
 * @param items the filters and groups of a view.
 * @param path the path of the entry.
 * @returns the entry, or undefined when the path leads nowhere.
 */
export function getItem(
  items: DatabaseFilterItem[],
  path: FilterPath
): DatabaseFilterItem | undefined {
  const [index, ...rest] = path;
  const item = items[index];
  if (!item || rest.length === 0) {
    return item;
  }
  return DatabasePropertyHelper.isFilterGroup(item)
    ? getItem(item.filters, rest)
    : undefined;
}

/**
 * Applies a change to the list a path leads to, leaving the rest as it is.
 *
 * @param items the filters and groups of a view.
 * @param listPath the path of the group to change, empty for the list.
 * @param change returns the new content of the list or group.
 * @returns the new list.
 */
function changeList(
  items: DatabaseFilterItem[],
  listPath: FilterPath,
  change: (list: DatabaseFilterItem[]) => DatabaseFilterItem[]
): DatabaseFilterItem[] {
  if (listPath.length === 0) {
    return change(items);
  }
  const [index, ...rest] = listPath;
  return items.map((item, i) =>
    i === index && DatabasePropertyHelper.isFilterGroup(item)
      ? { ...item, filters: changeList(item.filters, rest, change) }
      : item
  );
}

/**
 * Adds a filter at the end of the list, or at the end of a group.
 *
 * @param items the filters and groups of a view.
 * @param filter the filter to add.
 * @param groupPath the path of the group to add to, the list when empty.
 * @returns the new list.
 */
export const addFilter = (
  items: DatabaseFilterItem[],
  filter: DatabaseFilter,
  groupPath: FilterPath = []
): DatabaseFilterItem[] =>
  changeList(items, groupPath, (list) => [...list, filter]);

/**
 * Adds an empty group at the end of the list, or at the end of a group.
 *
 * @param items the filters and groups of a view.
 * @param groupPath the path of the group to add to, the list when empty.
 * @returns the new list.
 */
export const addGroup = (
  items: DatabaseFilterItem[],
  groupPath: FilterPath = []
): DatabaseFilterItem[] =>
  changeList(items, groupPath, (list) => [
    ...list,
    { operator: "and", filters: [] },
  ]);

/**
 * Replaces the entry at a path.
 *
 * @param items the filters and groups of a view.
 * @param path the path of the entry.
 * @param item the replacement.
 * @returns the new list.
 */
export function updateFilter(
  items: DatabaseFilterItem[],
  path: FilterPath,
  item: DatabaseFilterItem
): DatabaseFilterItem[] {
  return changeList(items, path.slice(0, -1), (list) =>
    list.map((entry, i) => (i === path[path.length - 1] ? item : entry))
  );
}

/**
 * Removes the entry at a path, with everything in it when it is a group.
 *
 * @param items the filters and groups of a view.
 * @param path the path of the entry.
 * @returns the new list.
 */
export const removeFilter = (
  items: DatabaseFilterItem[],
  path: FilterPath
): DatabaseFilterItem[] =>
  changeList(items, path.slice(0, -1), (list) =>
    list.filter((_, i) => i !== path[path.length - 1])
  );

/**
 * Changes how the entries of a group are combined.
 *
 * @param items the filters and groups of a view.
 * @param groupPath the path of the group.
 * @param operator the new operator.
 * @returns the new list.
 */
export function setGroupOperator(
  items: DatabaseFilterItem[],
  groupPath: FilterPath,
  operator: FilterJoin
): DatabaseFilterItem[] {
  const item = getItem(items, groupPath);
  if (!item || !DatabasePropertyHelper.isFilterGroup(item)) {
    return items;
  }
  return updateFilter(items, groupPath, { ...item, operator });
}

/**
 * Replaces the condition at a path with a group that holds it.
 *
 * @param items the filters and groups of a view.
 * @param path the path of the condition.
 * @returns the new list.
 */
export function wrapInGroup(
  items: DatabaseFilterItem[],
  path: FilterPath
): DatabaseFilterItem[] {
  const item = getItem(items, path);
  if (!item || DatabasePropertyHelper.isFilterGroup(item)) {
    return items;
  }
  const group: DatabaseFilterGroup = { operator: "and", filters: [item] };
  return updateFilter(items, path, group);
}

/**
 * Views saved before the top level was fixed to "and" can combine their
 * top level with "or". Moves such a list into one "or" group, which matches
 * the same rows, so the top level can be "and" alone.
 *
 * @param items the filters and groups of a view.
 * @param operator how the top level is combined, "and" when unset.
 * @returns the tree and operator to use, the same when nothing is to change.
 */
export function normalizeTopLevel(
  items: DatabaseFilterItem[],
  operator?: FilterJoin
): { filters: DatabaseFilterItem[]; filterOperator: FilterJoin | undefined } {
  if (operator !== "or") {
    return { filters: items, filterOperator: operator };
  }
  // With a single entry the operator does not matter.
  if (items.length <= 1) {
    return { filters: items, filterOperator: undefined };
  }
  // A tree too deep to nest one more level keeps its operator.
  if (filterDepth(items) + 1 > DatabaseValidation.maxFilterDepth) {
    return { filters: items, filterOperator: operator };
  }
  return {
    filters: [{ operator: "or", filters: items }],
    filterOperator: undefined,
  };
}
