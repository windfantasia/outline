import {
  DatabaseFilterOperator,
  DatabaseRowField,
  type DatabaseFilter,
  type DatabaseFilterGroup,
  type DatabaseFilterItem,
} from "@shared/types";
import {
  addFilter,
  addGroup,
  canAddCondition,
  canAddGroup,
  canWrapInGroup,
  completeFilters,
  countConditions,
  filterDepth,
  getItem,
  normalizeTopLevel,
  removeFilter,
  setGroupOperator,
  updateFilter,
  wrapInGroup,
} from "./filterTree";

const filled: DatabaseFilter = {
  field: DatabaseRowField.Title,
  operator: DatabaseFilterOperator.Contains,
  value: "a",
};
const empty: DatabaseFilter = {
  field: DatabaseRowField.Title,
  operator: DatabaseFilterOperator.Contains,
};
const isEmpty: DatabaseFilter = {
  field: DatabaseRowField.Title,
  operator: DatabaseFilterOperator.IsEmpty,
};

const group = (
  operator: "and" | "or",
  filters: DatabaseFilterItem[]
): DatabaseFilterGroup => ({ operator, filters });

describe("filterTree", () => {
  it("drops filters without a value and groups left empty", () => {
    const result = completeFilters([
      filled,
      empty,
      group("or", [empty, isEmpty]),
      group("and", [empty]),
      group("and", []),
    ]);
    expect(result).toEqual([filled, group("or", [isEmpty])]);
  });

  it("drops incomplete filters in nested groups", () => {
    const result = completeFilters([
      group("and", [empty, group("or", [empty, filled]), group("or", [empty])]),
    ]);
    expect(result).toEqual([group("and", [group("or", [filled])])]);
  });

  it("adds filters and groups", () => {
    const list = addGroup([filled]);
    expect(list).toEqual([filled, group("and", [])]);
    expect(addFilter(list, empty, [1])).toEqual([
      filled,
      group("and", [empty]),
    ]);
    expect(addFilter(list, empty)).toHaveLength(3);
  });

  it("adds filters and groups to nested groups", () => {
    const list = addGroup([filled, group("and", [])], [1]);
    expect(list).toEqual([filled, group("and", [group("and", [])])]);
    expect(addFilter(list, empty, [1, 0])).toEqual([
      filled,
      group("and", [group("and", [empty])]),
    ]);
  });

  it("updates and removes filters by path", () => {
    const list = [filled, group("and", [empty, filled])];
    const updated = updateFilter(list, [1, 0], isEmpty);
    expect((updated[1] as DatabaseFilterGroup).filters[0]).toEqual(isEmpty);
    expect((list[1] as DatabaseFilterGroup).filters[0]).toEqual(empty);
    const removed = removeFilter(list, [1, 1]);
    expect((removed[1] as DatabaseFilterGroup).filters).toEqual([empty]);
    expect(removeFilter(list, [0])).toHaveLength(1);
    expect(removeFilter(list, [1])).toEqual([filled]);
  });

  it("updates and removes filters three levels down", () => {
    const list = [group("and", [filled, group("or", [empty, filled])])];
    const updated = updateFilter(list, [0, 1, 0], isEmpty);
    expect(getItem(updated, [0, 1, 0])).toEqual(isEmpty);
    expect(getItem(list, [0, 1, 0])).toEqual(empty);
    const removed = removeFilter(list, [0, 1, 1]);
    expect(getItem(removed, [0, 1])).toEqual(group("or", [empty]));
    expect(getItem(removeFilter(list, [0, 1]), [0])).toEqual(
      group("and", [filled])
    );
  });

  it("finds entries and ignores paths that lead nowhere", () => {
    const list = [filled, group("and", [empty])];
    expect(getItem(list, [1, 0])).toEqual(empty);
    expect(getItem(list, [0, 0])).toBeUndefined();
    expect(getItem(list, [2])).toBeUndefined();
    expect(updateFilter(list, [0, 0], isEmpty)).toEqual(list);
  });

  it("changes the operator of a group at any depth", () => {
    const list = [filled, group("and", [group("and", [])])];
    expect(setGroupOperator(list, [1], "or")[1]).toEqual(
      group("or", [group("and", [])])
    );
    expect(getItem(setGroupOperator(list, [1, 0], "or"), [1, 0])).toEqual(
      group("or", [])
    );
    expect(setGroupOperator(list, [0], "or")).toEqual(list);
  });

  it("wraps a condition in a group", () => {
    const list = [filled, group("and", [empty])];
    expect(wrapInGroup(list, [0])).toEqual([
      group("and", [filled]),
      group("and", [empty]),
    ]);
    expect(getItem(wrapInGroup(list, [1, 0]), [1, 0])).toEqual(
      group("and", [empty])
    );
    expect(wrapInGroup(list, [1])).toEqual(list);
  });

  it("measures depth and counts conditions", () => {
    expect(filterDepth([])).toBe(1);
    expect(filterDepth([filled])).toBe(1);
    expect(filterDepth([filled, group("and", [filled])])).toBe(2);
    expect(filterDepth([group("and", [group("or", [filled])])])).toBe(3);
    expect(
      countConditions([filled, group("and", [filled, group("or", [empty])])])
    ).toBe(3);
    expect(canAddCondition([filled])).toBe(true);
    expect(canAddCondition(Array.from({ length: 20 }, () => filled))).toBe(
      false
    );
  });

  it("allows groups down to three levels only", () => {
    // The list holds groups, the groups in it hold groups, and those only
    // conditions.
    expect(canAddGroup([])).toBe(true);
    expect(canAddGroup([0])).toBe(true);
    expect(canAddGroup([0, 0])).toBe(false);
    expect(canWrapInGroup([0])).toBe(true);
    expect(canWrapInGroup([0, 1])).toBe(true);
    expect(canWrapInGroup([0, 1, 2])).toBe(false);
  });

  it("moves a top level combined with or into one group", () => {
    expect(normalizeTopLevel([filled, empty], "or")).toEqual({
      filters: [group("or", [filled, empty])],
      filterOperator: undefined,
    });
    expect(
      normalizeTopLevel([filled, group("and", [empty])], "or").filters
    ).toEqual([group("or", [filled, group("and", [empty])])]);
  });

  it("leaves the top level alone when nothing needs to change", () => {
    expect(normalizeTopLevel([filled, empty], "and")).toEqual({
      filters: [filled, empty],
      filterOperator: "and",
    });
    expect(normalizeTopLevel([filled, empty])).toEqual({
      filters: [filled, empty],
      filterOperator: undefined,
    });
    expect(normalizeTopLevel([filled], "or")).toEqual({
      filters: [filled],
      filterOperator: undefined,
    });
    const deep = [filled, group("and", [group("or", [filled])])];
    expect(normalizeTopLevel(deep, "or")).toEqual({
      filters: deep,
      filterOperator: "or",
    });
  });
});
