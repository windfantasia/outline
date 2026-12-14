import {
  DatabaseCalculation,
  DatabasePropertyType,
  type DatabaseDateValue,
  type DatabasePropertyChoice,
  type DatabaseRollupCalculation,
  type DatabaseRollupValue,
} from "../types";
import {
  formatCsvValue,
  type DatabaseCsvLookups,
  type DatabaseCsvProperty,
} from "./DatabaseCsvHelper";
import { DatabasePropertyHelper } from "./DatabasePropertyHelper";

/**
 * The property a rollup reads from the related rows, or "title" for their
 * titles.
 */
export type DatabaseRollupTarget = DatabaseCsvProperty | "title";

/**
 * The names that ids in the values stand for, which are the users and the
 * documents of the related rows.
 */
export type DatabaseRollupLookups = DatabaseCsvLookups;

/** A date value with the moments it covers parsed, to compare them. */
type Moment = {
  start: string;
  end: string;
  time: boolean;
  startMs: number;
  endMs: number;
};

const msPerDay = 86_400_000;

/**
 * Helpers to compute the value of a rollup property. Pure, so that the
 * server, which reads the related rows, and the tests share one definition
 * of every calculation.
 */
export class DatabaseRollupHelper {
  /**
   * Computes a rollup over the values of a property of the related rows. The
   * calculations give the same results as those of a table column.
   *
   * @param target the property the values belong to, or "title".
   * @param values the value of each related row, undefined for a row that has
   * none. Created and updated times are expected as ISO timestamps and
   * created and updated by as user ids, as for a CSV export.
   * @param calculation the calculation to apply.
   * @param lookups the names of the users and documents the values refer to.
   * @returns the result, or null when there is nothing to show or the
   * calculation cannot be used with the type of the target.
   */
  static computeRollup(
    target: DatabaseRollupTarget,
    values: unknown[],
    calculation: DatabaseRollupCalculation,
    lookups: DatabaseRollupLookups = {}
  ): DatabaseRollupValue | null {
    const type = target === "title" ? "title" : target.type;
    if (
      !DatabasePropertyHelper.rollupCalculationsFor(type).includes(calculation)
    ) {
      return null;
    }

    if (calculation === "show_original") {
      return DatabaseRollupHelper.showOriginal(target, values, lookups);
    }
    return DatabaseRollupHelper.calculate(type, values, calculation);
  }

  /**
   * Converts the value of a rollup to the text of a CSV cell.
   *
   * @param value the value of the rollup.
   * @returns the text, empty when the rollup has no value.
   */
  static formatText(value: DatabaseRollupValue | null): string {
    switch (value?.kind) {
      case "items":
        return value.items.map((item) => item.text).join(", ");
      case "number":
        return String(value.value);
      case "percent":
        return `${value.value}%`;
      case "date":
        return formatCsvValue({ type: DatabasePropertyType.Date }, value.value);
      default:
        return "";
    }
  }

  private static showOriginal(
    target: DatabaseRollupTarget,
    values: unknown[],
    lookups: DatabaseRollupLookups
  ): DatabaseRollupValue | null {
    const items: { text: string; color?: string }[] = [];

    for (const value of values) {
      if (DatabasePropertyHelper.isEmpty(value)) {
        continue;
      }
      if (target === "title") {
        if (typeof value === "string") {
          items.push({ text: value });
        }
        continue;
      }
      items.push(...DatabaseRollupHelper.itemsOf(target, value, lookups));
    }

    return items.length ? { kind: "items", items } : null;
  }

  private static itemsOf(
    property: DatabaseCsvProperty,
    value: unknown,
    lookups: DatabaseRollupLookups
  ): { text: string; color?: string }[] {
    switch (property.type) {
      case DatabasePropertyType.Select:
      case DatabasePropertyType.Status:
      case DatabasePropertyType.MultiSelect: {
        const choices: DatabasePropertyChoice[] =
          property.options?.choices ?? [];
        return DatabaseRollupHelper.toList(value).flatMap((id) => {
          const choice = choices.find((item) => item.id === id);
          return choice
            ? [
                {
                  text: choice.name,
                  ...(choice.color ? { color: choice.color } : {}),
                },
              ]
            : [];
        });
      }

      case DatabasePropertyType.Checkbox:
        return value === true ? [{ text: "✓" }] : [];

      case DatabasePropertyType.Date: {
        const moment = DatabaseRollupHelper.toMoment(value);
        if (!moment) {
          return [];
        }
        const start = moment.start.slice(0, 10);
        const end = moment.end.slice(0, 10);
        return [{ text: end !== start ? `${start} → ${end}` : start }];
      }

      case DatabasePropertyType.CreatedTime:
      case DatabasePropertyType.UpdatedTime: {
        const moment = DatabaseRollupHelper.toMoment(value);
        return moment ? [{ text: moment.start.slice(0, 10) }] : [];
      }

      case DatabasePropertyType.Person:
      case DatabasePropertyType.Relation:
      case DatabasePropertyType.File:
        return DatabaseRollupHelper.nonEmpty(
          (Array.isArray(value) ? value : [value]).map((item) =>
            formatCsvValue(property, [item], lookups)
          )
        );

      default:
        return DatabaseRollupHelper.nonEmpty([
          formatCsvValue(property, value, lookups),
        ]);
    }
  }

  private static nonEmpty(texts: string[]): { text: string }[] {
    return texts.filter(Boolean).map((text) => ({ text }));
  }

  private static calculate(
    type: DatabasePropertyType | "title",
    values: unknown[],
    calculation: DatabaseCalculation
  ): DatabaseRollupValue | null {
    const total = values.length;
    const present = values.filter(
      (value) => !DatabasePropertyHelper.isEmpty(value)
    );
    const number = (value: number | null): DatabaseRollupValue | null =>
      value === null ? null : { kind: "number", value };
    const percent = (part: number): DatabaseRollupValue | null =>
      total
        ? { kind: "percent", value: Math.round((part / total) * 1000) / 10 }
        : null;

    const isTime =
      type === DatabasePropertyType.CreatedTime ||
      type === DatabasePropertyType.UpdatedTime;
    const isDate = type === DatabasePropertyType.Date;
    // Types whose value is a list of ids, a count of values counts each id.
    const holdsIds =
      type === DatabasePropertyType.MultiSelect ||
      type === DatabasePropertyType.Person ||
      type === DatabasePropertyType.Relation ||
      type === DatabasePropertyType.File;
    // Types whose distinct values are compared by the ids they hold.
    const comparesIds =
      holdsIds ||
      type === DatabasePropertyType.Select ||
      type === DatabasePropertyType.Status;
    const checked = values.filter((value) => value === true).length;

    switch (calculation) {
      case DatabaseCalculation.CountAll:
        return number(total);

      case DatabaseCalculation.CountValues:
        return number(
          holdsIds
            ? present.reduce<number>(
                (sum, value) => sum + (Array.isArray(value) ? value.length : 1),
                0
              )
            : present.length
        );

      case DatabaseCalculation.CountUnique: {
        if (comparesIds) {
          return number(
            new Set(
              present.flatMap((value) => DatabaseRollupHelper.toList(value))
            ).size
          );
        }
        if (isDate) {
          return number(
            new Set(
              present.flatMap((value) => {
                const moment = DatabaseRollupHelper.toMoment(value);
                return moment ? [`${moment.start}|${moment.end}`] : [];
              })
            ).size
          );
        }
        return number(
          new Set(
            present.filter(
              (value) => typeof value === "number" || typeof value === "string"
            )
          ).size
        );
      }

      case DatabaseCalculation.CountEmpty:
        return number(total - present.length);

      case DatabaseCalculation.CountNotEmpty:
        return number(present.length);

      case DatabaseCalculation.PercentEmpty:
        return percent(total - present.length);

      case DatabaseCalculation.PercentNotEmpty:
        return percent(present.length);

      case DatabaseCalculation.Sum:
      case DatabaseCalculation.Average:
      case DatabaseCalculation.Median:
      case DatabaseCalculation.Min:
      case DatabaseCalculation.Max:
      case DatabaseCalculation.Range:
        if (isDate || isTime) {
          return DatabaseRollupHelper.calculateMoments(
            present.flatMap(
              (value) => DatabaseRollupHelper.toMoment(value) ?? []
            ),
            calculation
          );
        }
        return number(
          DatabaseRollupHelper.calculateNumbers(present, calculation)
        );

      case DatabaseCalculation.Checked:
        return number(checked);

      case DatabaseCalculation.Unchecked:
        return number(total - checked);

      case DatabaseCalculation.PercentChecked:
        return percent(checked);

      case DatabaseCalculation.PercentUnchecked:
        return percent(total - checked);

      default:
        return null;
    }
  }

  private static calculateNumbers(
    present: unknown[],
    calculation: DatabaseCalculation
  ): number | null {
    const numbers = present
      .filter(
        (value): value is number =>
          typeof value === "number" && Number.isFinite(value)
      )
      .sort((a, b) => a - b);
    if (!numbers.length) {
      return null;
    }

    const min = numbers[0];
    const max = numbers[numbers.length - 1];
    const sum = numbers.reduce((total, value) => total + value, 0);

    switch (calculation) {
      case DatabaseCalculation.Sum:
        return sum;
      case DatabaseCalculation.Average:
        return sum / numbers.length;
      case DatabaseCalculation.Median: {
        // Interpolates between the middle values, as percentile_cont does.
        const middle = (numbers.length - 1) / 2;
        const lower = numbers[Math.floor(middle)];
        const upper = numbers[Math.ceil(middle)];
        return (lower + upper) / 2;
      }
      case DatabaseCalculation.Min:
        return min;
      case DatabaseCalculation.Max:
        return max;
      case DatabaseCalculation.Range:
        return max - min;
      default:
        return null;
    }
  }

  private static calculateMoments(
    moments: Moment[],
    calculation: DatabaseCalculation
  ): DatabaseRollupValue | null {
    if (
      !moments.length ||
      (calculation !== DatabaseCalculation.Min &&
        calculation !== DatabaseCalculation.Max &&
        calculation !== DatabaseCalculation.Range)
    ) {
      return null;
    }

    // The earliest day is where the first range starts and the latest is
    // where the last range ends.
    const earliest = moments.reduce((a, b) => (b.startMs < a.startMs ? b : a));
    const latest = moments.reduce((a, b) => (b.endMs > a.endMs ? b : a));

    switch (calculation) {
      case DatabaseCalculation.Min:
        return {
          kind: "date",
          value: { start: earliest.start, time: earliest.time },
        };
      case DatabaseCalculation.Max:
        return {
          kind: "date",
          value: { start: latest.end, time: latest.time },
        };
      default:
        return {
          kind: "number",
          value: Math.round((latest.endMs - earliest.startMs) / msPerDay),
        };
    }
  }

  /**
   * Reads a date value, or a timestamp of a created or updated time.
   *
   * @param value the stored value.
   * @returns the moments it covers, or undefined if it is not a date.
   */
  private static toMoment(value: unknown): Moment | undefined {
    const input: Partial<DatabaseDateValue> =
      typeof value === "string"
        ? { start: value, time: true }
        : value instanceof Date
          ? { start: value.toISOString(), time: true }
          : typeof value === "object" && value !== null && !Array.isArray(value)
            ? (value as Partial<DatabaseDateValue>)
            : {};
    const { start } = input;
    if (typeof start !== "string") {
      return undefined;
    }
    const end = typeof input.end === "string" ? input.end : start;
    const startMs = Date.parse(start);
    const endMs = Date.parse(end);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
      return undefined;
    }
    return { start, end, time: !!input.time, startMs, endMs };
  }

  private static toList(value: unknown): string[] {
    if (Array.isArray(value)) {
      return value.filter((item): item is string => typeof item === "string");
    }
    return typeof value === "string" ? [value] : [];
  }
}
