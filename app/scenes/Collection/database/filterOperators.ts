import {
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseRowField,
  type DatabaseFilter,
} from "@shared/types";
import type { DatabaseProperty } from "~/stores/DatabaseStore";

/**
 * The operators offered for each type of property.
 *
 * @param type the type of the property, or "title" for the title of the row.
 * @returns the operators in the order they are listed.
 */
export const operatorsFor = (
  type: DatabasePropertyType | "title"
): DatabaseFilterOperator[] => {
  const O = DatabaseFilterOperator;
  switch (type) {
    case "title":
      return [O.Contains, O.Is, O.IsNot];
    case DatabasePropertyType.Number:
      return [
        O.Is,
        O.IsNot,
        O.GreaterThan,
        O.LessThan,
        O.IsEmpty,
        O.IsNotEmpty,
      ];
    case DatabasePropertyType.Checkbox:
      return [O.Is];
    case DatabasePropertyType.UniqueId:
      return [
        O.Is,
        O.IsNot,
        O.GreaterThan,
        O.LessThan,
        O.IsEmpty,
        O.IsNotEmpty,
      ];
    case DatabasePropertyType.Date:
      return [O.Is, O.Before, O.After, O.IsEmpty, O.IsNotEmpty];
    case DatabasePropertyType.CreatedTime:
    case DatabasePropertyType.UpdatedTime:
      return [O.Is, O.Before, O.After];
    case DatabasePropertyType.CreatedBy:
    case DatabasePropertyType.UpdatedBy:
      return [O.Is, O.IsNot];
    case DatabasePropertyType.File:
      return [O.IsEmpty, O.IsNotEmpty];
    case DatabasePropertyType.Select:
    case DatabasePropertyType.Status:
    case DatabasePropertyType.MultiSelect:
    case DatabasePropertyType.Person:
    case DatabasePropertyType.Relation:
      return [O.Is, O.IsNot, O.IsEmpty, O.IsNotEmpty];
    default:
      return [O.Contains, O.Is, O.IsNot, O.IsEmpty, O.IsNotEmpty];
  }
};

/**
 * Whether an operator compares with a value.
 *
 * @param operator the operator to check.
 * @returns false for the operators that only look at whether a value is set.
 */
export const needsValue = (operator: DatabaseFilterOperator) =>
  operator !== DatabaseFilterOperator.IsEmpty &&
  operator !== DatabaseFilterOperator.IsNotEmpty;

/**
 * Creates a filter on a property, or on the title, that is not filled in yet.
 * The operator is the first one the type of the property offers.
 *
 * @param property the property to filter by, the title when unset.
 * @returns the new filter.
 */
export const newFilterFor = (property?: DatabaseProperty): DatabaseFilter => ({
  ...(property
    ? { propertyId: property.id }
    : { field: DatabaseRowField.Title }),
  operator: operatorsFor(property?.type ?? "title")[0],
  value: property?.type === DatabasePropertyType.Checkbox ? true : undefined,
});
