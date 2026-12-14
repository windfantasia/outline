import {
  DatabaseFilterOperator,
  DatabaseRowField,
  type DatabaseFilter,
  type DatabaseFilterGroup,
} from "@shared/types";
import {
  addFilter,
  addGroup,
  completeFilters,
  removeFilter,
  removeGroup,
  setGroupOperator,
  updateFilter,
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

describe("filterTree", () => {
  it("drops filters without a value and groups left empty", () => {
    const result = completeFilters([
      filled,
      empty,
      { operator: "or", filters: [empty, isEmpty] },
      { operator: "and", filters: [empty] },
      { operator: "and", filters: [] },
    ]);
    expect(result).toEqual([filled, { operator: "or", filters: [isEmpty] }]);
  });

  it("adds filters and groups", () => {
    const list = addGroup([filled]);
    expect(list).toEqual([filled, { operator: "and", filters: [] }]);
    expect(addFilter(list, empty, 1)).toEqual([
      filled,
      { operator: "and", filters: [empty] },
    ]);
    expect(addFilter(list, empty)).toHaveLength(3);
  });

  it("updates and removes filters inside a group", () => {
    const list = [filled, { operator: "and", filters: [empty, filled] }] as [
      DatabaseFilter,
      DatabaseFilterGroup,
    ];
    const updated = updateFilter(list, 0, isEmpty, 1);
    expect((updated[1] as DatabaseFilterGroup).filters[0]).toEqual(isEmpty);
    expect(list[1].filters[0]).toEqual(empty);
    const removed = removeFilter(list, 1, 1);
    expect((removed[1] as DatabaseFilterGroup).filters).toEqual([empty]);
    expect(removeFilter(list, 0)).toHaveLength(1);
  });

  it("changes the operator of a group and removes it", () => {
    const list = [filled, { operator: "and", filters: [] }] as [
      DatabaseFilter,
      DatabaseFilterGroup,
    ];
    expect(setGroupOperator(list, 1, "or")[1]).toEqual({
      operator: "or",
      filters: [],
    });
    expect(setGroupOperator(list, 0, "or")[0]).toEqual(filled);
    expect(removeGroup(list, 1)).toEqual([filled]);
  });
});
