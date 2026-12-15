/**
 * The colors of a database: those the choices of a select, multi-select or
 * status property cycle through, which are also the colors a color rule of a
 * view can give to rows. Hex values in lower case.
 */
export const databaseChoiceColors = [
  "#4e5ba6",
  "#2f9e6f",
  "#d98a1f",
  "#c84b4b",
  "#8b5cc9",
  "#2b8fb3",
  "#7a8699",
];

/** The most color rules a view of a database can have. */
export const maxDatabaseColorRules = 20;

/**
 * Whether a color is one of the colors of a database.
 *
 * @param color the color as a hex value, in any case.
 * @returns true if the color is in the palette.
 */
export function isDatabaseChoiceColor(color: string): boolean {
  return databaseChoiceColors.includes(color.toLowerCase());
}
