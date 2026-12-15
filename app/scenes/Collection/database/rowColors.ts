import type { DatabaseViewConfig } from "@shared/types";
import {
  matchesDatabaseFilter,
  type DatabaseFilterProperty,
  type DatabaseFilterRow,
} from "@shared/utils/databaseFilterMatcher";

/** The row document, as far as its color needs it. */
export interface ColoredRow {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  createdBy?: { id: string } | null;
  updatedBy?: { id: string } | null;
}

/** Where the properties and values of a database are read from. */
export interface RowColorSource {
  /**
   * Returns the properties of a database.
   *
   * @param databaseId the database.
   * @returns the properties.
   */
  propertiesFor(databaseId: string): DatabaseFilterProperty[];
  /**
   * Returns the value a document holds for a property.
   *
   * @param documentId the document.
   * @param propertyId the property.
   * @returns the value, or undefined if the document has none.
   */
  getValue(documentId: string, propertyId: string): unknown;
}

/**
 * Tells the color a row is given by the color rules of a view: that of the
 * first rule whose condition the row matches, with the meaning the server
 * gives the condition. Rules that refer to a property that was deleted match
 * no row.
 *
 * Values are read from the store when this is called, so a component that is
 * an observer shows the new color as soon as a value changes.
 *
 * @param view the view, with its database and settings.
 * @param row the row document.
 * @param store the store the properties and values are read from, the
 * database store of the app.
 * @returns the color as a hex value, or undefined when no rule matches.
 */
export function rowColor(
  view: { databaseId: string; config: DatabaseViewConfig },
  row: ColoredRow,
  store: RowColorSource
): string | undefined {
  const rules = view.config.colorRules;
  if (!rules?.length) {
    return undefined;
  }
  const properties = new Map(
    store
      .propertiesFor(view.databaseId)
      .map((property) => [property.id, property])
  );
  const filterRow: DatabaseFilterRow = {
    title: row.title,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    createdById: row.createdBy?.id,
    updatedById: row.updatedBy?.id,
    value: (propertyId) => store.getValue(row.id, propertyId),
  };
  return rules.find((rule) =>
    matchesDatabaseFilter(rule.filter, filterRow, properties)
  )?.color;
}

/**
 * Turns a color of a row into a background that keeps the text of the row
 * readable, as the chips of choices tint their background with their color.
 *
 * @param color the color as a hex value of six digits.
 * @param isDark whether the dark theme is used, where the tint is stronger.
 * @returns the background as a hex value with an alpha channel, or the color
 * as it is when it is not a hex value of six digits.
 */
export function rowColorBackground(color: string, isDark: boolean): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
    return color;
  }
  return `${color}${isDark ? "33" : "1f"}`;
}
