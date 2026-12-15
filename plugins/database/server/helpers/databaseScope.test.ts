import { Document } from "@server/models";
import {
  buildAdmin,
  buildDatabaseDocument,
  buildDocument,
} from "@server/test/factories";
import {
  databaseIdOf,
  databaseIdsOf,
  rowIdsLiteral,
  rowsCondition,
} from "./databaseScope";

/**
 * Creates a database with a row, a sub item, a database nested under the row
 * and a row of that database.
 */
async function buildTree() {
  const admin = await buildAdmin();
  const database = await buildDatabaseDocument({
    teamId: admin.teamId,
    userId: admin.id,
  });
  const child = (parent: Document, build = buildDocument) =>
    build({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: parent.collectionId,
      parentDocumentId: parent.id,
    });
  const row = await child(database);
  const subItem = await child(row);
  const inner = await child(row, buildDatabaseDocument);
  const innerRow = await child(inner);
  return { database, row, subItem, inner, innerRow };
}

describe("databaseScope", () => {
  it("should find the database of rows and sub items", async () => {
    const { database, row, subItem, inner, innerRow } = await buildTree();

    expect(await databaseIdOf(row.id)).toEqual(database.id);
    expect(await databaseIdOf(subItem.id)).toEqual(database.id);
    expect(await databaseIdOf(innerRow.id)).toEqual(inner.id);
    // A database document is not a row, even when nested under a row.
    expect(await databaseIdOf(database.id)).toBeNull();
    expect(await databaseIdOf(inner.id)).toBeNull();
  });

  it("should find the databases of several documents at once", async () => {
    const { database, row, innerRow, inner } = await buildTree();
    const loose = await buildDocument({ teamId: database.teamId });

    const result = await databaseIdsOf([row.id, innerRow.id, loose.id]);
    expect(result.get(row.id)).toEqual(database.id);
    expect(result.get(innerRow.id)).toEqual(inner.id);
    expect(result.get(loose.id)).toBeNull();
  });

  it("should select the rows of a database without nested databases", async () => {
    const { database, row, subItem } = await buildTree();

    const rows = await Document.unscoped().findAll({
      attributes: ["id"],
      where: rowsCondition(database.id),
    });
    expect(rows.map((item) => item.id).sort()).toEqual(
      [row.id, subItem.id].sort()
    );
  });

  it("should leave out documents in the trash", async () => {
    const { database, row, subItem } = await buildTree();
    await subItem.destroy();

    const rows = await Document.unscoped().findAll({
      attributes: ["id"],
      where: rowsCondition(database.id),
      paranoid: false,
    });
    expect(rows.map((item) => item.id)).toEqual([row.id]);
  });

  it("should refuse an id that is not a UUID", () => {
    expect(() => rowIdsLiteral("x' OR 1=1 --")).toThrow();
  });
});
