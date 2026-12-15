/* oxlint-disable no-control-regex */

/**
 * Helper class for CSV operations.
 */
export class CSVHelper {
  /**
   * Sanitizes a value for CSV output.
   *
   * @param value The value to sanitize.
   * @returns The sanitized value.
   */
  public static sanitizeValue(value: string): string {
    if (!value) {
      return "";
    }

    return (
      value
        .toString()
        // Control characters (excluding tab, newline, and carriage return)
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu, "")
        // Zero-width spaces
        .replace(/[\u200B-\u200D\uFEFF]/g, "")
        // Bidirectional control
        .replace(/[\u202A-\u202E\u2066-\u2069]/g, "")
        // Formula triggers, last so that removed characters cannot hide one
        .replace(/^([+\-=@∑√∏<>＜＞≤≥＝≠±÷×])/u, "'$1")
    );
  }

  /**
   * Escapes a CSV field value by wrapping it in quotes if necessary.
   *
   * @param value The value to escape.
   * @returns The escaped value.
   */
  public static escapeCSVField(value: unknown): string {
    if (value === null || value === undefined) {
      return "";
    }

    const stringValue =
      typeof value === "object"
        ? JSON.stringify(value)
        : String(value as string | number | boolean);

    // If the value contains comma, quote, or line break, wrap it in quotes and escape internal quotes
    if (
      stringValue.includes(",") ||
      stringValue.includes('"') ||
      stringValue.includes("\n") ||
      stringValue.includes("\r")
    ) {
      return `"${stringValue.replace(/"/g, '""')}"`;
    }

    return stringValue;
  }

  /**
   * Converts an array of objects to CSV format.
   *
   * @param data Array of objects to convert.
   * @param headers Array of header names in the desired order.
   * @returns CSV string.
   */
  public static convertToCSV<T extends Record<string, unknown>>(
    data: T[],
    headers: (keyof T)[]
  ): string {
    if (data.length === 0) {
      return (
        headers
          .map((h) => String(h))
          .map((h) => this.escapeCSVField(this.sanitizeValue(h)))
          .join(",") + "\n"
      );
    }

    const headerRow = headers
      .map((h) => String(h))
      .map((h) => this.escapeCSVField(this.sanitizeValue(h)))
      .join(",");

    const dataRows = data.map((row) =>
      headers
        .map((header) => {
          const value = row[header];
          const stringValue =
            value === null || value === undefined ? "" : String(value);
          return this.escapeCSVField(this.sanitizeValue(stringValue));
        })
        .join(",")
    );

    return [headerRow, ...dataRows].join("\n");
  }
}

/**
 * Decodes the bytes of a CSV file. Files are read as UTF-8, and as the Korean
 * code page 949 when they are not valid UTF-8, which is what Excel writes on
 * a Korean system unless "CSV UTF-8" is chosen.
 *
 * @param data the contents of the file.
 * @returns the text, without a byte order mark.
 */
export function decodeCsv(data: ArrayBuffer | Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    // The label covers the whole of code page 949 in the encoding standard.
    return new TextDecoder("euc-kr").decode(data);
  }
}

const csvDelimiters = [",", ";", "\t"];

/**
 * Picks the delimiter of a CSV file as the one of comma, semicolon and tab
 * that appears most often in its first line, outside quoted fields.
 *
 * @param text the contents of the file.
 * @returns the delimiter, a comma when none appears.
 */
function detectDelimiter(text: string): string {
  const counts = new Map(csvDelimiters.map((delimiter) => [delimiter, 0]));
  let quoted = false;

  for (const char of text) {
    if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && (char === "\n" || char === "\r")) {
      break;
    } else if (!quoted && counts.has(char)) {
      counts.set(char, (counts.get(char) ?? 0) + 1);
    }
  }

  let best = ",";
  let bestCount = 0;
  for (const [delimiter, count] of counts) {
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Parses CSV text as described by RFC 4180: fields can be quoted, and quoted
 * fields can contain delimiters, line breaks and doubled quotes. Lines end
 * with CRLF or LF, a leading byte order mark is ignored and the delimiter is
 * detected from the first line. Lines without any content are skipped.
 *
 * @param text the CSV text.
 * @returns the rows, each a list of field values.
 */
export function parseCsv(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const delimiter = detectDelimiter(source);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  // Whether anything was read for the current line, a quoted empty field
  // counts so that "" is kept as a row but a blank line is not.
  let touched = false;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    if (touched || row.length) {
      endField();
      rows.push(row);
    }
    row = [];
    touched = false;
  };

  for (let i = 0; i < source.length; i++) {
    const char = source[i];

    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
      touched = true;
    } else if (char === delimiter) {
      touched = true;
      endField();
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && source[i + 1] === "\n") {
        i++;
      }
      endRow();
    } else {
      touched = true;
      field += char;
    }
  }
  endRow();

  return rows;
}

const csvSpecial = /[",\r\n]/;

/**
 * Writes rows as CSV text, quoting only the fields that need it. Lines end
 * with CRLF and the text starts with a UTF-8 byte order mark, so that
 * spreadsheet applications detect the encoding.
 *
 * @param rows the rows, each a list of field values.
 * @returns the CSV text.
 */
export function toCsv(rows: string[][]): string {
  const lines = rows.map((row) =>
    row
      .map((field) =>
        csvSpecial.test(field) ? `"${field.replace(/"/g, '""')}"` : field
      )
      .join(",")
  );
  return `﻿${lines.map((line) => `${line}\r\n`).join("")}`;
}

/**
 * Prevents spreadsheet applications from running a text value as a formula,
 * by prefixing values that start with a character that begins one. Not meant
 * for numbers, which would turn negative values into text.
 *
 * @param text the text to escape.
 * @returns the text, prefixed with an apostrophe when needed.
 */
export function escapeFormula(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}
