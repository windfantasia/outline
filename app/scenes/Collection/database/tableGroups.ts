import {
  DatabasePropertyType,
  type DatabasePropertyChoice,
  type DatabasePropertyValue,
} from "@shared/types";

/** The key of the group of rows that have no value. */
export const noValueKey = "none";

/** The key of the group of rows whose checkbox is checked. */
export const checkedKey = "checked";

/** The key of the group of rows whose checkbox is not checked. */
export const uncheckedKey = "unchecked";

/** The types of property that the table can be grouped by. */
export const groupableTypes: DatabasePropertyType[] = [
  DatabasePropertyType.Select,
  DatabasePropertyType.Status,
  DatabasePropertyType.Checkbox,
  DatabasePropertyType.Person,
];

/** The part of a property that rows are grouped by. */
export type GroupProperty = {
  id: string;
  type: DatabasePropertyType;
  options: { choices?: DatabasePropertyChoice[] };
};

/** A row with the value it holds for the property it is grouped by. */
export type GroupRow = {
  id: string;
  value: DatabasePropertyValue | undefined;
};

/** A section of the table: the rows that share a value. */
export type TableGroup = {
  /** Tells the group apart from the others: a choice or user id, or a key. */
  key: string;
  /** The value of the rows, null for rows that have none. */
  value: string | boolean | null;
  /** The ids of the rows in the group, in the order they were given in. */
  rowIds: string[];
};

/**
 * Whether the table can be grouped by a type of property.
 *
 * @param type the type of the property.
 * @returns true for select, status, checkbox and person properties.
 */
export function isGroupable(type: DatabasePropertyType): boolean {
  return groupableTypes.includes(type);
}

/**
 * Splits rows into sections by the value of a property. Select and status
 * properties get a section for each choice in the order of the choices, empty
 * or not, and checkboxes get a checked and an unchecked section. People get a
 * section for each person that is found, in the order they first appear. Rows
 * with several values go by the first one. Rows without a value, or with a
 * choice that no longer exists, are placed in a last section.
 *
 * @param rows the rows to split, in display order.
 * @param property the property to group by.
 * @returns the sections in display order.
 */
export function groupRows(
  rows: GroupRow[],
  property: GroupProperty
): TableGroup[] {
  if (property.type === DatabasePropertyType.Checkbox) {
    return [
      {
        key: checkedKey,
        value: true,
        rowIds: rows.filter((row) => row.value === true).map((row) => row.id),
      },
      {
        key: uncheckedKey,
        value: false,
        rowIds: rows.filter((row) => row.value !== true).map((row) => row.id),
      },
    ];
  }

  const choices = property.options.choices ?? [];
  const isChoice =
    property.type === DatabasePropertyType.Select ||
    property.type === DatabasePropertyType.Status;
  const known = isChoice ? new Set(choices.map((choice) => choice.id)) : null;

  const byKey = new Map<string, string[]>();
  const withoutValue: string[] = [];
  for (const row of rows) {
    const first = Array.isArray(row.value) ? row.value[0] : row.value;
    if (typeof first === "string" && first && (!known || known.has(first))) {
      const ids = byKey.get(first) ?? [];
      ids.push(row.id);
      byKey.set(first, ids);
    } else {
      withoutValue.push(row.id);
    }
  }

  const groups: TableGroup[] = isChoice
    ? choices.map((choice) => ({
        key: choice.id,
        value: choice.id,
        rowIds: byKey.get(choice.id) ?? [],
      }))
    : [...byKey].map(([key, rowIds]) => ({ key, value: key, rowIds }));

  if (withoutValue.length > 0 || groups.length === 0) {
    groups.push({ key: noValueKey, value: null, rowIds: withoutValue });
  }
  return groups;
}

/**
 * The values a row created in a section starts with, so that it lands there.
 *
 * @param property the property the rows are grouped by.
 * @param group the section the row is created in.
 * @returns the values to create the row with, none for sections of rows
 * without a value and of unchecked rows.
 */
export function groupRowValues(
  property: GroupProperty,
  group: TableGroup
): Record<string, DatabasePropertyValue> | undefined {
  if (group.value === null || group.value === false) {
    return undefined;
  }
  if (group.value === true) {
    return { [property.id]: true };
  }
  return {
    [property.id]:
      property.type === DatabasePropertyType.Person
        ? [group.value]
        : group.value,
  };
}
