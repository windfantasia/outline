import {
  DatabasePropertyType,
  type DatabaseAction,
  type DatabaseActionValue,
  type DatabaseAutomationTrigger,
  type DatabasePropertyValue,
} from "@shared/types";

/** The types of property an action can write a value to. */
const writableTypes = new Set<DatabasePropertyType>([
  DatabasePropertyType.Text,
  DatabasePropertyType.Number,
  DatabasePropertyType.Select,
  DatabasePropertyType.MultiSelect,
  DatabasePropertyType.Date,
  DatabasePropertyType.Person,
  DatabasePropertyType.Checkbox,
  DatabasePropertyType.Url,
  DatabasePropertyType.Status,
  DatabasePropertyType.Email,
  DatabasePropertyType.Phone,
]);

/**
 * Whether an action can write to a property of a type. Computed, button,
 * unique id and file properties cannot be written by actions.
 *
 * @param type the type of the property.
 * @returns true if an action can set the value of the property.
 */
export function isWritableType(type: DatabasePropertyType): boolean {
  return writableTypes.has(type);
}

/**
 * Whether a value of an action is the moment the action runs.
 *
 * @param value the value of the action.
 * @returns true for the "now" marker.
 */
export function isNowValue(
  value: DatabaseActionValue | null | undefined
): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "$now" in value
  );
}

/**
 * Whether a value of an action is the user the action runs for.
 *
 * @param value the value of the action.
 * @returns true for the "actor" marker.
 */
export function isActorValue(
  value: DatabaseActionValue | null | undefined
): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "$actor" in value
  );
}

/**
 * Returns the value of an action when it is a plain value of a property and
 * not one of the markers.
 *
 * @param value the value of the action.
 * @returns the plain value, undefined for a marker or no value.
 */
export function plainValue(
  value: DatabaseActionValue | null | undefined
): DatabasePropertyValue | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  if (isNowValue(value) || isActorValue(value)) {
    return undefined;
  }
  return value as DatabasePropertyValue;
}

/**
 * Creates an empty action of a kind.
 *
 * @param type the kind of action.
 * @param databaseId the database a created row goes to by default.
 * @returns the new action, which is not complete yet.
 */
export function newAction(
  type: DatabaseAction["type"],
  databaseId: string
): DatabaseAction {
  switch (type) {
    case "create_row":
      return { type, databaseId };
    case "notify":
      return { type, message: "" };
    default:
      return { type: "set_values", values: {} };
  }
}

/**
 * Whether an action has what it needs to run.
 *
 * @param action the action to check.
 * @returns true if the action can be saved.
 */
export function isActionComplete(action: DatabaseAction): boolean {
  switch (action.type) {
    case "set_values":
      return Object.keys(action.values).length > 0;
    case "create_row":
      return action.databaseId !== "";
    case "notify":
      return (
        action.message.trim() !== "" &&
        ((action.userIds?.length ?? 0) > 0 || !!action.personPropertyId)
      );
  }
}

/**
 * Moves an item of a list.
 *
 * @param list the list.
 * @param from the index of the item.
 * @param to the index to move it to.
 * @returns a new list, or the same list when the move is not possible.
 */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0) {
    return list;
  }
  if (from >= list.length || to >= list.length) {
    return list;
  }
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * Returns a record without one key.
 *
 * @param record the record.
 * @param key the key to leave out.
 * @returns a new record.
 */
export function omitKey<T>(
  record: Record<string, T>,
  key: string
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).filter(([other]) => other !== key)
  );
}

/** What a trigger is described by. */
export type TriggerSummary =
  | { type: "row_created" }
  | {
      type: "values_changed";
      /** The name of the watched property, undefined when it was deleted. */
      name: string | undefined;
    };

/**
 * Describes a trigger so that it can be put into words.
 *
 * @param trigger the trigger of an automation.
 * @param properties the properties of the database.
 * @returns what the trigger is about.
 */
export function describeTrigger(
  trigger: DatabaseAutomationTrigger,
  properties: { id: string; name: string }[]
): TriggerSummary {
  if (trigger.type === "row_created") {
    return { type: "row_created" };
  }
  return {
    type: "values_changed",
    name: properties.find((property) => property.id === trigger.propertyId)
      ?.name,
  };
}

/**
 * Returns a record of action values without the entries that clear a value.
 *
 * @param values the values by property id.
 * @returns the values that are set.
 */
export function dropNulls(
  values: Record<string, DatabaseActionValue | null>
): Record<string, DatabaseActionValue> {
  const result: Record<string, DatabaseActionValue> = {};
  for (const [id, value] of Object.entries(values)) {
    if (value !== null) {
      result[id] = value;
    }
  }
  return result;
}
