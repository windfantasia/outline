import type { DatabaseFileValue } from "@shared/types";
import { fileValues } from "./cells/fileValues";

/**
 * Finds the file that is the cover of a gallery card: the first image among
 * the files of a file property. Whether a file is an image is judged as the
 * file cell does, by its content type.
 *
 * @param value the stored value of the file property.
 * @returns the file, or undefined when the value holds no image.
 */
export function coverFile(value: unknown): DatabaseFileValue | undefined {
  return fileValues(value).find(
    (file) =>
      typeof file.contentType === "string" &&
      file.contentType.startsWith("image/")
  );
}
