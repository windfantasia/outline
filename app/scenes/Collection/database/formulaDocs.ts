import type { TFunction } from "i18next";

/** A function a formula can call, with what it does and an example. */
export type FormulaFunctionDoc = {
  /** The name of the function as it is written in a formula. */
  name: string;
  /** What the function does, in one line. */
  description: string;
  /** A call of the function. Examples are not translated. */
  example: string;
};

/** A group of functions that belong together. */
export type FormulaFunctionGroup = {
  /** Identifies the group. */
  id: "logic" | "numbers" | "text" | "lists" | "dates";
  /** The name of the group. */
  label: string;
  /** The functions of the group. */
  functions: FormulaFunctionDoc[];
};

/**
 * Returns the functions a formula can call, grouped, with a short
 * description and an example of each.
 *
 * @param t the translation function.
 * @returns the groups in the order they are listed.
 */
export function formulaFunctionGroups(t: TFunction): FormulaFunctionGroup[] {
  return [
    {
      id: "logic",
      label: t("Logic"),
      functions: [
        {
          name: "if",
          description: t(
            "Gives the second value when the condition is true, or else the third"
          ),
          example: 'if(prop("Done"), "Yes", "No")',
        },
        {
          name: "ifs",
          description: t(
            "Gives the value after the first true condition, or the last value when none is true"
          ),
          example: 'ifs(prop("Score") > 90, "A", prop("Score") > 70, "B", "C")',
        },
        {
          name: "empty",
          description: t("Tells whether a value is empty"),
          example: 'empty(prop("Notes"))',
        },
        {
          name: "not",
          description: t("Reverses a condition"),
          example: 'not(prop("Done"))',
        },
        {
          name: "and",
          description: t("True when all of the conditions are true"),
          example: 'and(prop("Done"), prop("Price") > 10)',
        },
        {
          name: "or",
          description: t("True when at least one of the conditions is true"),
          example: 'or(prop("Done"), prop("Price") > 10)',
        },
      ],
    },
    {
      id: "numbers",
      label: t("Numbers"),
      functions: [
        {
          name: "abs",
          description: t("Removes the minus sign of a number"),
          example: "abs(-3)",
        },
        {
          name: "ceil",
          description: t("Rounds a number up to a whole number"),
          example: "ceil(2.1)",
        },
        {
          name: "floor",
          description: t("Rounds a number down to a whole number"),
          example: "floor(2.9)",
        },
        {
          name: "round",
          description: t(
            "Rounds a number, to a number of decimals when one is given"
          ),
          example: 'round(prop("Price"), 2)',
        },
        {
          name: "sqrt",
          description: t("Gives the square root of a number"),
          example: "sqrt(16)",
        },
        {
          name: "pow",
          description: t("Raises a number to a power"),
          example: "pow(2, 10)",
        },
        {
          name: "min",
          description: t("Gives the smallest of the numbers"),
          example: 'min(prop("A"), prop("B"))',
        },
        {
          name: "max",
          description: t("Gives the largest of the numbers"),
          example: 'max(prop("A"), prop("B"))',
        },
        {
          name: "sum",
          description: t("Adds the numbers together"),
          example: 'sum(prop("A"), prop("B"), 5)',
        },
        {
          name: "mod",
          description: t("Gives the remainder of a division"),
          example: "mod(10, 3)",
        },
        {
          name: "sign",
          description: t(
            "Gives -1, 0 or 1 for a negative, zero or positive number"
          ),
          example: 'sign(prop("Balance"))',
        },
        {
          name: "toNumber",
          description: t("Reads text, a checkbox or a date as a number"),
          example: 'toNumber("42")',
        },
      ],
    },
    {
      id: "text",
      label: t("Text"),
      functions: [
        {
          name: "concat",
          description: t("Joins values into one text"),
          example: 'concat(prop("First"), " ", prop("Last"))',
        },
        {
          name: "length",
          description: t("Counts the characters of a text"),
          example: 'length(prop("Name"))',
        },
        {
          name: "lower",
          description: t("Changes a text to lower case"),
          example: 'lower(prop("Name"))',
        },
        {
          name: "upper",
          description: t("Changes a text to upper case"),
          example: 'upper(prop("Name"))',
        },
        {
          name: "trim",
          description: t("Removes spaces from the start and end of a text"),
          example: 'trim(prop("Name"))',
        },
        {
          name: "contains",
          description: t("Tells whether a text contains another text"),
          example: 'contains(prop("Name"), "draft")',
        },
        {
          name: "startsWith",
          description: t("Tells whether a text starts with another text"),
          example: 'startsWith(prop("Name"), "A")',
        },
        {
          name: "endsWith",
          description: t("Tells whether a text ends with another text"),
          example: 'endsWith(prop("Name"), "?")',
        },
        {
          name: "replace",
          description: t(
            "Replaces the first match of a text with another text"
          ),
          example: 'replace(prop("Name"), "old", "new")',
        },
        {
          name: "replaceAll",
          description: t("Replaces every match of a text with another text"),
          example: 'replaceAll(prop("Name"), "-", " ")',
        },
        {
          name: "substring",
          description: t(
            "Takes a part of a text, from a start to an end position"
          ),
          example: 'substring(prop("Name"), 0, 3)',
        },
        {
          name: "repeat",
          description: t("Repeats a text a number of times"),
          example: 'repeat("*", 3)',
        },
        {
          name: "format",
          description: t("Writes a value as text"),
          example: 'format(prop("Price"))',
        },
        {
          name: "join",
          description: t("Joins values with a separator between them"),
          example: 'join(", ", prop("First"), prop("Last"))',
        },
      ],
    },
    {
      id: "lists",
      label: t("Lists"),
      functions: [
        {
          name: "map",
          description: t(
            "Calculates a value for each item of a list, read as current and its position as index"
          ),
          example: 'prop("Tasks").map(current.prop("title"))',
        },
        {
          name: "filter",
          description: t("Keeps the items of a list the condition is true for"),
          example: 'prop("Tags").filter(current != "Done")',
        },
        {
          name: "some",
          description: t(
            "True when the condition is true for at least one item of a list"
          ),
          example: 'prop("Tags").some(current == "Urgent")',
        },
        {
          name: "every",
          description: t(
            "True when the condition is true for all items of a list"
          ),
          example: 'prop("Tasks").every(current.prop("Done"))',
        },
        {
          name: "find",
          description: t(
            "Gives the first item of a list the condition is true for"
          ),
          example: 'prop("Tags").find(startsWith(current, "P"))',
        },
        {
          name: "includes",
          description: t("Tells whether a list has an item"),
          example: 'prop("Tags").includes("Urgent")',
        },
        {
          name: "length",
          description: t("Counts the items of a list"),
          example: 'prop("Tags").length()',
        },
        {
          name: "at",
          description: t(
            "Gives the item of a list at a position, counted from 0 or from the end when negative"
          ),
          example: 'prop("Tags").at(1)',
        },
        {
          name: "first",
          description: t("Gives the first item of a list"),
          example: 'prop("Tags").first()',
        },
        {
          name: "last",
          description: t("Gives the last item of a list"),
          example: 'prop("Tags").last()',
        },
        {
          name: "sort",
          description: t(
            "Sorts the items of a list, by the value given for each item when there is one"
          ),
          example: 'prop("Tasks").sort(current.prop("Due"))',
        },
        {
          name: "reverse",
          description: t("Reverses the order of the items of a list"),
          example: 'prop("Tags").reverse()',
        },
        {
          name: "unique",
          description: t("Leaves out the items of a list that are repeated"),
          example: 'prop("Tags").unique()',
        },
        {
          name: "join",
          description: t(
            "Joins the items of a list with a separator between them"
          ),
          example: 'prop("Tasks").map(current.prop("title")).join(" / ")',
        },
        {
          name: "sum",
          description: t("Adds the numbers of a list together"),
          example: 'prop("Tasks").map(current.prop("Hours")).sum()',
        },
      ],
    },
    {
      id: "dates",
      label: t("Dates"),
      functions: [
        {
          name: "now",
          description: t("Gives the current date and time"),
          example: "now()",
        },
        {
          name: "today",
          description: t("Gives today's date"),
          example: "today()",
        },
        {
          name: "dateAdd",
          description: t("Adds an amount of time to a date"),
          example: 'dateAdd(prop("Due"), 7, "days")',
        },
        {
          name: "dateSubtract",
          description: t("Subtracts an amount of time from a date"),
          example: 'dateSubtract(prop("Due"), 1, "months")',
        },
        {
          name: "dateBetween",
          description: t("Counts the units of time between two dates"),
          example: 'dateBetween(prop("Due"), today(), "days")',
        },
        {
          name: "formatDate",
          description: t("Writes a date as text in the pattern given"),
          example: 'formatDate(prop("Due"), "yyyy-MM-dd")',
        },
        {
          name: "year",
          description: t("Gives the year of a date"),
          example: 'year(prop("Due"))',
        },
        {
          name: "month",
          description: t("Gives the month of a date, from 1 to 12"),
          example: 'month(prop("Due"))',
        },
        {
          name: "day",
          description: t("Gives the day of the month of a date"),
          example: 'day(prop("Due"))',
        },
        {
          name: "weekday",
          description: t(
            "Gives the day of the week of a date, 1 for Monday to 7 for Sunday"
          ),
          example: 'weekday(prop("Due"))',
        },
        {
          name: "hour",
          description: t("Gives the hour of a date"),
          example: 'hour(prop("Due"))',
        },
        {
          name: "minute",
          description: t("Gives the minute of a date"),
          example: 'minute(prop("Due"))',
        },
        {
          name: "dateStart",
          description: t("Gives the start of a date range"),
          example: 'dateStart(prop("Period"))',
        },
        {
          name: "dateEnd",
          description: t("Gives the end of a date range"),
          example: 'dateEnd(prop("Period"))',
        },
        {
          name: "parseDate",
          description: t("Reads a text as a date"),
          example: 'parseDate("2025-01-31")',
        },
      ],
    },
  ];
}
