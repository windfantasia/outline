import {
  DatabaseCalculation,
  DatabasePropertyType,
  type DatabaseRollupCalculation,
  type DatabaseRollupValue,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { formatNumber } from "./cells/formatNumber";

/** The target of a rollup that stands for the title of the related rows. */
export const rollupTitle = "title";

/** The calculations whose result is a value of the property they read. */
const keepsFormat = new Set<DatabaseRollupCalculation>([
  DatabaseCalculation.Sum,
  DatabaseCalculation.Average,
  DatabaseCalculation.Median,
  DatabaseCalculation.Min,
  DatabaseCalculation.Max,
  DatabaseCalculation.Range,
]);

/**
 * Returns the relation properties of a collection, which a rollup can read.
 *
 * @param properties the properties of the collection.
 * @returns the properties that are relations.
 */
export function relationProperties(
  properties: DatabaseProperty[]
): DatabaseProperty[] {
  return properties.filter(
    (property) => property.type === DatabasePropertyType.Relation
  );
}

/**
 * Tells whether a property is a relation to the collection it belongs to.
 *
 * @param property the property to check.
 * @returns true for a relation whose target is its own collection.
 */
export function isSelfRelation(property: DatabaseProperty): boolean {
  return (
    property.type === DatabasePropertyType.Relation &&
    DatabasePropertyHelper.relationTarget(property) === property.collectionId
  );
}

/**
 * Returns the relation properties that point at the collection they belong
 * to, which are the ones a timeline can draw dependencies with.
 *
 * @param properties the properties of the collection.
 * @returns the relations whose target is their own collection.
 */
export function selfRelationProperties(
  properties: DatabaseProperty[]
): DatabaseProperty[] {
  return properties.filter(isSelfRelation);
}

/**
 * Returns the properties of the related collection a rollup can read. The
 * server refuses rollups, formulas and relations as targets.
 *
 * @param properties the properties of the related collection.
 * @returns the properties that can be the target of a rollup.
 */
export function rollupTargetProperties(
  properties: DatabaseProperty[]
): DatabaseProperty[] {
  return properties.filter(
    (property) =>
      property.type !== DatabasePropertyType.Rollup &&
      property.type !== DatabasePropertyType.Formula &&
      property.type !== DatabasePropertyType.Relation
  );
}

/**
 * Chooses the calculation of a rollup so that it fits what the rollup reads.
 *
 * @param targetType the type of the property that is read, or "title".
 * @param calculation the calculation that is set, if any.
 * @returns the calculation when the type allows it, else the first one the
 * type allows.
 */
export function fitRollupCalculation(
  targetType: DatabasePropertyType | "title",
  calculation: DatabaseRollupCalculation | undefined
): DatabaseRollupCalculation {
  const allowed = DatabasePropertyHelper.rollupCalculationsFor(targetType);
  return calculation && allowed.includes(calculation)
    ? calculation
    : allowed[0];
}

/**
 * Formats the number a rollup results in.
 *
 * @param value the number from the server.
 * @param calculation the calculation of the rollup.
 * @param target the property the rollup reads, none for the title.
 * @returns the text to display, in the format of the property for the
 * calculations that give a value of it.
 */
export function formatRollupNumber(
  value: number,
  calculation: DatabaseRollupCalculation | undefined,
  target: DatabaseProperty | undefined
): string {
  const text = String(Math.round(value * 100) / 100);
  return target && calculation && keepsFormat.has(calculation)
    ? formatNumber(target, text)
    : text;
}

/**
 * Tells whether a rollup has nothing to show, so that cards can skip it.
 *
 * @param value the result of the rollup, if any.
 * @returns true for no result and for a list without items.
 */
export function isRollupEmpty(value: DatabaseRollupValue | null | undefined) {
  return !value || (value.kind === "items" && value.items.length === 0);
}

/**
 * Formats the percentage a rollup results in.
 *
 * @param value the percentage from the server.
 * @returns the text to display, with a percent sign.
 */
export function formatRollupPercent(value: number): string {
  return `${Math.round(value * 100) / 100}%`;
}
