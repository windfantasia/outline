import { DatabasePropertyType } from "@shared/types";
import type { DatabaseProperty } from "~/stores/DatabaseStore";

/**
 * Formats a number as the property is set to display it.
 *
 * @param property the property the number is a value of.
 * @param text the number as text, returned as is for other property types.
 * @returns the text to display.
 */
export function formatNumber(property: DatabaseProperty, text: string) {
  if (property.type !== DatabasePropertyType.Number || text === "") {
    return text;
  }
  const number = Number(text);
  switch (property.options.numberFormat) {
    case "comma":
      return number.toLocaleString();
    case "percent":
      return `${number}%`;
    default:
      return text;
  }
}
