import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import { FileImportError } from "@server/errors";
import ZipHelper from "@server/utils/ZipHelper";

/** The limits a spreadsheet file is read within. */
export type XlsxReadLimits = {
  /** The maximum number of entries in the archive. */
  maxEntries: number;
  /** The maximum uncompressed size of one entry that is read, in bytes. */
  maxEntrySize: number;
  /** The maximum uncompressed size of all entries that are read, in bytes. */
  maxTotalSize: number;
  /** The maximum number of rows, including the header, that hold text. */
  maxRows: number;
  /** The maximum number of columns that hold text. */
  maxColumns: number;
};

/** The limits spreadsheet files are read within by default. */
export const xlsxReadLimits: XlsxReadLimits = {
  maxEntries: 1000,
  maxEntrySize: 30 * 1024 * 1024,
  maxTotalSize: 50 * 1024 * 1024,
  maxRows: DatabaseValidation.maxImportRows + 1,
  maxColumns: 200,
};

/** A token of an XML document. */
type XmlToken =
  | {
      type: "open";
      /** The name of the element without its namespace prefix. */
      name: string;
      attributes: Map<string, string>;
      selfClosing: boolean;
    }
  | { type: "close"; name: string }
  | { type: "text"; text: string };

const namedEntities: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

/**
 * Replaces the entity and character references of XML text. Only the five
 * predefined entities and numeric references are known.
 *
 * @param text the raw text.
 * @returns the text with references replaced.
 * @throws {FileImportError} if the text refers to another entity.
 */
function decodeEntities(text: string): string {
  if (!text.includes("&")) {
    return text;
  }
  return text.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g,
    (_, name: string) => {
      if (name.startsWith("#")) {
        const code = name.startsWith("#x")
          ? parseInt(name.slice(2), 16)
          : parseInt(name.slice(1), 10);
        if (!Number.isFinite(code) || code < 1 || code > 0x10ffff) {
          throw FileImportError("The spreadsheet holds an invalid character");
        }
        return String.fromCodePoint(code);
      }
      const value = namedEntities[name];
      if (value === undefined) {
        throw FileImportError("The spreadsheet refers to an unknown entity");
      }
      return value;
    }
  );
}

/**
 * Removes the namespace prefix of a name.
 *
 * @param name the qualified name.
 * @returns the local name.
 */
function localName(name: string): string {
  const index = name.indexOf(":");
  return index === -1 ? name : name.slice(index + 1);
}

/**
 * Reads an XML document as a sequence of tokens. Document type declarations
 * are refused, so that no entity is ever defined or loaded from elsewhere.
 *
 * @param xml the document.
 * @yields the elements and text of the document, in order.
 * @throws {FileImportError} if the document declares a type or is malformed.
 */
function* tokenizeXml(xml: string): Generator<XmlToken> {
  let index = 0;
  const length = xml.length;
  const malformed = () =>
    FileImportError("The spreadsheet holds a malformed part");

  while (index < length) {
    const next = xml.indexOf("<", index);
    const end = next === -1 ? length : next;
    if (end > index) {
      yield { type: "text", text: decodeEntities(xml.slice(index, end)) };
    }
    if (next === -1) {
      return;
    }
    index = next;

    if (xml.startsWith("<?", index)) {
      const close = xml.indexOf("?>", index + 2);
      if (close === -1) {
        throw malformed();
      }
      index = close + 2;
      continue;
    }
    if (xml.startsWith("<!--", index)) {
      const close = xml.indexOf("-->", index + 4);
      if (close === -1) {
        throw malformed();
      }
      index = close + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", index)) {
      const close = xml.indexOf("]]>", index + 9);
      if (close === -1) {
        throw malformed();
      }
      yield { type: "text", text: xml.slice(index + 9, close) };
      index = close + 3;
      continue;
    }
    if (xml.startsWith("<!", index)) {
      // DOCTYPE, ENTITY and other declarations are never processed.
      throw FileImportError(
        "The spreadsheet holds a document type declaration, which is not supported"
      );
    }

    // Finds the end of the tag, skipping quoted attribute values.
    let cursor = index + 1;
    let quote: string | null = null;
    while (cursor < length) {
      const char = xml[cursor];
      if (quote) {
        if (char === quote) {
          quote = null;
        }
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === ">") {
        break;
      }
      cursor++;
    }
    if (cursor >= length) {
      throw malformed();
    }
    const body = xml.slice(index + 1, cursor);
    index = cursor + 1;

    if (body.startsWith("/")) {
      yield { type: "close", name: localName(body.slice(1).trim()) };
      continue;
    }
    const selfClosing = body.endsWith("/");
    const content = selfClosing ? body.slice(0, -1) : body;
    const nameMatch = /^[^\s/>]+/.exec(content);
    if (!nameMatch) {
      throw malformed();
    }
    const attributes = new Map<string, string>();
    // A name is only looked for after a space, as otherwise a long tag without
    // attributes would be searched again from each of its characters.
    const pattern = /(?:^|\s)([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    const rest = content.slice(nameMatch[0].length);
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(rest)) !== null) {
      attributes.set(match[1], decodeEntities(match[2] ?? match[3] ?? ""));
    }
    yield {
      type: "open",
      name: localName(nameMatch[0]),
      attributes,
      selfClosing,
    };
  }
}

/**
 * Reads an attribute by its local name, whatever its namespace prefix.
 *
 * @param attributes the attributes of an element.
 * @param name the local name of the attribute.
 * @returns the value, undefined if the element has no such attribute.
 */
function attribute(
  attributes: Map<string, string>,
  name: string
): string | undefined {
  const direct = attributes.get(name);
  if (direct !== undefined) {
    return direct;
  }
  for (const [key, value] of attributes) {
    if (localName(key) === name) {
      return value;
    }
  }
  return undefined;
}

/** A relationship of a part of the package. */
type Relationship = { id: string; type: string; target: string };

/**
 * Reads the relationships of a part.
 *
 * @param xml the relationships part.
 * @returns the relationships.
 */
function readRelationships(xml: string): Relationship[] {
  const relationships: Relationship[] = [];
  for (const token of tokenizeXml(xml)) {
    if (token.type === "open" && token.name === "Relationship") {
      relationships.push({
        id: token.attributes.get("Id") ?? "",
        type: token.attributes.get("Type") ?? "",
        target: token.attributes.get("Target") ?? "",
      });
    }
  }
  return relationships;
}

/**
 * Resolves the target of a relationship of the workbook to the path of a part.
 *
 * @param target the target, relative to the folder of the workbook or absolute.
 * @returns the path in the archive, undefined if it leaves the archive.
 */
function resolveTarget(target: string): string | undefined {
  const segments = target.startsWith("/") ? [] : ["xl"];
  for (const segment of target.split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (!segments.length) {
        return undefined;
      }
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return segments.join("/");
}

/** The built-in number formats that show dates or times. */
const dateFormatIds = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

/** The maximum length of a number format in a spreadsheet application. */
const maxFormatCodeLength = 255;

/**
 * Whether a custom number format shows a date or a time.
 *
 * @param code the code of the format.
 * @returns true if the format shows a date or a time.
 */
function isDateFormatCode(code: string): boolean {
  if (code.length > maxFormatCodeLength) {
    return false;
  }
  const stripped = code
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/_./g, "")
    .replace(/\*./g, "");
  return /[dmyhs]/i.test(stripped) && !/general/i.test(stripped);
}

/**
 * Reads which cell styles show dates.
 *
 * @param xml the styles part.
 * @returns the indexes of the cell styles that show dates.
 */
function readDateStyles(xml: string): Set<number> {
  const customFormats = new Map<number, string>();
  const formatOfStyle: number[] = [];
  let inCellStyles = false;
  for (const token of tokenizeXml(xml)) {
    if (token.type === "open") {
      if (token.name === "numFmt") {
        customFormats.set(
          Number(token.attributes.get("numFmtId")),
          token.attributes.get("formatCode") ?? ""
        );
      } else if (token.name === "cellXfs") {
        inCellStyles = !token.selfClosing;
      } else if (token.name === "xf" && inCellStyles) {
        formatOfStyle.push(Number(token.attributes.get("numFmtId") ?? 0));
      }
    } else if (token.type === "close" && token.name === "cellXfs") {
      inCellStyles = false;
    }
  }

  const styles = new Set<number>();
  formatOfStyle.forEach((formatId, index) => {
    const code = customFormats.get(formatId);
    if (
      code !== undefined ? isDateFormatCode(code) : dateFormatIds.has(formatId)
    ) {
      styles.add(index);
    }
  });
  return styles;
}

/**
 * Reads the text of rich or plain text, leaving out phonetic runs.
 *
 * @param tokens the tokens, positioned after the opening element.
 * @param closing the name of the element that ends the text.
 * @returns the text.
 */
function readText(tokens: Iterator<XmlToken>, closing: string): string {
  let text = "";
  let inText = false;
  let phonetic = 0;
  for (let item = tokens.next(); !item.done; item = tokens.next()) {
    const token = item.value;
    if (token.type === "open") {
      if (token.name === "rPh") {
        phonetic += token.selfClosing ? 0 : 1;
      } else if (token.name === "t" && !token.selfClosing) {
        inText = true;
      }
    } else if (token.type === "close") {
      if (token.name === closing) {
        return text;
      }
      if (token.name === "rPh") {
        phonetic--;
      } else if (token.name === "t") {
        inText = false;
      }
    } else if (inText && phonetic === 0) {
      text += token.text;
    }
  }
  return text;
}

/**
 * Reads the shared strings of a workbook.
 *
 * @param xml the shared strings part.
 * @returns the strings, by index.
 */
function readSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const tokens = tokenizeXml(xml);
  for (let item = tokens.next(); !item.done; item = tokens.next()) {
    const token = item.value;
    if (token.type === "open" && token.name === "si") {
      strings.push(token.selfClosing ? "" : readText(tokens, "si"));
    }
  }
  return strings;
}

/**
 * Converts a number to text as a spreadsheet shows it, without the noise of
 * binary fractions.
 *
 * @param value the number.
 * @returns the text.
 */
function numberText(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) {
    return String(value);
  }
  return String(Number(value.toPrecision(15)));
}

/**
 * Converts the serial number of a date to text.
 *
 * @param serial the number of days since the epoch of the workbook.
 * @param date1904 whether the workbook counts from 1904.
 * @returns the day as yyyy-MM-dd, or the moment as yyyy-MM-ddTHH:mm:ss.
 */
function serialText(serial: number, date1904: boolean): string {
  // The number of days between the epoch of the workbook and the Unix epoch.
  const offset = date1904 ? 24107 : 25569;
  const seconds = Math.round((serial - offset) * 86_400);
  const date = new Date(seconds * 1000);
  if (isNaN(date.getTime())) {
    return numberText(serial);
  }
  const iso = date.toISOString();
  return ((seconds % 86_400) + 86_400) % 86_400 === 0
    ? iso.slice(0, 10)
    : iso.slice(0, 19);
}

/**
 * Converts the letters and digits of a cell reference to its position.
 *
 * @param reference the reference, as B3.
 * @returns the indexes of the column and the row from zero, undefined if the
 * reference cannot be read.
 */
function parseReference(
  reference: string
): { column: number; row?: number } | undefined {
  const match = /^\$?([A-Za-z]{1,3})\$?(\d*)$/.exec(reference);
  if (!match) {
    return undefined;
  }
  let column = 0;
  for (const char of match[1].toUpperCase()) {
    column = column * 26 + (char.charCodeAt(0) - 64);
  }
  return {
    column: column - 1,
    row: match[2] ? Number(match[2]) - 1 : undefined,
  };
}

/** What a worksheet is read with. */
type SheetContext = {
  sharedStrings: string[];
  dateStyles: Set<number>;
  date1904: boolean;
  limits: XlsxReadLimits;
};

/**
 * Reads the cells of a worksheet as text. Rows and columns beyond the limits
 * that hold text stop the reading at once.
 *
 * @param xml the worksheet part.
 * @param context the strings, styles and limits to read with.
 * @returns the rows, from the first row that holds text.
 * @throws {FileImportError} if the sheet holds too many rows or columns.
 */
function readSheet(xml: string, context: SheetContext): string[][] {
  const { sharedStrings, dateStyles, date1904, limits } = context;
  const rows = new Map<number, string[]>();
  const tokens = tokenizeXml(xml);
  let inSheetData = false;
  let rowIndex = -1;
  let columnCursor = 0;

  const cellText = (
    type: string | undefined,
    style: number,
    value: string,
    inline: string
  ): string => {
    switch (type) {
      case "s":
        return sharedStrings[Number(value)] ?? "";
      case "inlineStr":
        return inline;
      case "b":
        return value.trim() === "1" || value.trim() === "true"
          ? "true"
          : "false";
      case "str":
      case "e":
      case "d":
        return value;
      default: {
        if (value.trim() === "") {
          return "";
        }
        const number = Number(value);
        if (!Number.isFinite(number)) {
          return value;
        }
        return dateStyles.has(style)
          ? serialText(number, date1904)
          : numberText(number);
      }
    }
  };

  for (let item = tokens.next(); !item.done; item = tokens.next()) {
    const token = item.value;
    if (token.type === "close" && token.name === "sheetData") {
      break;
    }
    if (token.type !== "open") {
      continue;
    }
    if (token.name === "sheetData") {
      inSheetData = !token.selfClosing;
      continue;
    }
    if (!inSheetData) {
      continue;
    }
    if (token.name === "row") {
      const declared = Number(token.attributes.get("r"));
      rowIndex =
        Number.isInteger(declared) && declared > 0
          ? declared - 1
          : rowIndex + 1;
      columnCursor = 0;
      continue;
    }
    if (token.name !== "c") {
      continue;
    }

    const reference = parseReference(token.attributes.get("r") ?? "");
    const column = reference?.column ?? columnCursor;
    const row = reference?.row ?? Math.max(rowIndex, 0);
    rowIndex = row;
    columnCursor = column + 1;
    if (token.selfClosing) {
      continue;
    }

    // Formulas are not read, only the value they last gave.
    let value = "";
    let inline = "";
    let inValue = false;
    for (let inner = tokens.next(); !inner.done; inner = tokens.next()) {
      const part = inner.value;
      if (part.type === "close") {
        if (part.name === "c") {
          break;
        }
        if (part.name === "v") {
          inValue = false;
        }
      } else if (part.type === "open") {
        if (part.name === "v" && !part.selfClosing) {
          inValue = true;
        } else if (part.name === "is" && !part.selfClosing) {
          inline = readText(tokens, "is");
        }
      } else if (inValue) {
        value += part.text;
      }
    }

    const text = cellText(
      token.attributes.get("t"),
      Number(token.attributes.get("s") ?? 0),
      value,
      inline
    );
    if (text === "") {
      continue;
    }
    if (row >= limits.maxRows) {
      throw FileImportError(
        `The spreadsheet has too many rows - the maximum is ${limits.maxRows - 1}`
      );
    }
    if (column >= limits.maxColumns) {
      throw FileImportError(
        `The spreadsheet has too many columns - the maximum is ${limits.maxColumns}`
      );
    }
    const cells = rows.get(row) ?? [];
    cells[column] = text;
    rows.set(row, cells);
  }

  if (!rows.size) {
    return [];
  }
  const indexes = [...rows.keys()];
  const first = Math.min(...indexes);
  const last = Math.max(...indexes);
  let width = 0;
  for (const cells of rows.values()) {
    width = Math.max(width, cells.length);
  }
  const table: string[][] = [];
  for (let index = first; index <= last; index++) {
    const cells = rows.get(index) ?? [];
    table.push(
      Array.from({ length: width }, (_, column) => cells[column] ?? "")
    );
  }
  return table;
}

/**
 * Reads the entries of an archive that are named, within the limits.
 *
 * @param source the path of the file or its contents.
 * @param names the paths of the entries to read.
 * @param limits the limits to read within.
 * @param budget the uncompressed bytes that may still be read.
 * @returns the text of the entries found, by path, and the bytes read.
 */
async function readEntries(
  source: string | Buffer,
  names: Set<string>,
  limits: XlsxReadLimits,
  budget: number
): Promise<{ entries: Map<string, string>; read: number }> {
  const entries = new Map<string, string>();
  let read = 0;
  await ZipHelper.walk(
    source,
    async (entry) => {
      if (entry.isDirectory || !names.has(entry.fileName)) {
        return;
      }
      if (entries.has(entry.fileName)) {
        throw FileImportError("The spreadsheet holds a part twice");
      }
      const buffer = await entry.readBuffer(limits.maxEntrySize);
      read += buffer.length;
      entries.set(entry.fileName, buffer.toString("utf8"));
    },
    { maxEntries: limits.maxEntries, maxTotalSize: budget }
  );
  return { entries, read };
}

/**
 * Reads the first sheet of a spreadsheet file in the xlsx format as rows of
 * text, in the shape of a parsed CSV file. Numbers are written as a
 * spreadsheet shows them, cells shown as dates as yyyy-MM-dd or, with a time,
 * as yyyy-MM-ddTHH:mm:ss, and booleans as true or false. Only the parts that
 * are needed are read, and every limit is checked while the archive is read.
 *
 * @param source the path of the file or its contents.
 * @param overrides limits to read within instead of the defaults.
 * @returns the rows, the first of which is the header.
 * @throws {FileImportError} if the file is not a spreadsheet or exceeds a limit.
 */
export async function readXlsx(
  source: string | Buffer,
  overrides: Partial<XlsxReadLimits> = {}
): Promise<string[][]> {
  const limits = { ...xlsxReadLimits, ...overrides };
  const notSpreadsheet = () =>
    FileImportError("The file is not a spreadsheet in the xlsx format");

  const first = await readEntries(
    source,
    new Set([
      "[Content_Types].xml",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
    ]),
    limits,
    limits.maxTotalSize
  );
  const workbookXml = first.entries.get("xl/workbook.xml");
  const relsXml = first.entries.get("xl/_rels/workbook.xml.rels");
  if (
    !first.entries.has("[Content_Types].xml") ||
    workbookXml === undefined ||
    relsXml === undefined
  ) {
    throw notSpreadsheet();
  }

  let sheetId: string | undefined;
  let date1904 = false;
  for (const token of tokenizeXml(workbookXml)) {
    if (token.type !== "open") {
      continue;
    }
    if (token.name === "workbookPr") {
      const value = token.attributes.get("date1904");
      date1904 = value === "1" || value === "true";
    } else if (token.name === "sheet" && sheetId === undefined) {
      sheetId = attribute(token.attributes, "id");
    }
  }
  const relationships = readRelationships(relsXml);
  const targetOf = (match: (item: Relationship) => boolean) => {
    const found = relationships.find(match);
    return found ? resolveTarget(found.target) : undefined;
  };
  const sheetPath = targetOf((item) => item.id === sheetId);
  if (!sheetId || !sheetPath) {
    throw notSpreadsheet();
  }
  const sharedStringsPath = targetOf((item) =>
    item.type.endsWith("/sharedStrings")
  );
  const stylesPath = targetOf((item) => item.type.endsWith("/styles"));

  const second = await readEntries(
    source,
    new Set(
      [sheetPath, sharedStringsPath, stylesPath].filter(
        (path): path is string => !!path
      )
    ),
    limits,
    limits.maxTotalSize - first.read
  );
  const sheetXml = second.entries.get(sheetPath);
  if (sheetXml === undefined) {
    throw notSpreadsheet();
  }
  const sharedStringsXml = sharedStringsPath
    ? second.entries.get(sharedStringsPath)
    : undefined;
  const stylesXml = stylesPath ? second.entries.get(stylesPath) : undefined;

  return readSheet(sheetXml, {
    sharedStrings: sharedStringsXml ? readSharedStrings(sharedStringsXml) : [],
    dateStyles: stylesXml ? readDateStyles(stylesXml) : new Set(),
    date1904,
    limits,
  });
}
