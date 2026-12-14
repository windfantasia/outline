import { format } from "date-fns";
import type { Locale } from "date-fns";
import type { TFunction } from "i18next";
import { DatabaseCalculation, DatabasePropertyType } from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { formatNumber } from "./cells/formatNumber";

/** The type of a column of the table, "title" for the title column. */
export type ColumnType = DatabasePropertyType | "title";

/** A titled set of calculations that are listed together. */
export type CalculationGroup = {
  /** Which set this is, it decides the heading the menu shows. */
  id: "count" | "percent" | "more";
  calculations: DatabaseCalculation[];
};

const groupDefinitions: CalculationGroup[] = [
  {
    id: "count",
    calculations: [
      DatabaseCalculation.CountAll,
      DatabaseCalculation.CountValues,
      DatabaseCalculation.CountUnique,
      DatabaseCalculation.CountEmpty,
      DatabaseCalculation.CountNotEmpty,
    ],
  },
  {
    id: "percent",
    calculations: [
      DatabaseCalculation.PercentEmpty,
      DatabaseCalculation.PercentNotEmpty,
      DatabaseCalculation.PercentChecked,
      DatabaseCalculation.PercentUnchecked,
    ],
  },
  {
    id: "more",
    calculations: [
      DatabaseCalculation.Sum,
      DatabaseCalculation.Average,
      DatabaseCalculation.Median,
      DatabaseCalculation.Min,
      DatabaseCalculation.Max,
      DatabaseCalculation.Range,
      DatabaseCalculation.Checked,
      DatabaseCalculation.Unchecked,
    ],
  },
];

/**
 * The calculations of a column laid out in the sets the menu lists them in:
 * counts, percentages and the rest. Calculations the column does not allow are
 * left out, and so are sets that end up empty.
 *
 * @param type the type of the column.
 * @returns the sets that have at least one calculation, in display order.
 */
export function calculationGroups(type: ColumnType): CalculationGroup[] {
  const allowed = new Set(DatabasePropertyHelper.calculationsFor(type));
  return groupDefinitions
    .map((group) => ({
      id: group.id,
      calculations: group.calculations.filter((calculation) =>
        allowed.has(calculation)
      ),
    }))
    .filter((group) => group.calculations.length > 0);
}

/** Whether the values of a column are days or moments rather than numbers. */
function isTimeType(type: ColumnType | undefined) {
  return (
    type === DatabasePropertyType.Date ||
    type === DatabasePropertyType.CreatedTime ||
    type === DatabasePropertyType.UpdatedTime
  );
}

/**
 * The name of a calculation in the menu. Dates call the smallest and largest
 * value the earliest and latest date, and their range a date range.
 *
 * @param calculation the calculation.
 * @param type the type of the column it is applied to.
 * @param t the translation function.
 * @returns the name to display.
 */
export function calculationLabel(
  calculation: DatabaseCalculation,
  type: ColumnType,
  t: TFunction
): string {
  if (isTimeType(type)) {
    switch (calculation) {
      case DatabaseCalculation.Min:
        return t("Earliest date");
      case DatabaseCalculation.Max:
        return t("Latest date");
      case DatabaseCalculation.Range:
        return t("Date range");
      default:
        break;
    }
  }
  switch (calculation) {
    case DatabaseCalculation.CountAll:
      return t("Count all");
    case DatabaseCalculation.CountValues:
      return t("Count values");
    case DatabaseCalculation.CountUnique:
      return t("Count unique values");
    case DatabaseCalculation.CountEmpty:
      return t("Count empty");
    case DatabaseCalculation.CountNotEmpty:
      return t("Count not empty");
    case DatabaseCalculation.PercentEmpty:
      return t("Percent empty");
    case DatabaseCalculation.PercentNotEmpty:
      return t("Percent not empty");
    case DatabaseCalculation.PercentChecked:
      return t("Percent checked");
    case DatabaseCalculation.PercentUnchecked:
      return t("Percent unchecked");
    case DatabaseCalculation.Sum:
      return t("Sum");
    case DatabaseCalculation.Average:
      return t("Average");
    case DatabaseCalculation.Median:
      return t("Median");
    case DatabaseCalculation.Min:
      return t("Min");
    case DatabaseCalculation.Max:
      return t("Max");
    case DatabaseCalculation.Range:
      return t("Range");
    case DatabaseCalculation.Checked:
      return t("Checked");
    case DatabaseCalculation.Unchecked:
      return t("Unchecked");
    default:
      return calculation;
  }
}

/**
 * The short name of a calculation shown above its result in the footer of the
 * table, where "count all" is simply the count.
 *
 * @param calculation the calculation.
 * @param type the type of the column it is applied to.
 * @param t the translation function.
 * @returns the name to display.
 */
export function calculationShortLabel(
  calculation: DatabaseCalculation,
  type: ColumnType,
  t: TFunction
): string {
  return calculation === DatabaseCalculation.CountAll
    ? t("Count")
    : calculationLabel(calculation, type, t);
}

/** Parses a YYYY-MM-DD day as a local date. */
function parseLocalDay(day: string) {
  const [year, month, date] = day.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, date);
}

/**
 * Formats the result of a calculation for the footer of a column. Percentages
 * get a sign, days are shown as a long date in the locale of the user, the
 * range of dates as a number of days, and numbers as the property displays
 * them.
 *
 * @param calculation the calculation the result is of.
 * @param value the result from the server.
 * @param property the property of the column, none for the title.
 * @param locale the locale to format dates in.
 * @param t the translation function.
 * @returns the text to display.
 */
export function formatCalculation(
  calculation: DatabaseCalculation,
  value: number | string | null | undefined,
  property: DatabaseProperty | undefined,
  locale: Locale | undefined,
  t: TFunction
): string {
  if (value === null || value === undefined) {
    return "—";
  }
  const number = (text: string) =>
    property ? formatNumber(property, text) : text;
  const rounded = () => String(Math.round(Number(value) * 100) / 100);

  switch (calculation) {
    case DatabaseCalculation.PercentEmpty:
    case DatabaseCalculation.PercentNotEmpty:
    case DatabaseCalculation.PercentChecked:
    case DatabaseCalculation.PercentUnchecked:
      return `${value}%`;
    case DatabaseCalculation.Min:
    case DatabaseCalculation.Max: {
      if (isTimeType(property?.type)) {
        // Days are stored without a timezone, moments are shown as local days.
        const date =
          property?.type === DatabasePropertyType.Date
            ? parseLocalDay(String(value))
            : new Date(String(value));
        return Number.isNaN(date.getTime())
          ? String(value)
          : format(date, "PP", { locale });
      }
      return number(String(value));
    }
    case DatabaseCalculation.Range:
      return isTimeType(property?.type)
        ? t("{{ count }} days", { count: Number(value) })
        : number(String(value));
    case DatabaseCalculation.Sum:
      return number(String(value));
    case DatabaseCalculation.Average:
    case DatabaseCalculation.Median:
      return number(rounded());
    default:
      return String(value);
  }
}
