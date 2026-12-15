import { ZipFile } from "yazl";

/** A cell of a spreadsheet to write, null for an empty cell. */
export type XlsxCell =
  | {
      /** Text, always stored as a string so that it is never a formula. */
      kind: "text";
      value: string;
    }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  | {
      kind: "date";
      /** The moment, or the day at midnight in UTC when time is false. */
      value: Date;
      /** Whether the time of day is shown. */
      time: boolean;
      /** The time zone a moment is shown in, UTC when absent. */
      timeZone?: string;
    }
  | null;

/** The maximum number of characters a spreadsheet cell holds. */
const maxCellLength = 32767;

/** The number of days between the spreadsheet epoch and the Unix epoch. */
const epochOffsetDays = 25569;

/** The style of a date cell, as defined in the styles part. */
const dateStyle = 1;

/** The style of a date and time cell, as defined in the styles part. */
const dateTimeStyle = 2;

/** The style of a header cell, as defined in the styles part. */
const headerStyle = 3;

const mainNamespace =
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const relationshipNamespace =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageRelationshipNamespace =
  "http://schemas.openxmlformats.org/package/2006/relationships";

/** Characters that XML 1.0 does not allow in a document. */
const invalidXmlCharacters =
  /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;

/**
 * Escapes text to be written as the content or attribute of an XML element,
 * removing characters XML does not allow.
 *
 * @param text the text to escape.
 * @returns the escaped text.
 */
export function escapeXml(text: string): string {
  return text
    .replace(invalidXmlCharacters, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Converts the index of a column to its letters, as A, Z or AA.
 *
 * @param index the index of the column, from zero.
 * @returns the letters of the column.
 */
function columnName(index: number): string {
  let name = "";
  let rest = index + 1;
  while (rest > 0) {
    const remainder = (rest - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    rest = Math.floor((rest - 1) / 26);
  }
  return name;
}

/**
 * Reads the time of a moment as shown on a clock in a time zone.
 *
 * @param date the moment.
 * @param timeZone the time zone, UTC when absent or unknown.
 * @returns the time on the clock, in the UTC fields of a date.
 */
function wallClock(date: Date, timeZone?: string): Date {
  if (!timeZone) {
    return date;
  }
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(date);
  } catch {
    return date;
  }
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((item) => item.type === type)?.value ?? 0);
  return new Date(
    Date.UTC(
      part("year"),
      part("month") - 1,
      part("day"),
      part("hour"),
      part("minute"),
      part("second")
    )
  );
}

/**
 * Converts a date to the serial number a spreadsheet stores dates as.
 *
 * @param date the date, read in its UTC fields.
 * @returns the number of days since the spreadsheet epoch.
 */
function toSerial(date: Date): number {
  return date.getTime() / 86_400_000 + epochOffsetDays;
}

/**
 * Writes a cell as XML.
 *
 * @param cell the cell.
 * @param reference the reference of the cell, as B3.
 * @param header whether the cell is in the header row.
 * @returns the XML of the cell, empty for an empty cell.
 */
function cellXml(cell: XlsxCell, reference: string, header: boolean): string {
  if (cell === null) {
    return "";
  }
  const style = header ? ` s="${headerStyle}"` : "";
  switch (cell.kind) {
    case "number":
      if (!Number.isFinite(cell.value)) {
        return cellXml(
          { kind: "text", value: String(cell.value) },
          reference,
          header
        );
      }
      return `<c r="${reference}"${style}><v>${cell.value}</v></c>`;
    case "boolean":
      return `<c r="${reference}" t="b"${style}><v>${cell.value ? 1 : 0}</v></c>`;
    case "date": {
      const time = cell.time
        ? wallClock(cell.value, cell.timeZone)
        : cell.value;
      const serial = toSerial(time);
      if (!Number.isFinite(serial)) {
        return "";
      }
      return `<c r="${reference}" s="${
        cell.time ? dateTimeStyle : dateStyle
      }"><v>${cell.time ? serial : Math.floor(serial)}</v></c>`;
    }
    case "text": {
      const text = escapeXml(cell.value.slice(0, maxCellLength));
      if (!text) {
        return "";
      }
      // Inline strings are never read as formulas, whatever they start with.
      return `<c r="${reference}" t="inlineStr"${style}><is><t xml:space="preserve">${text}</t></is></c>`;
    }
    default:
      return "";
  }
}

/**
 * Writes the worksheet with the rows, the first row frozen as a header.
 *
 * @param rows the rows, the first of which is the header.
 * @returns the XML of the worksheet.
 */
function sheetXml(rows: XlsxCell[][]): string {
  const body = rows
    .map((cells, rowIndex) => {
      const content = cells
        .map((cell, columnIndex) =>
          cellXml(
            cell,
            `${columnName(columnIndex)}${rowIndex + 1}`,
            rowIndex === 0
          )
        )
        .join("");
      return `<row r="${rowIndex + 1}">${content}</row>`;
    })
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="${mainNamespace}" xmlns:r="${relationshipNamespace}">` +
    `<sheetViews><sheetView workbookViewId="0">` +
    `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>` +
    `<selection pane="bottomLeft"/>` +
    `</sheetView></sheetViews>` +
    `<sheetData>${body}</sheetData>` +
    `</worksheet>`
  );
}

/**
 * Makes a name safe to use as the name of a sheet.
 *
 * @param name the name.
 * @returns the name without the characters a sheet name cannot hold.
 */
function sheetName(name: string): string {
  const safe = name
    .replace(/[\\/?*[\]:]/g, "_")
    .replace(/^'+|'+$/g, "")
    .trim()
    .slice(0, 31);
  return safe || "Sheet1";
}

const contentTypesXml =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
  `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
  `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
  `</Types>`;

const rootRelsXml =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<Relationships xmlns="${packageRelationshipNamespace}">` +
  `<Relationship Id="rId1" Type="${relationshipNamespace}/officeDocument" Target="xl/workbook.xml"/>` +
  `</Relationships>`;

const workbookRelsXml =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<Relationships xmlns="${packageRelationshipNamespace}">` +
  `<Relationship Id="rId1" Type="${relationshipNamespace}/worksheet" Target="worksheets/sheet1.xml"/>` +
  `<Relationship Id="rId2" Type="${relationshipNamespace}/styles" Target="styles.xml"/>` +
  `</Relationships>`;

const stylesXml =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<styleSheet xmlns="${mainNamespace}">` +
  `<numFmts count="2">` +
  `<numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>` +
  `<numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm"/>` +
  `</numFmts>` +
  `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>` +
  `<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
  `<fills count="2"><fill><patternFill patternType="none"/></fill>` +
  `<fill><patternFill patternType="gray125"/></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="4">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
  `</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

/**
 * Writes rows as a spreadsheet file in the xlsx format, with one sheet whose
 * first row is frozen as a header. Text is always stored as a string, so a
 * cell that starts with = or @ is never read as a formula.
 *
 * @param rows the rows, the first of which is the header.
 * @param name the name of the sheet.
 * @returns the contents of the file.
 */
export function writeXlsx(rows: XlsxCell[][], name: string): Promise<Buffer> {
  const zip = new ZipFile();
  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<workbook xmlns="${mainNamespace}" xmlns:r="${relationshipNamespace}">` +
    `<sheets><sheet name="${escapeXml(sheetName(name))}" sheetId="1" r:id="rId1"/></sheets>` +
    `</workbook>`;
  const parts: [string, string][] = [
    ["[Content_Types].xml", contentTypesXml],
    ["_rels/.rels", rootRelsXml],
    ["xl/workbook.xml", workbookXml],
    ["xl/_rels/workbook.xml.rels", workbookRelsXml],
    ["xl/styles.xml", stylesXml],
    ["xl/worksheets/sheet1.xml", sheetXml(rows)],
  ];
  for (const [path, content] of parts) {
    zip.addBuffer(Buffer.from(content, "utf8"), path);
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
    zip.end();
  });
}
