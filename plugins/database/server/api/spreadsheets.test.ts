import FormData from "form-data";
import {
  buildAdmin,
  buildDatabaseDocument,
  buildUser,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import { writeXlsx } from "../helpers/xlsxWriter";

const server = getTestServer();

/**
 * Builds the form of a spreadsheet upload.
 *
 * @param databaseId the database to read the spreadsheet for.
 * @param file the contents of the file.
 * @returns the form.
 */
function uploadForm(databaseId: string, file: Buffer) {
  const form = new FormData();
  form.append("databaseId", databaseId);
  form.append("file", file, "rows.xlsx");
  return form;
}

describe("#databaseRows.parseSpreadsheet", () => {
  it("should read the rows of the first sheet", async () => {
    const admin = await buildAdmin();
    const database = await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
    });
    const file = await writeXlsx(
      [
        [
          { kind: "text", value: "Name" },
          { kind: "text", value: "Amount" },
        ],
        [
          { kind: "text", value: "=cmd" },
          { kind: "number", value: 8 },
        ],
      ],
      "Rows"
    );
    const form = uploadForm(database.id, file);

    const res = await server.post("/api/databaseRows.parseSpreadsheet", admin, {
      headers: form.getHeaders(),
      body: form,
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.rows).toEqual([
      ["Name", "Amount"],
      ["=cmd", "8"],
    ]);
  });

  it("should refuse a file that is not a spreadsheet", async () => {
    const admin = await buildAdmin();
    const database = await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
    });
    const form = uploadForm(database.id, Buffer.from("PK\u0003\u0004broken"));

    const res = await server.post("/api/databaseRows.parseSpreadsheet", admin, {
      headers: form.getHeaders(),
      body: form,
    });

    expect(res.status).toEqual(400);
  });

  it("should require a file", async () => {
    const admin = await buildAdmin();
    const database = await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
    });

    const res = await server.post("/api/databaseRows.parseSpreadsheet", admin, {
      body: { databaseId: database.id },
    });

    expect(res.status).toEqual(400);
  });

  it("should not read for a user who cannot read the database", async () => {
    const admin = await buildAdmin();
    const database = await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
    });
    const outsider = await buildUser();
    const file = await writeXlsx([[{ kind: "text", value: "Name" }]], "Rows");
    const form = uploadForm(database.id, file);

    const res = await server.post(
      "/api/databaseRows.parseSpreadsheet",
      outsider,
      { headers: form.getHeaders(), body: form }
    );

    expect(res.status).toEqual(403);
  });
});
