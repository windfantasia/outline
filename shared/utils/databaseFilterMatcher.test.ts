import {
  DatabaseFilterOperator as Operator,
  DatabasePropertyType as Type,
  DatabaseRowField,
  type DatabaseFilter,
  type DatabaseFilterItem,
} from "../types";
import {
  matchesDatabaseFilter,
  matchesDatabaseFilters,
  type DatabaseFilterProperty,
  type DatabaseFilterRow,
} from "./databaseFilterMatcher";

const ids = {
  text: "11111111-1111-4111-8111-111111111111",
  number: "22222222-2222-4222-8222-222222222222",
  checkbox: "33333333-3333-4333-8333-333333333333",
  select: "44444444-4444-4444-8444-444444444444",
  multi: "55555555-5555-4555-8555-555555555555",
  date: "66666666-6666-4666-8666-666666666666",
  file: "77777777-7777-4777-8777-777777777777",
  formula: "88888888-8888-4888-8888-888888888888",
  createdBy: "99999999-9999-4999-8999-999999999999",
  updatedTime: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};

const choiceA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const choiceB = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const userA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const userB = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const properties = new Map<string, DatabaseFilterProperty>(
  (
    [
      [ids.text, Type.Text],
      [ids.number, Type.Number],
      [ids.checkbox, Type.Checkbox],
      [ids.select, Type.Select],
      [ids.multi, Type.MultiSelect],
      [ids.date, Type.Date],
      [ids.file, Type.File],
      [ids.formula, Type.Formula],
      [ids.createdBy, Type.CreatedBy],
      [ids.updatedTime, Type.UpdatedTime],
    ] as const
  ).map(([id, type]) => [id, { id, type }])
);

function buildRow(
  values: Record<string, unknown>,
  attrs: Partial<Omit<DatabaseFilterRow, "value">> = {}
): DatabaseFilterRow {
  return {
    title: "Write the plan",
    createdAt: "2026-03-10T12:00:00.000Z",
    updatedAt: "2026-03-12T08:30:00.000Z",
    createdById: userA,
    updatedById: userB,
    value: (propertyId) => values[propertyId],
    ...attrs,
  };
}

const matches = (filter: DatabaseFilter, row: DatabaseFilterRow) =>
  matchesDatabaseFilter(filter, row, properties);

describe("matchesDatabaseFilter", () => {
  it("should match text ignoring case only for contains", () => {
    const row = buildRow({ [ids.text]: "Hello World" });
    const filter = (operator: Operator, value?: string) =>
      matches({ propertyId: ids.text, operator, value }, row);

    expect(filter(Operator.Is, "Hello World")).toBe(true);
    expect(filter(Operator.Is, "hello world")).toBe(false);
    expect(filter(Operator.IsNot, "hello world")).toBe(true);
    expect(filter(Operator.Contains, "WORLD")).toBe(true);
    expect(filter(Operator.Contains, "planet")).toBe(false);
    expect(filter(Operator.IsNotEmpty)).toBe(true);
    expect(filter(Operator.IsEmpty)).toBe(false);
  });

  it("should treat rows without a value as not equal", () => {
    const row = buildRow({});
    expect(
      matches(
        { propertyId: ids.text, operator: Operator.IsNot, value: "x" },
        row
      )
    ).toBe(true);
    expect(
      matches(
        { propertyId: ids.text, operator: Operator.Contains, value: "" },
        row
      )
    ).toBe(false);
    expect(
      matches(
        { propertyId: ids.number, operator: Operator.LessThan, value: 10 },
        row
      )
    ).toBe(false);
    expect(
      matches(
        { propertyId: ids.number, operator: Operator.IsNot, value: 10 },
        row
      )
    ).toBe(true);
    expect(
      matches({ propertyId: ids.text, operator: Operator.IsEmpty }, row)
    ).toBe(true);
  });

  it("should compare numbers", () => {
    const row = buildRow({ [ids.number]: 5 });
    const filter = (operator: Operator, value: DatabaseFilter["value"]) =>
      matches({ propertyId: ids.number, operator, value }, row);

    expect(filter(Operator.Is, 5)).toBe(true);
    expect(filter(Operator.GreaterThan, 4)).toBe(true);
    expect(filter(Operator.GreaterThan, 5)).toBe(false);
    expect(filter(Operator.LessThan, 6)).toBe(true);
    // The server rejects a value of the wrong kind.
    expect(filter(Operator.Is, "5")).toBe(false);
    expect(filter(Operator.IsNot, "5")).toBe(false);
  });

  it("should treat a missing checkbox as unchecked", () => {
    const empty = buildRow({});
    const checked = buildRow({ [ids.checkbox]: true });
    const unchecked = buildRow({ [ids.checkbox]: false });
    const isChecked = { propertyId: ids.checkbox, operator: Operator.Is };

    expect(matches({ ...isChecked, value: true }, checked)).toBe(true);
    expect(matches({ ...isChecked, value: false }, empty)).toBe(true);
    expect(matches({ ...isChecked, value: false }, unchecked)).toBe(true);
    expect(
      matches(
        { propertyId: ids.checkbox, operator: Operator.IsNot, value: true },
        checked
      )
    ).toBe(false);
    // An unchecked value is stored, so it is not empty.
    expect(
      matches(
        { propertyId: ids.checkbox, operator: Operator.IsEmpty },
        unchecked
      )
    ).toBe(false);
  });

  it("should match choices by id", () => {
    const row = buildRow({
      [ids.select]: choiceA,
      [ids.multi]: [choiceA, choiceB],
    });

    expect(
      matches(
        { propertyId: ids.select, operator: Operator.Is, value: choiceA },
        row
      )
    ).toBe(true);
    expect(
      matches(
        {
          propertyId: ids.select,
          operator: Operator.Is,
          value: choiceA.toUpperCase(),
        },
        row
      )
    ).toBe(true);
    expect(
      matches(
        { propertyId: ids.multi, operator: Operator.Contains, value: choiceB },
        row
      )
    ).toBe(true);
    expect(
      matches(
        { propertyId: ids.multi, operator: Operator.IsNot, value: choiceB },
        row
      )
    ).toBe(false);
    expect(
      matches(
        { propertyId: ids.select, operator: Operator.Is, value: "Todo" },
        row
      )
    ).toBe(false);
  });

  it("should compare dates as the server stores them", () => {
    const range = buildRow({
      [ids.date]: { start: "2026-03-10", end: "2026-03-12" },
    });
    const day = (operator: Operator, value: string) =>
      matches({ propertyId: ids.date, operator, value }, range);

    expect(day(Operator.Is, "2026-03-11")).toBe(true);
    expect(day(Operator.Is, "2026-03-13")).toBe(false);
    expect(day(Operator.IsNot, "2026-03-13")).toBe(true);
    expect(day(Operator.Before, "2026-03-11")).toBe(true);
    expect(day(Operator.Before, "2026-03-10")).toBe(false);
    expect(day(Operator.After, "2026-03-11")).toBe(true);
    expect(day(Operator.After, "2026-03-12")).toBe(false);
    expect(day(Operator.Is, "next week")).toBe(false);
    expect(
      matches(
        {
          propertyId: ids.date,
          operator: Operator.Within,
          value: { start: "2026-03-12", end: "2026-03-20" },
        },
        range
      )
    ).toBe(true);
    expect(
      matches(
        {
          propertyId: ids.date,
          operator: Operator.Within,
          value: { start: "2026-03-20", end: "2026-03-12" },
        },
        range
      )
    ).toBe(false);

    const moment = buildRow({
      [ids.date]: { start: "2026-03-10T15:00:00.000Z", time: true },
    });
    expect(
      matches(
        { propertyId: ids.date, operator: Operator.Is, value: "2026-03-10" },
        moment
      )
    ).toBe(true);
  });

  it("should match the fields of the row document", () => {
    const row = buildRow({});

    expect(
      matches(
        {
          field: DatabaseRowField.Title,
          operator: Operator.Contains,
          value: "PLAN",
        },
        row
      )
    ).toBe(true);
    expect(
      matches(
        { field: DatabaseRowField.Title, operator: Operator.IsEmpty },
        row
      )
    ).toBe(false);
    expect(
      matches(
        {
          field: DatabaseRowField.CreatedAt,
          operator: Operator.Is,
          value: "2026-03-10",
        },
        row
      )
    ).toBe(true);
    expect(
      matches(
        {
          field: DatabaseRowField.CreatedAt,
          operator: Operator.IsNot,
          value: "2026-03-10",
        },
        row
      )
    ).toBe(false);
    expect(
      matches(
        {
          field: DatabaseRowField.CreatedBy,
          operator: Operator.IsNot,
          value: userB,
        },
        row
      )
    ).toBe(true);
    expect(
      matches(
        { propertyId: ids.createdBy, operator: Operator.Is, value: userA },
        row
      )
    ).toBe(true);
    expect(
      matches(
        {
          propertyId: ids.updatedTime,
          operator: Operator.After,
          value: "2026-03-11",
        },
        row
      )
    ).toBe(true);
    expect(
      matches({ propertyId: ids.updatedTime, operator: Operator.IsEmpty }, row)
    ).toBe(false);
  });

  it("should not match what the server cannot filter by", () => {
    const row = buildRow({ [ids.file]: [{ id: userA }] });

    expect(
      matches({ propertyId: ids.file, operator: Operator.IsNotEmpty }, row)
    ).toBe(true);
    expect(
      matches(
        { propertyId: ids.file, operator: Operator.Contains, value: "a" },
        row
      )
    ).toBe(false);
    expect(
      matches({ propertyId: ids.formula, operator: Operator.IsEmpty }, row)
    ).toBe(false);
    expect(
      matches(
        {
          propertyId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
          operator: Operator.IsEmpty,
        },
        row
      )
    ).toBe(false);
  });
});

describe("matchesDatabaseFilters", () => {
  const row = buildRow({ [ids.number]: 5, [ids.select]: choiceA });
  const big: DatabaseFilter = {
    propertyId: ids.number,
    operator: Operator.GreaterThan,
    value: 10,
  };
  const chosen: DatabaseFilter = {
    propertyId: ids.select,
    operator: Operator.Is,
    value: choiceA,
  };

  it("should combine conditions and nested groups", () => {
    expect(matchesDatabaseFilters([big, chosen], row, properties)).toBe(false);
    expect(matchesDatabaseFilters([big, chosen], row, properties, "or")).toBe(
      true
    );

    const nested: DatabaseFilterItem[] = [
      chosen,
      {
        operator: "or",
        filters: [big, { operator: "and", filters: [chosen] }],
      },
    ];
    expect(matchesDatabaseFilters(nested, row, properties)).toBe(true);
  });

  it("should skip missing properties and empty groups", () => {
    const missing: DatabaseFilter = {
      propertyId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      operator: Operator.IsEmpty,
    };

    expect(matchesDatabaseFilters([], row, properties)).toBe(true);
    expect(matchesDatabaseFilters([missing], row, properties)).toBe(true);
    expect(
      matchesDatabaseFilters(
        [big, { operator: "and", filters: [] }],
        row,
        properties,
        "or"
      )
    ).toBe(false);
  });

  it("should match no row when a condition is invalid", () => {
    const invalid: DatabaseFilter = {
      propertyId: ids.formula,
      operator: Operator.IsEmpty,
    };

    expect(
      matchesDatabaseFilters([chosen, invalid], row, properties, "or")
    ).toBe(false);
  });
});
