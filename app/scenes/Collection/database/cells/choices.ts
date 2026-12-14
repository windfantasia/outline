import { v4 as uuidv4 } from "uuid";
import type {
  DatabasePropertyChoice,
  DatabaseStatusGroup,
} from "@shared/types";

/** The colors new choices cycle through. */
export const choiceColors = [
  "#4e5ba6",
  "#2f9e6f",
  "#d98a1f",
  "#c84b4b",
  "#8b5cc9",
  "#2b8fb3",
  "#7a8699",
];

/** The groups of a status property, in display order. */
export const statusGroups: DatabaseStatusGroup[] = [
  "todo",
  "in_progress",
  "done",
];

/** The color of a choice that cannot be found, and of people and relations. */
export const defaultChoiceColor = "#8a94a6";

/**
 * Creates a choice with the next color in the cycle.
 *
 * @param choices the choices the property has.
 * @param name the name of the new choice.
 * @param group the status group of the choice, if the property is a status.
 * @returns the new choice.
 */
export function createChoice(
  choices: DatabasePropertyChoice[],
  name: string,
  group?: DatabaseStatusGroup
): DatabasePropertyChoice {
  return {
    id: uuidv4(),
    name,
    color: choiceColors[choices.length % choiceColors.length],
    ...(group ? { group } : {}),
  };
}
