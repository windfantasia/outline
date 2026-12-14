/** The narrowest a column can be made, in pixels. */
export const minColumnWidth = 60;

/** The widest a column can be made, in pixels. */
export const maxColumnWidth = 800;

/** The width of a column that was not resized, in pixels. */
export const defaultColumnWidth = 160;

/** The width of the title column when it was not resized, in pixels. */
export const defaultTitleWidth = 240;

/**
 * Keeps a column width within the allowed range.
 *
 * @param width the width in pixels.
 * @returns the width, rounded and limited to the range.
 */
export const clampColumnWidth = (width: number) =>
  Math.min(maxColumnWidth, Math.max(minColumnWidth, Math.round(width)));

/**
 * Returns the width of a column.
 *
 * @param widths the saved widths, by property id or "title".
 * @param key the property id, or "title".
 * @returns the saved width, or the default one.
 */
export const columnWidthOf = (
  widths: Record<string, number> | undefined,
  key: string
) =>
  widths?.[key] ?? (key === "title" ? defaultTitleWidth : defaultColumnWidth);

/**
 * Returns the properties to display as columns, in display order.
 *
 * @param properties the properties of the collection in schema order.
 * @param visibleIds the saved ids of the properties to show, in order. All
 * properties are shown when unset, and ids of deleted properties are ignored.
 * @returns the properties to show.
 */
export function visibleProperties<T extends { id: string }>(
  properties: T[],
  visibleIds?: string[]
): T[] {
  if (!visibleIds) {
    return properties;
  }
  const byId = new Map(properties.map((property) => [property.id, property]));
  const seen = new Set<string>();
  const result: T[] = [];
  for (const id of visibleIds) {
    const property = byId.get(id);
    if (property && !seen.has(id)) {
      seen.add(id);
      result.push(property);
    }
  }
  return result;
}

/**
 * Shows or hides a property.
 *
 * @param properties the properties of the collection in schema order.
 * @param visibleIds the saved ids of the properties to show, if any.
 * @param id the property to show or hide.
 * @param visible whether the property is to be shown, at the end if so.
 * @returns the ids of the properties to show, in order.
 */
export function setPropertyVisible(
  properties: { id: string }[],
  visibleIds: string[] | undefined,
  id: string,
  visible: boolean
): string[] {
  const current = visibleProperties(properties, visibleIds).map((p) => p.id);
  const others = current.filter((item) => item !== id);
  return visible ? [...others, id] : others;
}

/**
 * Moves a shown property earlier or later among the shown ones.
 *
 * @param properties the properties of the collection in schema order.
 * @param visibleIds the saved ids of the properties to show, if any.
 * @param id the property to move.
 * @param offset -1 to move it earlier, 1 to move it later.
 * @returns the ids of the properties to show, in order.
 */
export function movePropertyId(
  properties: { id: string }[],
  visibleIds: string[] | undefined,
  id: string,
  offset: -1 | 1
): string[] {
  const ids = visibleProperties(properties, visibleIds).map((p) => p.id);
  const from = ids.indexOf(id);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= ids.length) {
    return ids;
  }
  [ids[from], ids[to]] = [ids[to], ids[from]];
  return ids;
}
