import { ZipFile } from "yazl";
import ZipHelper from "@server/utils/ZipHelper";
import { readXlsx } from "./xlsxReader";
import { writeXlsx } from "./xlsxWriter";

/**
 * Writes entries to a zip archive.
 *
 * @param entries the contents of the entries, by path.
 * @returns the archive.
 */
function zipOf(entries: Record<string, string | Buffer>): Promise<Buffer> {
  const zip = new ZipFile();
  for (const [path, content] of Object.entries(entries)) {
    zip.addBuffer(
      typeof content === "string" ? Buffer.from(content, "utf8") : content,
      path
    );
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
    zip.end();
  });
}

/**
 * Reads the text of an entry of an archive.
 *
 * @param archive the archive.
 * @param path the path of the entry.
 * @returns the text, undefined if the archive has no such entry.
 */
async function entryText(
  archive: Buffer,
  path: string
): Promise<string | undefined> {
  let text: string | undefined;
  await ZipHelper.walk(archive, async (entry) => {
    if (entry.fileName === path) {
      text = (await entry.readBuffer(10 * 1024 * 1024)).toString("utf8");
    }
  });
  return text;
}

const workbook = (sheets = `<sheet name="One" sheetId="1" r:id="rId1"/>`) =>
  `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets}</sheets></workbook>`;

const workbookRels = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

const sheet = (rows: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;

/**
 * Builds a spreadsheet file by hand.
 *
 * @param parts the parts to put in or replace.
 * @returns the archive.
 */
function spreadsheet(parts: Record<string, string | Buffer>): Promise<Buffer> {
  return zipOf({
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    "xl/workbook.xml": workbook(),
    "xl/_rels/workbook.xml.rels": workbookRels,
    ...parts,
  });
}

describe("writeXlsx and readXlsx", () => {
  it("should read back what was written", async () => {
    const file = await writeXlsx(
      [
        [
          { kind: "text", value: "Name" },
          { kind: "text", value: "Amount" },
          { kind: "text", value: "Due" },
          { kind: "text", value: "At" },
          { kind: "text", value: "Done" },
          { kind: "text", value: "Empty" },
        ],
        [
          { kind: "text", value: "=1+1" },
          { kind: "number", value: 3.5 },
          {
            kind: "date",
            value: new Date(Date.UTC(2026, 2, 5)),
            time: false,
          },
          {
            kind: "date",
            value: new Date("2026-03-05T10:30:00.000Z"),
            time: true,
            timeZone: "Asia/Seoul",
          },
          { kind: "boolean", value: true },
          null,
        ],
        [
          { kind: "text", value: "@SUM(A1)" },
          { kind: "number", value: -5 },
          null,
          null,
          { kind: "boolean", value: false },
          { kind: "text", value: "a < b & \u0001c" },
        ],
      ],
      "Plan"
    );

    expect(await readXlsx(file)).toEqual([
      ["Name", "Amount", "Due", "At", "Done", "Empty"],
      ["=1+1", "3.5", "2026-03-05", "2026-03-05T19:30:00", "true", ""],
      ["@SUM(A1)", "-5", "", "", "false", "a < b & c"],
    ]);
  });

  it("should write text as strings and freeze the header", async () => {
    const file = await writeXlsx(
      [
        [{ kind: "text", value: "Name" }],
        [{ kind: "text", value: "=1+1" }],
        [{ kind: "text", value: "+cmd" }],
        [{ kind: "text", value: "-2" }],
        [{ kind: "text", value: "@SUM(A1)" }],
      ],
      "Plan"
    );
    const xml = await entryText(file, "xl/worksheets/sheet1.xml");

    expect(xml).toBeDefined();
    expect(xml).not.toContain("<f");
    expect(xml).toContain('<pane ySplit="1"');
    expect(xml).toContain('state="frozen"');
    expect(xml).toContain(
      '<c r="A2" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>'
    );
    expect(xml).toContain(
      '<c r="A5" t="inlineStr"><is><t xml:space="preserve">@SUM(A1)</t></is></c>'
    );
  });

  it("should read shared strings, inline strings, styles and gaps", async () => {
    const file = await spreadsheet({
      "xl/sharedStrings.xml": `<sst><si><t>Name</t></si><si><r><t>Ri</t></r><r><t>ch</t></r><rPh><t>skip</t></rPh></si><si><t>&lt;&#65;&#x42;&amp;</t></si></sst>`,
      "xl/styles.xml": `<styleSheet><numFmts><numFmt numFmtId="170" formatCode="yyyy/mm/dd hh:mm"/><numFmt numFmtId="171" formatCode="0.00&quot;d&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="170"/><xf numFmtId="171"/></cellXfs></styleSheet>`,
      "xl/worksheets/sheet1.xml": sheet(
        `<row r="2"><c r="A2" t="s"><v>0</v></c><c r="C2" t="inlineStr"><is><t>Inline</t></is></c></row>` +
          `<row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" s="1"><v>46086</v></c><c r="C3" s="2"><v>46086.5</v></c><c r="D3" s="3"><v>0.30000000000000004</v></c></row>` +
          `<row r="5"><c r="B5" t="s"><v>2</v></c><c r="C5" t="b"><v>1</v></c><c r="D5" t="str"><f>A1</f><v>calc</v></c><c r="Z5" s="1"/></row>`
      ),
    });

    expect(await readXlsx(file)).toEqual([
      ["Name", "", "Inline", ""],
      ["Rich", "2026-03-05", "2026-03-05T12:00:00", "0.3"],
      ["", "", "", ""],
      ["", "<AB&", "true", "calc"],
    ]);
  });

  it("should read the first sheet of the workbook", async () => {
    const file = await spreadsheet({
      "xl/workbook.xml": workbook(
        `<sheet name="Two" sheetId="2" r:id="rId2"/><sheet name="One" sheetId="1" r:id="rId1"/>`
      ),
      "xl/worksheets/sheet1.xml": sheet(
        `<row r="1"><c r="A1" t="inlineStr"><is><t>One</t></is></c></row>`
      ),
      "xl/worksheets/sheet2.xml": sheet(
        `<row r="1"><c r="A1" t="inlineStr"><is><t>Two</t></is></c></row>`
      ),
    });

    expect(await readXlsx(file)).toEqual([["Two"]]);
  });

  it("should refuse a document type declaration", async () => {
    const file = await spreadsheet({
      "xl/workbook.xml": `<?xml version="1.0"?><!DOCTYPE workbook [<!ENTITY a SYSTEM "file:///etc/passwd">]><workbook><sheets><sheet r:id="rId1"/></sheets></workbook>`,
      "xl/worksheets/sheet1.xml": sheet(""),
    });

    await expect(readXlsx(file)).rejects.toMatchObject({ status: 400 });
  });

  it("should refuse an unknown entity", async () => {
    const file = await spreadsheet({
      "xl/worksheets/sheet1.xml": sheet(
        `<row r="1"><c r="A1" t="inlineStr"><is><t>&xxe;</t></is></c></row>`
      ),
    });

    await expect(readXlsx(file)).rejects.toMatchObject({ status: 400 });
  });

  it("should refuse a file that is not a zip archive", async () => {
    await expect(
      readXlsx(Buffer.from("Name,Amount\nA,1\n"))
    ).rejects.toMatchObject({ status: 400 });
  });

  it("should refuse an archive that is not a spreadsheet", async () => {
    const file = await zipOf({ "word/document.xml": "<document/>" });

    await expect(readXlsx(file)).rejects.toMatchObject({ status: 400 });
  });

  it("should refuse an archive with too many entries", async () => {
    const entries: Record<string, string> = {};
    for (let index = 0; index < 1001; index++) {
      entries[`xl/media/${index}.txt`] = "x";
    }
    const file = await spreadsheet(entries);

    await expect(readXlsx(file)).rejects.toMatchObject({ status: 400 });
  });

  it("should stop reading an entry that grows too large", async () => {
    const file = await spreadsheet({
      "xl/worksheets/sheet1.xml": Buffer.alloc(31 * 1024 * 1024, " "),
    });

    expect(file.length).toBeLessThan(1024 * 1024);
    await expect(readXlsx(file)).rejects.toMatchObject({ status: 400 });
  });

  it("should stop reading an entry larger than its declared size", async () => {
    const size = 2 * 1024 * 1024;
    const file = await spreadsheet({
      "xl/worksheets/sheet1.xml": Buffer.alloc(size, " "),
    });

    // Declares the entry as 100 bytes in every header, as a forged archive.
    const signatures = [
      { signature: 0x04034b50, offset: 22 },
      { signature: 0x02014b50, offset: 24 },
      { signature: 0x08074b50, offset: 12 },
    ];
    for (let index = 0; index + 4 <= file.length; index++) {
      for (const { signature, offset } of signatures) {
        if (
          file.readUInt32LE(index) === signature &&
          index + offset + 4 <= file.length &&
          file.readUInt32LE(index + offset) === size
        ) {
          file.writeUInt32LE(100, index + offset);
        }
      }
    }

    await expect(
      readXlsx(file, { maxEntrySize: 1024 * 1024 })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("should refuse a sheet with too many rows", async () => {
    const rows = Array.from(
      { length: 1002 },
      (_, index) =>
        `<row r="${index + 1}"><c r="A${index + 1}"><v>${index}</v></c></row>`
    ).join("");
    const file = await spreadsheet({ "xl/worksheets/sheet1.xml": sheet(rows) });

    await expect(readXlsx(file)).rejects.toMatchObject({ status: 400 });
    expect(await readXlsx(file, { maxRows: 1002 })).toHaveLength(1002);
  });

  it("should refuse a sheet with too many columns", async () => {
    const file = await spreadsheet({
      "xl/worksheets/sheet1.xml": sheet(
        `<row r="1"><c r="A1"><v>1</v></c><c r="GS1"><v>2</v></c></row>`
      ),
    });

    await expect(readXlsx(file)).rejects.toMatchObject({ status: 400 });
    expect((await readXlsx(file, { maxColumns: 201 }))[0]).toHaveLength(201);
  });

  it("should ignore empty cells beyond the limits", async () => {
    const file = await spreadsheet({
      "xl/worksheets/sheet1.xml": sheet(
        `<row r="1"><c r="A1"><v>1</v></c><c r="GS1" s="1"/></row><row r="5000"><c r="A5000" s="1"/></row>`
      ),
    });

    expect(await readXlsx(file)).toEqual([["1"]]);
  });

  it("should read a very long tag and number format quickly", async () => {
    const file = await spreadsheet({
      "xl/worksheets/sheet1.xml": sheet(
        `<row r="1" ${"a".repeat(2_000_000)}><c r="A1"><v>1</v></c></row>`
      ),
      "xl/styles.xml": `<styleSheet><numFmts><numFmt numFmtId="200" formatCode="${"[".repeat(2_000_000)}"/></numFmts><cellXfs><xf numFmtId="200"/></cellXfs></styleSheet>`,
    });
    expect(await readXlsx(file)).toEqual([["1"]]);
  });
});
