import { DatabasePropertyType } from "@shared/types";
import type { JSONValue } from "@shared/types/prosemirror";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import {
  parseCsvValue,
  type DatabaseCsvLookups,
} from "@shared/utils/DatabaseCsvHelper";
import type { DatabaseProperty } from "~/stores/DatabaseStore";

/** Where the values of a CSV column go. */
export type CsvTarget =
  | { kind: "title" }
  | { kind: "property"; propertyId: string }
  | { kind: "new" }
  | { kind: "skip" };

/** A row ready to be sent to the server. */
export type CsvImportRow = {
  /** The title of the document. */
  title: string;
  /** The converted values by property id. */
  values: Record<string, JSONValue>;
};

/** The rows built from a table, and the choices they need that do not exist. */
export type CsvBuildResult = {
  /** The rows, without the values that could not be read yet. */
  rows: CsvImportRow[];
  /** The names of choices to create, by id of the property. */
  newChoices: Record<string, string[]>;
};

const titleNames = new Set(["name", "이름", "제목", "title"]);

/**
 * Whether values can be imported into a property of this type. Relations,
 * files and values the server maintains are never imported.
 *
 * @param type the type of the property.
 * @returns true when a CSV column can be put in the property.
 */
export function isImportable(type: DatabasePropertyType): boolean {
  return (
    type !== DatabasePropertyType.Relation &&
    type !== DatabasePropertyType.File &&
    !DatabasePropertyHelper.isComputed(type)
  );
}

/**
 * The properties a CSV column can be put in.
 *
 * @param properties the properties of the collection.
 * @returns the importable ones, in the same order.
 */
export function importableProperties(
  properties: DatabaseProperty[]
): DatabaseProperty[] {
  return properties.filter((property) => isImportable(property.type));
}

/**
 * Chooses where each column goes: the column named like the title, or the first
 * column, is the title, columns named like an importable property go to it, and
 * the rest become new text properties. Empty headers are not imported.
 *
 * @param headers the names of the columns, from the first row of the file.
 * @param properties the properties of the collection.
 * @returns one target per column.
 */
export function guessMapping(
  headers: string[],
  properties: DatabaseProperty[]
): CsvTarget[] {
  const titleIndex = Math.max(
    0,
    headers.findIndex((header) => titleNames.has(header.trim().toLowerCase()))
  );
  const candidates = importableProperties(properties);
  const used = new Set<string>();

  return headers.map((header, index): CsvTarget => {
    if (index === titleIndex) {
      return { kind: "title" };
    }
    const name = header.trim().toLowerCase();
    if (name === "") {
      return { kind: "skip" };
    }
    const match = candidates.find(
      (property) =>
        !used.has(property.id) && property.name.trim().toLowerCase() === name
    );
    if (match) {
      used.add(match.id);
      return { kind: "property", propertyId: match.id };
    }
    return { kind: "new" };
  });
}

/**
 * Takes the rows after the header that hold some text.
 *
 * @param table the parsed file including the header row.
 * @returns the data rows.
 */
export function dataRows(table: string[][]): string[][] {
  return table.slice(1).filter((row) => row.some((cell) => cell.trim() !== ""));
}

/**
 * Converts the rows of a CSV file to rows to create. Cells that are empty or
 * cannot be read as their property are left out. Cells that name choices the
 * property does not have are reported in newChoices, and are read once the
 * choices exist, by building the rows again.
 *
 * @param table the parsed file including the header row.
 * @param mapping where each column goes, new properties already created and
 * turned into property targets.
 * @param properties the properties of the collection.
 * @param lookups the users that person cells are matched against.
 * @returns the rows and the choices to create first.
 */
export function buildRows(
  table: string[][],
  mapping: CsvTarget[],
  properties: DatabaseProperty[],
  lookups: DatabaseCsvLookups = {}
): CsvBuildResult {
  const byId = new Map(properties.map((property) => [property.id, property]));
  const newChoices: Record<string, string[]> = {};
  const rows: CsvImportRow[] = [];

  for (const cells of dataRows(table)) {
    const row: CsvImportRow = { title: "", values: {} };
    mapping.forEach((target, index) => {
      const text = (cells[index] ?? "").trim();
      if (target.kind === "title") {
        row.title = text;
        return;
      }
      if (target.kind !== "property" || text === "") {
        return;
      }
      const property = byId.get(target.propertyId);
      if (!property || !isImportable(property.type)) {
        return;
      }
      const parsed = parseCsvValue(property, text, lookups);
      if (parsed.newChoices?.length) {
        const names = (newChoices[property.id] ??= []);
        for (const name of parsed.newChoices) {
          if (!names.includes(name)) {
            names.push(name);
          }
        }
      }
      if (parsed.value !== undefined) {
        row.values[property.id] = parsed.value as JSONValue;
      }
    });
    rows.push(row);
  }
  return { rows, newChoices };
}
