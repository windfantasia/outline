import { DatabasePropertyType } from "@shared/types";
import {
  groupRowValues,
  groupRows,
  isGroupable,
  noValueKey,
  type GroupProperty,
} from "./tableGroups";

const select: GroupProperty = {
  id: "p1",
  type: DatabasePropertyType.Select,
  options: {
    choices: [
      { id: "b", name: "B" },
      { id: "a", name: "A" },
      { id: "c", name: "C" },
    ],
  },
};

describe("groupRows", () => {
  it("makes a group for each choice in the order of the choices", () => {
    const groups = groupRows(
      [
        { id: "1", value: "a" },
        { id: "2", value: "b" },
        { id: "3", value: "a" },
      ],
      select
    );
    expect(groups.map((group) => [group.key, group.rowIds])).toEqual([
      ["b", ["2"]],
      ["a", ["1", "3"]],
      ["c", []],
    ]);
  });

  it("puts rows without a value, or with a removed choice, last", () => {
    const groups = groupRows(
      [
        { id: "1", value: undefined },
        { id: "2", value: "a" },
        { id: "3", value: "gone" },
      ],
      select
    );
    expect(groups[groups.length - 1]).toEqual({
      key: noValueKey,
      value: null,
      rowIds: ["1", "3"],
    });
  });

  it("leaves out the group without a value when it has no rows", () => {
    const groups = groupRows([{ id: "1", value: "a" }], select);
    expect(groups.some((group) => group.key === noValueKey)).toBe(false);
  });

  it("groups people by the first of their values in order of appearance", () => {
    const person: GroupProperty = {
      id: "p2",
      type: DatabasePropertyType.Person,
      options: {},
    };
    const groups = groupRows(
      [
        { id: "1", value: ["u2", "u1"] },
        { id: "2", value: ["u1"] },
        { id: "3", value: ["u2"] },
        { id: "4", value: [] },
      ],
      person
    );
    expect(groups.map((group) => [group.key, group.rowIds])).toEqual([
      ["u2", ["1", "3"]],
      ["u1", ["2"]],
      [noValueKey, ["4"]],
    ]);
  });

  it("keeps a group without a value when there are no other groups", () => {
    const person: GroupProperty = {
      id: "p2",
      type: DatabasePropertyType.Person,
      options: {},
    };
    expect(groupRows([], person)).toEqual([
      { key: noValueKey, value: null, rowIds: [] },
    ]);
  });

  it("splits checkboxes into checked and unchecked", () => {
    const checkbox: GroupProperty = {
      id: "p3",
      type: DatabasePropertyType.Checkbox,
      options: {},
    };
    const groups = groupRows(
      [
        { id: "1", value: true },
        { id: "2", value: undefined },
        { id: "3", value: false },
      ],
      checkbox
    );
    expect(groups.map((group) => [group.key, group.rowIds])).toEqual([
      ["checked", ["1"]],
      ["unchecked", ["2", "3"]],
    ]);
  });
});

describe("groupRowValues", () => {
  it("sets the choice of a group", () => {
    expect(
      groupRowValues(select, { key: "a", value: "a", rowIds: [] })
    ).toEqual({ p1: "a" });
  });

  it("sets a person as a list", () => {
    const person: GroupProperty = {
      id: "p2",
      type: DatabasePropertyType.Person,
      options: {},
    };
    expect(
      groupRowValues(person, { key: "u1", value: "u1", rowIds: [] })
    ).toEqual({ p2: ["u1"] });
  });

  it("sets nothing for groups without a value or unchecked", () => {
    expect(
      groupRowValues(select, { key: noValueKey, value: null, rowIds: [] })
    ).toBeUndefined();
    expect(
      groupRowValues(select, { key: "unchecked", value: false, rowIds: [] })
    ).toBeUndefined();
  });

  it("checks the checkbox of the checked group", () => {
    expect(
      groupRowValues(select, { key: "checked", value: true, rowIds: [] })
    ).toEqual({ p1: true });
  });
});

describe("isGroupable", () => {
  it("accepts select, status, checkbox and person only", () => {
    expect(isGroupable(DatabasePropertyType.Status)).toBe(true);
    expect(isGroupable(DatabasePropertyType.Person)).toBe(true);
    expect(isGroupable(DatabasePropertyType.MultiSelect)).toBe(false);
    expect(isGroupable(DatabasePropertyType.Text)).toBe(false);
  });
});
