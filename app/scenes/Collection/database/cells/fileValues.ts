import type { DatabaseFileValue, DatabasePropertyValue } from "@shared/types";

/**
 * Narrows the value of a file property to its files. The value type of the
 * store does not include file arrays, so this checks the shape of each entry.
 *
 * @param value the stored value of a property.
 * @returns the files, empty when the value holds none.
 */
export function fileValues(value: unknown): DatabaseFileValue[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is DatabaseFileValue =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as DatabaseFileValue).id === "string" &&
      typeof (item as DatabaseFileValue).name === "string"
  );
}

/**
 * Returns the address a file is downloaded from.
 *
 * @param file the file.
 * @returns the path of the attachment redirect.
 */
export function fileUrl(file: DatabaseFileValue): string {
  return `/api/attachments.redirect?id=${encodeURIComponent(file.id)}`;
}

/**
 * Converts files to the value type the cells pass around. File arrays are
 * accepted by the server but are not a member of the shared value type.
 *
 * @param files the files to store.
 * @returns the value to hand to onChange.
 */
export function toFileValue(files: DatabaseFileValue[]): DatabasePropertyValue {
  return files as unknown as DatabasePropertyValue;
}
