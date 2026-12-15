import { randomUUID } from "node:crypto";
import {
  CollectionPermission,
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseViewType,
} from "@shared/types";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import * as Y from "yjs";
import { parseCsv } from "@shared/utils/csv";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import type { User } from "@server/models";
import {
  Attachment,
  Collection,
  Comment,
  Database,
  DatabaseProperty,
  DatabaseView,
  Document,
  DocumentPropertyValue,
  Event,
} from "@server/models";
import {
  buildAdmin,
  buildAttachment,
  buildCollection,
  buildComment,
  buildDatabaseDocument,
  buildDocument,
  buildTemplate,
  buildUser,
  buildViewer,
} from "@server/test/factories";
import { getTestServer, withContext } from "@server/test/support";
import ZipHelper from "@server/utils/ZipHelper";
import propertyValuesWriter from "../commands/propertyValuesWriter";
import rowCreator from "../commands/rowCreator";
import { databaseIdOf } from "../helpers/databaseScope";
import { readXlsx } from "../helpers/xlsxReader";

const server = getTestServer();

/**
 * Creates a database in a new collection of a new admin, who may define
 * properties.
 *
 * @returns the admin and the document of the database.
 */
async function buildDatabase() {
  const admin = await buildAdmin();
  const database = await buildDatabaseDocument({
    teamId: admin.teamId,
    userId: admin.id,
  });
  return { admin, database };
}

/**
 * Creates another database in the team of a user, in a new collection.
 *
 * @param user the user who creates the database.
 * @returns the document of the database.
 */
function buildOtherDatabase(user: User) {
  return buildDatabaseDocument({ teamId: user.teamId, userId: user.id });
}

/**
 * Creates a property through the API.
 *
 * @param user the user creating the property.
 * @param body the body of the request.
 * @returns the presented property.
 */
async function createProperty(user: User, body: Record<string, unknown>) {
  const res = await server.post("/api/databaseProperties.create", user, {
    body,
  });
  expect(res.status).toEqual(200);
  return (await res.json()).data;
}

/**
 * Writes the values of a document through the API.
 *
 * @param user the user writing the values.
 * @param documentId the document to write on.
 * @param values the values by property id.
 * @returns the response.
 */
function updateValues(
  user: User,
  documentId: string,
  values: Record<string, unknown>
) {
  return server.post("/api/documentProperties.update", user, {
    body: { documentId, values },
  });
}

describe("#databaseProperties.create", () => {
  it("should require authentication", async () => {
    const res = await server.post("/api/databaseProperties.create", {
      body: {},
    });
    expect(res.status).toEqual(401);
  });

  it("should create a property and a default table view", async () => {
    const { admin, database } = await buildDatabase();

    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Status",
      type: DatabasePropertyType.Select,
      options: { choices: [{ id: randomUUID(), name: "Todo" }] },
    });

    expect(property.name).toEqual("Status");
    expect(property.options.choices.length).toEqual(1);
    expect(property.index).toBeTruthy();

    const res = await server.post("/api/databaseViews.list", admin, {
      body: { databaseId: database.id },
    });
    const body = await res.json();
    expect(body.data.length).toEqual(1);
    expect(body.data[0].type).toEqual(DatabaseViewType.Table);
  });

  it("should order properties by creation", async () => {
    const { admin, database } = await buildDatabase();
    for (const name of ["First", "Second", "Third"]) {
      await createProperty(admin, {
        databaseId: database.id,
        name,
        type: DatabasePropertyType.Text,
      });
    }

    const res = await server.post("/api/databaseProperties.list", admin, {
      body: { databaseId: database.id },
    });
    const body = await res.json();

    expect(body.data.map((p: { name: string }) => p.name)).toEqual([
      "First",
      "Second",
      "Third",
    ]);
  });

  it("should reject a duplicate name regardless of case", async () => {
    const { admin, database } = await buildDatabase();
    await createProperty(admin, {
      databaseId: database.id,
      name: "Status",
      type: DatabasePropertyType.Text,
    });

    const res = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "status",
        type: DatabasePropertyType.Number,
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should allow reusing the name of a deleted property", async () => {
    const { admin, database } = await buildDatabase();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Status",
      type: DatabasePropertyType.Text,
    });
    const deleted = await server.post("/api/databaseProperties.delete", admin, {
      body: { id: property.id },
    });
    expect(deleted.status).toEqual(200);

    await createProperty(admin, {
      databaseId: database.id,
      name: "Status",
      type: DatabasePropertyType.Text,
    });
  });

  it("should not allow a read only user to change properties or views", async () => {
    const { admin, database } = await buildDatabase();
    const viewer = await buildViewer({ teamId: admin.teamId });
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Status",
      type: DatabasePropertyType.Text,
    });

    const create = await server.post("/api/databaseProperties.create", viewer, {
      body: {
        databaseId: database.id,
        name: "Estimate",
        type: DatabasePropertyType.Number,
      },
    });
    expect(create.status).toEqual(403);

    const update = await server.post("/api/databaseProperties.update", viewer, {
      body: { id: property.id, name: "Renamed" },
    });
    expect(update.status).toEqual(403);

    const view = await server.post("/api/databaseViews.create", viewer, {
      body: {
        databaseId: database.id,
        name: "Board",
        type: DatabaseViewType.Board,
      },
    });
    expect(view.status).toEqual(403);

    // Reading is still allowed.
    const list = await server.post("/api/databaseProperties.list", viewer, {
      body: { databaseId: database.id },
    });
    expect(list.status).toEqual(200);
  });

  it("should not allow a user who cannot read the database to query it", async () => {
    const { admin, database } = await buildDatabase();
    const collection = await Collection.findByPk(
      database.collectionId as string,
      {
        rejectOnEmpty: true,
      }
    );
    await collection.update({ permission: null });
    const member = await buildUser({ teamId: admin.teamId });

    for (const route of [
      "databaseProperties.list",
      "databaseViews.list",
      "databaseRows.query",
      "databases.info",
    ]) {
      const res = await server.post(`/api/${route}`, member, {
        body:
          route === "databases.info"
            ? { id: database.id }
            : { databaseId: database.id },
      });
      expect(res.status).toEqual(403);
    }
  });

  it("should not allow a user of another team", async () => {
    const { database } = await buildDatabase();
    const outsider = await buildAdmin();

    const res = await server.post("/api/databaseProperties.create", outsider, {
      body: {
        databaseId: database.id,
        name: "Status",
        type: DatabasePropertyType.Text,
      },
    });
    expect(res.status).toEqual(403);
  });
});

describe("#databaseProperties.update", () => {
  it("should remove deleted choices from values", async () => {
    const { admin, database } = await buildDatabase();
    const [todo, done] = [randomUUID(), randomUUID()];
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Tags",
      type: DatabasePropertyType.MultiSelect,
      options: {
        choices: [
          { id: todo, name: "Todo" },
          { id: done, name: "Done" },
        ],
      },
    });
    const both = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });
    const onlyDone = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });
    await updateValues(admin, both.id, { [property.id]: [todo, done] });
    await updateValues(admin, onlyDone.id, { [property.id]: [done] });

    const res = await server.post("/api/databaseProperties.update", admin, {
      body: {
        id: property.id,
        options: { choices: [{ id: todo, name: "Todo" }] },
      },
    });
    expect(res.status).toEqual(200);

    const values = await DocumentPropertyValue.findAll({
      where: { propertyId: property.id },
    });
    expect(values.length).toEqual(1);
    expect(values[0].documentId).toEqual(both.id);
    expect(values[0].valueIds).toEqual([todo]);
    expect(values[0].value).toEqual([todo]);
  });
});

describe("#documentProperties.update", () => {
  it("should store, replace and clear a value", async () => {
    const { admin, database } = await buildDatabase();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });

    let res = await updateValues(admin, document.id, { [property.id]: 3 });
    let body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.values[0].value).toEqual(3);

    res = await updateValues(admin, document.id, { [property.id]: 5 });
    expect(res.status).toEqual(200);
    expect(
      await DocumentPropertyValue.count({ where: { documentId: document.id } })
    ).toEqual(1);

    res = await updateValues(admin, document.id, { [property.id]: null });
    body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.clearedPropertyIds).toEqual([property.id]);
    expect(
      await DocumentPropertyValue.count({ where: { documentId: document.id } })
    ).toEqual(0);
  });

  it("should reject a value of the wrong type", async () => {
    const { admin, database } = await buildDatabase();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });

    const res = await updateValues(admin, document.id, {
      [property.id]: "three",
    });
    expect(res.status).toEqual(400);
  });

  it("should reject a property of another database in the same collection", async () => {
    const { admin, database } = await buildDatabase();
    const other = await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
    });
    const property = await createProperty(admin, {
      databaseId: other.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });

    const res = await updateValues(admin, document.id, { [property.id]: 3 });
    expect(res.status).toEqual(400);
  });

  it("should give no database to a document outside a database and refuse its values", async () => {
    const { admin, database } = await buildDatabase();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    // A document of the same collection that is not nested under the database.
    const outside = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
    });

    const list = await server.post("/api/documentProperties.list", admin, {
      body: { documentId: outside.id },
    });
    const body = await list.json();
    expect(list.status).toEqual(200);
    expect(body.databaseId).toBeNull();
    expect(body.data).toEqual([]);

    const res = await updateValues(admin, outside.id, { [property.id]: 3 });
    expect(res.status).toEqual(400);

    // The database document itself is not a row either.
    const own = await updateValues(admin, database.id, { [property.id]: 3 });
    expect(own.status).toEqual(400);
  });

  it("should return the database of a row and of a sub item", async () => {
    const { admin, database } = await buildDatabase();
    const row = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });
    const subItem = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: row.id,
    });

    for (const document of [row, subItem]) {
      const res = await server.post("/api/documentProperties.list", admin, {
        body: { documentId: document.id },
      });
      expect((await res.json()).databaseId).toEqual(database.id);
    }
  });

  it("should reject a person of another team", async () => {
    const { admin, database } = await buildDatabase();
    const outsider = await buildUser();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Owner",
      type: DatabasePropertyType.Person,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });

    const res = await updateValues(admin, document.id, {
      [property.id]: [outsider.id],
    });
    expect(res.status).toEqual(400);
  });

  it("should not allow a viewer to write values", async () => {
    const { admin, database } = await buildDatabase();
    const viewer = await buildViewer({ teamId: admin.teamId });
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });

    const res = await updateValues(viewer, document.id, { [property.id]: 3 });
    expect(res.status).toEqual(403);

    const list = await server.post("/api/documentProperties.list", viewer, {
      body: { documentId: document.id },
    });
    expect(list.status).toEqual(200);
  });
});

describe("#databaseRows.query", () => {
  /**
   * Creates a database with a number, a select and a date property, and three
   * rows that hold different values for them.
   */
  async function buildRows() {
    const { admin, database } = await buildDatabase();
    const [todo, done] = [randomUUID(), randomUUID()];
    const estimate = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const status = await createProperty(admin, {
      databaseId: database.id,
      name: "Status",
      type: DatabasePropertyType.Select,
      options: {
        choices: [
          { id: todo, name: "Todo" },
          { id: done, name: "Done" },
        ],
      },
    });
    const due = await createProperty(admin, {
      databaseId: database.id,
      name: "Due",
      type: DatabasePropertyType.Date,
    });

    const build = (title: string) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: database.collectionId,
        parentDocumentId: database.id,
      });
    const [a, b, c] = [await build("A"), await build("B"), await build("C")];

    await updateValues(admin, a.id, {
      [estimate.id]: 1,
      [status.id]: done,
      [due.id]: { start: "2026-12-01", end: "2026-12-10" },
    });
    await updateValues(admin, b.id, {
      [estimate.id]: 8,
      [status.id]: todo,
      [due.id]: { start: "2026-12-20" },
    });

    return { admin, database, estimate, status, due, todo, done, a, b, c };
  }

  const titles = (body: { data: { documents: { title: string }[] } }) =>
    body.data.documents.map((document) => document.title);

  it("should return rows with their values", async () => {
    const { admin, database } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId: database.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.documents.length).toEqual(3);
    expect(body.data.values.length).toEqual(6);
  });

  it("should keep the rows of two databases of a collection apart", async () => {
    const { admin, database } = await buildRows();
    const other = await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
    });
    await buildDocument({
      title: "Other",
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: other.id,
    });
    // A document of the collection outside both databases.
    await buildDocument({
      title: "Loose",
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
    });

    const res = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId: database.id },
    });
    expect(titles(await res.json()).sort()).toEqual(["A", "B", "C"]);

    const otherRes = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId: other.id },
    });
    expect(titles(await otherRes.json())).toEqual(["Other"]);
  });

  it("should leave out a database nested under a row and its documents", async () => {
    const { admin, database, a } = await buildRows();
    const subItem = await buildDocument({
      title: "Sub item",
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: a.id,
    });
    const inner = await buildDatabaseDocument({
      title: "Inner",
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: a.id,
    });
    const innerRow = await buildDocument({
      title: "Inner row",
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: inner.id,
    });
    await buildDocument({
      title: "Inner sub item",
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: innerRow.id,
    });

    const res = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId: database.id },
    });
    expect(titles(await res.json()).sort()).toEqual([
      "A",
      "B",
      "C",
      subItem.title,
    ]);

    const innerRes = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId: inner.id },
    });
    expect(titles(await innerRes.json()).sort()).toEqual([
      "Inner row",
      "Inner sub item",
    ]);

    const list = await server.post("/api/documentProperties.list", admin, {
      body: { documentId: innerRow.id },
    });
    expect((await list.json()).databaseId).toEqual(inner.id);
  });

  it("should not query a document that is not a database", async () => {
    const { admin, a } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId: a.id },
    });
    expect(res.status).toEqual(404);
  });

  it("should filter by a number", async () => {
    const { admin, database, estimate } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [{ propertyId: estimate.id, operator: "gt", value: 5 }],
      },
    });
    expect(titles(await res.json())).toEqual(["B"]);
  });

  it("should filter by a choice and by empty values", async () => {
    const { admin, database, status, done } = await buildRows();

    let res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [{ propertyId: status.id, operator: "is", value: done }],
      },
    });
    expect(titles(await res.json())).toEqual(["A"]);

    res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [{ propertyId: status.id, operator: "is_empty" }],
      },
    });
    expect(titles(await res.json())).toEqual(["C"]);
  });

  it("should sort by a number with empty values last", async () => {
    const { admin, database, estimate } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        sorts: [{ propertyId: estimate.id, direction: "desc" }],
      },
    });
    expect(titles(await res.json())).toEqual(["B", "A", "C"]);
  });

  it("should sort a select by the order of its choices", async () => {
    const { admin, database, status } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        sorts: [{ propertyId: status.id, direction: "asc" }],
      },
    });
    expect(titles(await res.json())).toEqual(["B", "A", "C"]);
  });

  it("should return rows whose date overlaps a range", async () => {
    const { admin, database, due } = await buildRows();

    let res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        datePropertyId: due.id,
        range: { start: "2026-12-10", end: "2026-12-15" },
        sorts: [{ field: "title", direction: "asc" }],
      },
    });
    expect(titles(await res.json())).toEqual(["A"]);

    res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        datePropertyId: due.id,
        withoutDate: true,
      },
    });
    expect(titles(await res.json())).toEqual(["C"]);
  });

  it("should reject a filter that does not fit the property", async () => {
    const { admin, database, estimate } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [
          { propertyId: estimate.id, operator: "contains", value: "1" },
        ],
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should match rows that satisfy any condition of an or group", async () => {
    const { admin, database, estimate, status, done } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [
          {
            operator: "or",
            filters: [
              { propertyId: estimate.id, operator: "gt", value: 5 },
              { propertyId: status.id, operator: "is", value: done },
            ],
          },
        ],
        sorts: [{ field: "title", direction: "asc" }],
      },
    });
    expect(res.status).toEqual(200);
    expect(titles(await res.json())).toEqual(["A", "B"]);
  });

  it("should match rows that satisfy all conditions of an and group", async () => {
    const { admin, database, estimate, status, done } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [
          {
            operator: "and",
            filters: [
              { propertyId: estimate.id, operator: "gt", value: 0 },
              { propertyId: status.id, operator: "is", value: done },
            ],
          },
        ],
      },
    });
    expect(titles(await res.json())).toEqual(["A"]);
  });

  it("should combine top level filters with or", async () => {
    const { admin, database, estimate, status } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [
          { propertyId: estimate.id, operator: "gt", value: 5 },
          { propertyId: status.id, operator: "is_empty" },
        ],
        filterOperator: "or",
        sorts: [{ field: "title", direction: "asc" }],
      },
    });
    expect(res.status).toEqual(200);
    expect(titles(await res.json())).toEqual(["B", "C"]);
  });

  it("should combine a group with other filters using the top level operator", async () => {
    const { admin, database, estimate, status, todo, done } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [
          {
            operator: "and",
            filters: [
              { propertyId: estimate.id, operator: "gt", value: 5 },
              { propertyId: status.id, operator: "is", value: todo },
            ],
          },
          { propertyId: status.id, operator: "is", value: done },
        ],
        filterOperator: "or",
        sorts: [{ field: "title", direction: "asc" }],
      },
    });
    expect(titles(await res.json())).toEqual(["A", "B"]);
  });

  it("should skip empty groups", async () => {
    const { admin, database, estimate } = await buildRows();

    let res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [
          { operator: "or", filters: [] },
          { propertyId: estimate.id, operator: "gt", value: 5 },
        ],
      },
    });
    expect(res.status).toEqual(200);
    expect(titles(await res.json())).toEqual(["B"]);

    res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [{ operator: "and", filters: [] }],
      },
    });
    expect(res.status).toEqual(200);
    expect((await res.json()).data.documents.length).toEqual(3);
  });

  it("should reject more conditions than allowed counting those in groups", async () => {
    const { admin, database, estimate } = await buildRows();
    const condition = { propertyId: estimate.id, operator: "gt", value: 5 };

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [
          { operator: "or", filters: Array(15).fill(condition) },
          { operator: "or", filters: Array(15).fill(condition) },
        ],
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should store and apply the groups of a saved view", async () => {
    const { admin, database, estimate, status, done } = await buildRows();

    const created = await server.post("/api/databaseViews.create", admin, {
      body: {
        databaseId: database.id,
        name: "Open work",
        type: DatabaseViewType.Table,
        config: {
          filters: [
            {
              operator: "or",
              filters: [
                { propertyId: estimate.id, operator: "gt", value: 5 },
                { propertyId: status.id, operator: "is", value: done },
              ],
            },
          ],
          filterOperator: "and",
          calculations: { [estimate.id]: "sum", title: "count_all" },
          subItems: true,
        },
      },
    });
    const view = (await created.json()).data;
    expect(created.status).toEqual(200);
    expect(view.config.filters[0].filters.length).toEqual(2);
    expect(view.config.filterOperator).toEqual("and");
    expect(view.config.calculations[estimate.id]).toEqual("sum");
    expect(view.config.subItems).toEqual(true);

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        viewId: view.id,
        sorts: [{ field: "title", direction: "asc" }],
      },
    });
    expect(titles(await res.json())).toEqual(["A", "B"]);
  });

  it("should skip conditions in a saved group that refer to a deleted property", async () => {
    const { admin, database, estimate, status, done } = await buildRows();
    const other = await createProperty(admin, {
      databaseId: database.id,
      name: "Other",
      type: DatabasePropertyType.Number,
    });

    const created = await server.post("/api/databaseViews.create", admin, {
      body: {
        databaseId: database.id,
        name: "Grouped",
        type: DatabaseViewType.Table,
        config: {
          filters: [
            {
              operator: "or",
              filters: [
                { propertyId: other.id, operator: "gt", value: 1 },
                { propertyId: status.id, operator: "is", value: done },
              ],
            },
            { propertyId: estimate.id, operator: "gt", value: 0 },
          ],
        },
      },
    });
    const view = (await created.json()).data;

    await server.post("/api/databaseProperties.delete", admin, {
      body: { id: other.id },
    });

    const res = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId: database.id, viewId: view.id },
    });
    expect(res.status).toEqual(200);
    expect(titles(await res.json())).toEqual(["A"]);
  });

  it("should not return rows to a user of another team", async () => {
    const { database } = await buildRows();
    const outsider = await buildUser();

    const res = await server.post("/api/databaseRows.query", outsider, {
      body: { databaseId: database.id },
    });
    expect(res.status).toEqual(403);
  });
});

describe("#databaseRows.calculate", () => {
  /**
   * Creates a database with a number, a checkbox, a date and a text property,
   * and three rows. The first holds 2, true and 1-10 December, the second 8,
   * false and 20 December, and the third holds nothing.
   */
  async function buildCalculations() {
    const { admin, database } = await buildDatabase();
    const create = (name: string, type: DatabasePropertyType) =>
      createProperty(admin, { databaseId: database.id, name, type });
    const estimate = await create("Estimate", DatabasePropertyType.Number);
    const approved = await create("Approved", DatabasePropertyType.Checkbox);
    const due = await create("Due", DatabasePropertyType.Date);
    const notes = await create("Notes", DatabasePropertyType.Text);

    const build = (title: string) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: database.collectionId,
        parentDocumentId: database.id,
      });
    const [a, b] = [await build("A"), await build("B"), await build("C")];

    await updateValues(admin, a.id, {
      [estimate.id]: 2,
      [approved.id]: true,
      [due.id]: { start: "2026-12-01", end: "2026-12-10" },
      [notes.id]: "hello",
    });
    await updateValues(admin, b.id, {
      [estimate.id]: 8,
      [approved.id]: false,
      [due.id]: { start: "2026-12-20" },
    });

    return { admin, database, estimate, approved, due, notes };
  }

  const calculate = (
    user: User,
    databaseId: string,
    calculations: Record<string, string>,
    extra: Record<string, unknown> = {}
  ) =>
    server.post("/api/databaseRows.calculate", user, {
      body: { databaseId, calculations, ...extra },
    });

  it("should require authentication", async () => {
    const res = await server.post("/api/databaseRows.calculate", { body: {} });
    expect(res.status).toEqual(401);
  });

  it("should count rows and values", async () => {
    const { admin, database, estimate, notes } = await buildCalculations();

    const res = await calculate(admin, database.id, {
      title: "count_all",
      [estimate.id]: "count_values",
      [notes.id]: "count_empty",
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data).toEqual({
      title: 3,
      [estimate.id]: 2,
      [notes.id]: 2,
    });
    expect(body.truncated).toBeUndefined();
  });

  it("should sum, average and find the extremes of a number", async () => {
    const { admin, database, estimate } = await buildCalculations();
    const run = async (calculation: string) =>
      (
        await (
          await calculate(admin, database.id, {
            [estimate.id]: calculation,
          })
        ).json()
      ).data[estimate.id];

    expect(await run("sum")).toEqual(10);
    expect(await run("average")).toEqual(5);
    expect(await run("min")).toEqual(2);
    expect(await run("max")).toEqual(8);
  });

  it("should return null when there are no values to aggregate", async () => {
    const { admin, database, estimate } = await buildCalculations();

    const res = await calculate(
      admin,
      database.id,
      { [estimate.id]: "sum" },
      {
        filters: [{ field: "title", operator: "is", value: "C" }],
      }
    );
    expect((await res.json()).data[estimate.id]).toBeNull();
  });

  it("should find the earliest start and latest end of a date", async () => {
    const { admin, database, due } = await buildCalculations();

    const [min, max] = await Promise.all([
      calculate(admin, database.id, { [due.id]: "min" }),
      calculate(admin, database.id, { [due.id]: "max" }),
    ]);
    expect((await min.json()).data[due.id]).toEqual("2026-12-01T00:00:00.000Z");
    expect((await max.json()).data[due.id]).toEqual("2026-12-20T00:00:00.000Z");
  });

  it("should calculate the percentage of checked rows", async () => {
    const { admin, database, approved } = await buildCalculations();

    const res = await calculate(admin, database.id, {
      [approved.id]: "percent_checked",
    });
    expect((await res.json()).data[approved.id]).toEqual(33.3);
  });

  it("should only calculate over rows that match the filters", async () => {
    const { admin, database, estimate, approved } = await buildCalculations();

    const res = await calculate(
      admin,
      database.id,
      {
        title: "count_all",
        [estimate.id]: "sum",
        [approved.id]: "percent_checked",
      },
      {
        filters: [{ propertyId: estimate.id, operator: "gt", value: 5 }],
      }
    );
    expect((await res.json()).data).toEqual({
      title: 1,
      [estimate.id]: 8,
      [approved.id]: 0,
    });
  });

  it("should use the filters and operator of a saved view", async () => {
    const { admin, database, estimate } = await buildCalculations();

    const created = await server.post("/api/databaseViews.create", admin, {
      body: {
        databaseId: database.id,
        name: "Either",
        type: DatabaseViewType.Table,
        config: {
          filters: [
            { propertyId: estimate.id, operator: "gt", value: 5 },
            { propertyId: estimate.id, operator: "is_empty" },
          ],
          filterOperator: "or",
        },
      },
    });
    const view = (await created.json()).data;

    const res = await calculate(
      admin,
      database.id,
      { title: "count_all" },
      { viewId: view.id }
    );
    expect((await res.json()).data.title).toEqual(2);
  });

  it("should reject a calculation that does not fit the property", async () => {
    const { admin, database, approved, notes } = await buildCalculations();

    for (const [key, calculation] of [
      [approved.id, "sum"],
      [notes.id, "average"],
      ["title", "count_values"],
    ]) {
      const res = await calculate(admin, database.id, {
        [key]: calculation,
      });
      expect(res.status).toEqual(400);
    }

    const unknown = await calculate(admin, database.id, {
      [randomUUID()]: "count_all",
    });
    expect(unknown.status).toEqual(400);

    const invalid = await calculate(admin, database.id, {
      title: "median",
    });
    expect(invalid.status).toEqual(400);
  });

  it("should not calculate for a user without read access", async () => {
    const { database } = await buildCalculations();
    const outsider = await buildUser();

    const res = await calculate(outsider, database.id, {
      title: "count_all",
    });
    expect(res.status).toEqual(403);
  });
});

describe("#databaseRows.query with nested groups", () => {
  async function buildNested() {
    const { admin, database } = await buildDatabase();
    const estimate = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    for (const [title, value] of [
      ["A", 1],
      ["B", 5],
      ["C", 9],
    ] as const) {
      const doc = await buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: database.collectionId,
        parentDocumentId: database.id,
      });
      await updateValues(admin, doc.id, { [estimate.id]: value });
    }
    return { admin, database, estimate };
  }

  it("should match filters of groups nested three levels deep", async () => {
    const { admin, database, estimate } = await buildNested();
    const condition = (operator: string, value: number) => ({
      propertyId: estimate.id,
      operator,
      value,
    });

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [
          {
            operator: "and",
            filters: [
              condition("gt", 0),
              {
                operator: "or",
                filters: [condition("lt", 2), condition("gt", 8)],
              },
            ],
          },
        ],
        sorts: [{ field: "title", direction: "asc" }],
      },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(
      body.data.documents.map((doc: { title: string }) => doc.title)
    ).toEqual(["A", "C"]);
  });

  it("should reject groups nested four levels deep", async () => {
    const { admin, database, estimate } = await buildNested();
    const condition = { propertyId: estimate.id, operator: "gt", value: 0 };

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [
          {
            operator: "and",
            filters: [
              {
                operator: "or",
                filters: [{ operator: "and", filters: [condition] }],
              },
            ],
          },
        ],
      },
    });
    expect(res.status).toEqual(400);
  });
});

describe("#databaseRows.calculate with more calculations", () => {
  async function buildMore() {
    const { admin, database } = await buildDatabase();
    const create = (
      name: string,
      type: DatabasePropertyType,
      options?: object
    ) =>
      createProperty(admin, {
        databaseId: database.id,
        name,
        type,
        options,
      });
    const estimate = await create("Estimate", DatabasePropertyType.Number);
    const approved = await create("Approved", DatabasePropertyType.Checkbox);
    const due = await create("Due", DatabasePropertyType.Date);
    const notes = await create("Notes", DatabasePropertyType.Text);
    const created = await create("Created", DatabasePropertyType.CreatedTime);
    const [x, y] = [randomUUID(), randomUUID()];
    const tags = await create("Tags", DatabasePropertyType.MultiSelect, {
      choices: [
        { id: x, name: "X" },
        { id: y, name: "Y" },
      ],
    });

    const build = (title: string) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: database.collectionId,
        parentDocumentId: database.id,
      });
    const [a, b, c] = [await build("A"), await build("B"), await build("C")];
    // A fourth row that holds no values.
    await build("D");
    await updateValues(admin, a.id, {
      [estimate.id]: 2,
      [approved.id]: true,
      [due.id]: { start: "2026-12-01", end: "2026-12-10" },
      [notes.id]: "same",
      [tags.id]: [x, y],
    });
    await updateValues(admin, b.id, {
      [estimate.id]: 2,
      [approved.id]: false,
      [due.id]: { start: "2026-12-20" },
      [notes.id]: "same",
      [tags.id]: [x],
    });
    await updateValues(admin, c.id, { [estimate.id]: 8 });

    return { admin, database, estimate, approved, due, notes, created, tags };
  }

  const run = async (
    admin: User,
    databaseId: string,
    id: string,
    calculation: string
  ) => {
    const res = await server.post("/api/databaseRows.calculate", admin, {
      body: { databaseId, calculations: { [id]: calculation } },
    });
    expect(res.status).toEqual(200);
    return (await res.json()).data[id];
  };

  it("should count unique and non empty values", async () => {
    const { admin, database, estimate, notes, tags } = await buildMore();
    const go = (id: string, calculation: string) =>
      run(admin, database.id, id, calculation);

    expect(await go(estimate.id, "count_unique")).toEqual(2);
    expect(await go(notes.id, "count_unique")).toEqual(1);
    expect(await go(tags.id, "count_unique")).toEqual(2);
    expect(await go(tags.id, "count_values")).toEqual(3);
    expect(await go(estimate.id, "count_not_empty")).toEqual(3);
    expect(await go(notes.id, "count_not_empty")).toEqual(2);
  });

  it("should compute the percentage of empty and not empty rows", async () => {
    const { admin, database, notes } = await buildMore();

    expect(await run(admin, database.id, notes.id, "percent_empty")).toEqual(
      50
    );
    expect(
      await run(admin, database.id, notes.id, "percent_not_empty")
    ).toEqual(50);
  });

  it("should compute the median and range of numbers", async () => {
    const { admin, database, estimate } = await buildMore();

    expect(await run(admin, database.id, estimate.id, "median")).toEqual(2);
    expect(await run(admin, database.id, estimate.id, "range")).toEqual(6);
  });

  it("should compute the range of dates in days", async () => {
    const { admin, database, due } = await buildMore();

    expect(await run(admin, database.id, due.id, "range")).toEqual(19);
  });

  it("should compute the period of created time", async () => {
    const { admin, database, created } = await buildMore();

    expect(await run(admin, database.id, created.id, "range")).toEqual(0);
    expect(typeof (await run(admin, database.id, created.id, "min"))).toEqual(
      "string"
    );
  });

  it("should count checked and unchecked rows", async () => {
    const { admin, database, approved } = await buildMore();
    const go = (calculation: string) =>
      run(admin, database.id, approved.id, calculation);

    expect(await go("checked")).toEqual(1);
    expect(await go("unchecked")).toEqual(3);
    expect(await go("percent_unchecked")).toEqual(75);
  });
});

describe("#databaseRows.create", () => {
  it("should create a published document with values", async () => {
    const { admin, database } = await buildDatabase();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });

    const res = await server.post("/api/databaseRows.create", admin, {
      body: {
        databaseId: database.id,
        title: "New row",
        values: { [property.id]: 2 },
      },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.document.title).toEqual("New row");
    expect(body.data.document.publishedAt).toBeTruthy();
    expect(body.data.values[0].value).toEqual(2);
  });

  it("should not create the document when a value is invalid", async () => {
    const { admin, database } = await buildDatabase();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });

    const res = await server.post("/api/databaseRows.create", admin, {
      body: {
        databaseId: database.id,
        title: "New row",
        values: { [property.id]: "two" },
      },
    });
    expect(res.status).toEqual(400);

    const rows = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId: database.id },
    });
    expect((await rows.json()).data.documents.length).toEqual(0);
  });

  it("should nest a row under the database or under one of its rows", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databaseRows.create", admin, {
      body: { databaseId: database.id, title: "Row" },
    });
    const row = (await res.json()).data.document;
    expect(row.parentDocumentId).toEqual(database.id);
    expect(row.collectionId).toEqual(database.collectionId);

    const sub = await server.post("/api/databaseRows.create", admin, {
      body: { databaseId: database.id, title: "Sub", parentDocumentId: row.id },
    });
    expect(sub.status).toEqual(200);
    expect((await sub.json()).data.document.parentDocumentId).toEqual(row.id);
  });

  it("should not nest a row under a document outside the database", async () => {
    const { admin, database } = await buildDatabase();
    const outside = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
    });

    const res = await server.post("/api/databaseRows.create", admin, {
      body: {
        databaseId: database.id,
        title: "Row",
        parentDocumentId: outside.id,
      },
    });
    expect(res.status).toEqual(400);
  });
});

describe("relation properties", () => {
  /**
   * Creates a database with a relation property and three documents.
   */
  async function buildRelations() {
    const { admin, database } = await buildDatabase();
    const relation = await createProperty(admin, {
      databaseId: database.id,
      name: "Depends on",
      type: DatabasePropertyType.Relation,
    });
    const build = (title: string, parent: Document = database) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: parent.collectionId,
        parentDocumentId: parent.id,
      });
    const [a, b, c] = [await build("A"), await build("B"), await build("C")];
    return { admin, database, relation, a, b, c, build };
  }

  it("should store and return the documents a row depends on", async () => {
    const { admin, database, relation, a, b } = await buildRelations();

    const res = await updateValues(admin, b.id, { [relation.id]: [a.id] });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.values[0].value).toEqual([a.id]);

    const query = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId: database.id },
    });
    const rows = await query.json();
    expect(
      rows.data.values.find(
        (v: { propertyId: string }) => v.propertyId === relation.id
      ).value
    ).toEqual([a.id]);
  });

  it("should reject a row that depends on itself", async () => {
    const { admin, relation, a } = await buildRelations();

    const res = await updateValues(admin, a.id, { [relation.id]: [a.id] });
    expect(res.status).toEqual(400);
  });

  it("should reject a document of another database", async () => {
    const { admin, database, relation, a, build } = await buildRelations();
    const other = await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
    });
    const outside = await build("Outside", other);

    const res = await updateValues(admin, a.id, {
      [relation.id]: [outside.id],
    });
    expect(res.status).toEqual(400);
  });

  it("should reject a document that does not exist", async () => {
    const { admin, relation, a } = await buildRelations();

    const res = await updateValues(admin, a.id, {
      [relation.id]: [randomUUID()],
    });
    expect(res.status).toEqual(400);
  });

  it("should reject a circular dependency", async () => {
    const { admin, relation, a, b } = await buildRelations();

    let res = await updateValues(admin, a.id, { [relation.id]: [b.id] });
    expect(res.status).toEqual(200);

    res = await updateValues(admin, b.id, { [relation.id]: [a.id] });
    expect(res.status).toEqual(400);
  });

  it("should filter rows by a document they depend on", async () => {
    const { admin, database, relation, a, b } = await buildRelations();
    await updateValues(admin, b.id, { [relation.id]: [a.id] });

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [{ propertyId: relation.id, operator: "is", value: a.id }],
      },
    });
    const body = await res.json();
    expect(body.data.documents.map((d: { title: string }) => d.title)).toEqual([
      "B",
    ]);
  });

  it("should store the dependency settings of a timeline view", async () => {
    const { admin, database, relation } = await buildRelations();

    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        databaseId: database.id,
        name: "Schedule",
        type: DatabaseViewType.Timeline,
        config: {
          timeline: { dependencyPropertyId: relation.id, autoShift: true },
        },
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.config.timeline.dependencyPropertyId).toEqual(relation.id);
    expect(body.data.config.timeline.autoShift).toEqual(true);
  });

  it("should store the section property of a timeline view", async () => {
    const { admin, database, relation } = await buildRelations();

    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        databaseId: database.id,
        name: "Sections",
        type: DatabaseViewType.Timeline,
        config: { timeline: { sectionPropertyId: relation.id } },
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.config.timeline.sectionPropertyId).toEqual(relation.id);
  });
});

describe("list and gallery views", () => {
  it("should create a list view with the open mode", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        databaseId: database.id,
        name: "Items",
        type: DatabaseViewType.List,
        config: { openIn: "center" },
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.type).toEqual(DatabaseViewType.List);
    expect(body.data.config.openIn).toEqual("center");
  });

  it("should store the gallery settings", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        databaseId: database.id,
        name: "Cards",
        type: DatabaseViewType.Gallery,
        config: { gallery: { preview: "none", cardSize: "large" } },
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.type).toEqual(DatabaseViewType.Gallery);
    expect(body.data.config.gallery).toEqual({
      preview: "none",
      cardSize: "large",
    });
  });

  it("should store the calendar mode", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        databaseId: database.id,
        name: "Week",
        type: DatabaseViewType.Calendar,
        config: { calendar: { mode: "week" } },
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.config.calendar.mode).toEqual("week");
  });

  it("should reject an unknown open mode", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        databaseId: database.id,
        name: "Bad",
        type: DatabaseViewType.List,
        config: { openIn: "popup" },
      },
    });
    expect(res.status).toEqual(400);
  });
});

describe("status properties", () => {
  const [todo, doing, done] = [randomUUID(), randomUUID(), randomUUID()];
  const choices = [
    { id: todo, name: "Not started", group: "todo" },
    { id: doing, name: "Working", group: "in_progress" },
    { id: done, name: "Finished", group: "done" },
  ];

  it("should reject a status property without choices", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "Status",
        type: DatabasePropertyType.Status,
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should store the group of each choice", async () => {
    const { admin, database } = await buildDatabase();

    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Status",
      type: DatabasePropertyType.Status,
      options: {
        choices: [
          { id: todo, name: "Not started" },
          { id: done, name: "Finished", group: "done" },
        ],
      },
    });
    expect(
      property.options.choices.map((choice: { group: string }) => choice.group)
    ).toEqual(["todo", "done"]);
  });

  it("should store, filter and sort values", async () => {
    const { admin, database } = await buildDatabase();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Status",
      type: DatabasePropertyType.Status,
      options: { choices },
    });
    const build = (title: string) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: database.collectionId,
        parentDocumentId: database.id,
      });
    const [a, b, c] = [await build("A"), await build("B"), await build("C")];

    expect(
      (await updateValues(admin, a.id, { [property.id]: done })).status
    ).toEqual(200);
    expect(
      (await updateValues(admin, b.id, { [property.id]: todo })).status
    ).toEqual(200);
    expect(
      (await updateValues(admin, c.id, { [property.id]: randomUUID() })).status
    ).toEqual(400);

    let res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [{ propertyId: property.id, operator: "is", value: done }],
      },
    });
    expect(
      (await res.json()).data.documents.map(
        (document: { title: string }) => document.title
      )
    ).toEqual(["A"]);

    res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        sorts: [{ propertyId: property.id, direction: "asc" }],
      },
    });
    expect(
      (await res.json()).data.documents.map(
        (document: { title: string }) => document.title
      )
    ).toEqual(["B", "A", "C"]);
  });
});

describe("email and phone properties", () => {
  it("should store valid values and reject invalid ones", async () => {
    const { admin, database } = await buildDatabase();
    const email = await createProperty(admin, {
      databaseId: database.id,
      name: "Email",
      type: DatabasePropertyType.Email,
    });
    const phone = await createProperty(admin, {
      databaseId: database.id,
      name: "Phone",
      type: DatabasePropertyType.Phone,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });

    let res = await updateValues(admin, document.id, {
      [email.id]: "someone@example.com",
      [phone.id]: "+82 10-1234-5678",
    });
    expect(res.status).toEqual(200);
    expect((await res.json()).data.values.length).toEqual(2);

    res = await updateValues(admin, document.id, {
      [email.id]: "not-an-email",
    });
    expect(res.status).toEqual(400);

    res = await updateValues(admin, document.id, { [phone.id]: "call me" });
    expect(res.status).toEqual(400);
  });
});

describe("computed properties", () => {
  const types = [
    DatabasePropertyType.CreatedTime,
    DatabasePropertyType.CreatedBy,
    DatabasePropertyType.UpdatedTime,
    DatabasePropertyType.UpdatedBy,
  ];

  it("should create the properties and reject writes to their values", async () => {
    const { admin, database } = await buildDatabase();
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });

    for (const type of types) {
      const property = await createProperty(admin, {
        databaseId: database.id,
        name: type,
        type,
      });
      const res = await updateValues(admin, document.id, {
        [property.id]: "2026-12-14",
      });
      expect(res.status).toEqual(400);
    }
  });

  it("should filter by the user who created a row", async () => {
    const { admin, database } = await buildDatabase();
    const other = await buildUser({ teamId: admin.teamId });
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Created by",
      type: DatabasePropertyType.CreatedBy,
    });
    await buildDocument({
      title: "Mine",
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });
    await buildDocument({
      title: "Theirs",
      teamId: admin.teamId,
      userId: other.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });

    const query = async (operator: string) => {
      const res = await server.post("/api/databaseRows.query", admin, {
        body: {
          databaseId: database.id,
          filters: [{ propertyId: property.id, operator, value: other.id }],
        },
      });
      return res;
    };

    const is = await query("is");
    expect(
      (await is.json()).data.documents.map(
        (document: { title: string }) => document.title
      )
    ).toEqual(["Theirs"]);

    const isNot = await query("is_not");
    expect(
      (await isNot.json()).data.documents.map(
        (document: { title: string }) => document.title
      )
    ).toEqual(["Mine"]);

    const empty = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [{ propertyId: property.id, operator: "is_empty" }],
      },
    });
    expect(empty.status).toEqual(400);
  });

  it("should sort by the time a row was created", async () => {
    const { admin, database } = await buildDatabase();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Created",
      type: DatabasePropertyType.CreatedTime,
    });
    const build = (title: string, createdAt: Date) =>
      buildDocument({
        title,
        createdAt,
        updatedAt: createdAt,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: database.collectionId,
        parentDocumentId: database.id,
      });
    await build("Middle", new Date("2026-02-01T00:00:00Z"));
    await build("Newest", new Date("2026-03-01T00:00:00Z"));
    await build("Oldest", new Date("2026-01-01T00:00:00Z"));

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        sorts: [{ propertyId: property.id, direction: "asc" }],
      },
    });
    expect(
      (await res.json()).data.documents.map(
        (document: { title: string }) => document.title
      )
    ).toEqual(["Oldest", "Middle", "Newest"]);
  });

  it("should not sort by the user who created a row", async () => {
    const { admin, database } = await buildDatabase();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Created by",
      type: DatabasePropertyType.CreatedBy,
    });

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        sorts: [{ propertyId: property.id, direction: "asc" }],
      },
    });
    expect(res.status).toEqual(400);
  });
});

describe("unique id properties", () => {
  /**
   * Creates a database with three documents, created in the order A, B, C.
   */
  async function buildNumberedRows() {
    const { admin, database } = await buildDatabase();
    const build = (title: string, createdAt: Date) =>
      buildDocument({
        title,
        createdAt,
        updatedAt: createdAt,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: database.collectionId,
        parentDocumentId: database.id,
      });
    const a = await build("A", new Date("2026-01-01T00:00:00Z"));
    const b = await build("B", new Date("2026-01-02T00:00:00Z"));
    const c = await build("C", new Date("2026-01-03T00:00:00Z"));
    return { admin, database, a, b, c };
  }

  const numbers = async (
    admin: User,
    databaseId: string,
    propertyId: string
  ) => {
    const res = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId },
    });
    const body = await res.json();
    const byDocument = new Map<string, number>(
      body.data.values
        .filter((v: { propertyId: string }) => v.propertyId === propertyId)
        .map((v: { documentId: string; value: number }) => [
          v.documentId,
          v.value,
        ])
    );
    return body.data.documents.map(
      (document: { id: string; title: string }) => [
        document.title,
        byDocument.get(document.id),
      ]
    );
  };

  it("should number existing rows when the property is created", async () => {
    const { admin, database } = await buildNumberedRows();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "ID",
      type: DatabasePropertyType.UniqueId,
      options: { prefix: "TASK" },
    });
    expect(property.options.prefix).toEqual("TASK");

    const rows = await numbers(admin, database.id, property.id);
    expect(Object.fromEntries(rows)).toEqual({ A: 1, B: 2, C: 3 });
  });

  it("should give a new row the next number", async () => {
    const { admin, database } = await buildNumberedRows();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "ID",
      type: DatabasePropertyType.UniqueId,
    });

    const res = await server.post("/api/databaseRows.create", admin, {
      body: { databaseId: database.id, title: "D" },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(
      body.data.values.find(
        (v: { propertyId: string }) => v.propertyId === property.id
      ).value
    ).toEqual(4);
  });

  it("should not change numbers when queried again", async () => {
    const { admin, database } = await buildNumberedRows();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "ID",
      type: DatabasePropertyType.UniqueId,
    });

    const first = await numbers(admin, database.id, property.id);
    const second = await numbers(admin, database.id, property.id);
    expect(second).toEqual(first);
    expect(
      await DocumentPropertyValue.count({ where: { propertyId: property.id } })
    ).toEqual(3);
  });

  it("should reject writing a value and a second unique id property", async () => {
    const { admin, database, a } = await buildNumberedRows();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "ID",
      type: DatabasePropertyType.UniqueId,
    });

    const write = await updateValues(admin, a.id, { [property.id]: 10 });
    expect(write.status).toEqual(400);

    const second = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "Other ID",
        type: DatabasePropertyType.UniqueId,
      },
    });
    expect(second.status).toEqual(400);
  });
});

describe("#databaseRows.export", () => {
  /**
   * Creates a database with a text and a number property, and three rows,
   * two of which hold values that a spreadsheet could read as formulas.
   */
  async function buildExportRows() {
    const { admin, database } = await buildDatabase();
    const notes = await createProperty(admin, {
      databaseId: database.id,
      name: "Notes",
      type: DatabasePropertyType.Text,
    });
    const estimate = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const build = (title: string) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: database.collectionId,
        parentDocumentId: database.id,
      });
    const [a, b] = [await build("=cmd"), await build("B")];
    await build("C");
    await updateValues(admin, a.id, {
      [notes.id]: "@x",
      [estimate.id]: -5,
    });
    await updateValues(admin, b.id, { [estimate.id]: 8 });
    return { admin, database, notes, estimate };
  }

  it("should write the rows in the order of the sorts and columns", async () => {
    const { admin, database, notes, estimate } = await buildExportRows();

    const res = await server.post("/api/databaseRows.export", admin, {
      body: {
        databaseId: database.id,
        propertyIds: [estimate.id, notes.id],
        sorts: [{ propertyId: estimate.id, direction: "desc" }],
      },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.rowCount).toEqual(3);
    expect(body.data.truncated).toEqual(false);
    expect(body.data.csv.startsWith("\uFEFF")).toBe(true);
    expect(parseCsv(body.data.csv)).toEqual([
      ["Name", "Estimate", "Notes"],
      ["B", "8", ""],
      ["'=cmd", "-5", "'@x"],
      ["C", "", ""],
    ]);
  });

  it("should apply the filters", async () => {
    const { admin, database, estimate } = await buildExportRows();

    const res = await server.post("/api/databaseRows.export", admin, {
      body: {
        databaseId: database.id,
        propertyIds: [estimate.id],
        filters: [
          {
            propertyId: estimate.id,
            operator: DatabaseFilterOperator.GreaterThan,
            value: 0,
          },
        ],
      },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.rowCount).toEqual(1);
    expect(parseCsv(body.data.csv)).toEqual([
      ["Name", "Estimate"],
      ["B", "8"],
    ]);
  });

  it("should write all properties when no columns are given", async () => {
    const { admin, database } = await buildExportRows();

    const res = await server.post("/api/databaseRows.export", admin, {
      body: { databaseId: database.id },
    });
    const body = await res.json();

    expect(parseCsv(body.data.csv)[0]).toEqual(["Name", "Notes", "Estimate"]);
  });

  it("should name the file after the database", async () => {
    const admin = await buildAdmin();
    const database = await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
      title: "Plan: 2026/Q1?",
    });

    const res = await server.post("/api/databaseRows.export", admin, {
      body: { databaseId: database.id },
    });
    const body = await res.json();

    expect(body.data.fileName).toEqual("Plan_ 2026_Q1_.csv");
  });

  it("should name only the related documents the user can read", async () => {
    const { admin, database } = await buildDatabase();
    const relation = await createProperty(admin, {
      databaseId: database.id,
      name: "Depends on",
      type: DatabasePropertyType.Relation,
    });
    const build = (title: string) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: database.collectionId,
        parentDocumentId: database.id,
      });
    const [a, b] = [await build("Visible"), await build("Hidden")];
    const row = await build("Row");
    await updateValues(admin, row.id, { [relation.id]: [a.id, b.id] });

    // The related document is moved out of the database.
    await b.update({ parentDocumentId: null });

    const res = await server.post("/api/databaseRows.export", admin, {
      body: { databaseId: database.id, propertyIds: [relation.id] },
    });
    const rows = parseCsv((await res.json()).data.csv);
    expect(rows.find((r) => r[0] === "Row")).toEqual(["Row", "Visible"]);
  });

  it("should reject a property of another database", async () => {
    const { admin, database } = await buildExportRows();
    const other = await buildDatabase();
    const property = await createProperty(other.admin, {
      databaseId: other.database.id,
      name: "Other",
      type: DatabasePropertyType.Text,
    });

    const res = await server.post("/api/databaseRows.export", admin, {
      body: { databaseId: database.id, propertyIds: [property.id] },
    });
    expect(res.status).toEqual(400);
  });

  it("should not export to a user who cannot read the database", async () => {
    const { database } = await buildExportRows();
    const outsider = await buildUser();

    const res = await server.post("/api/databaseRows.export", outsider, {
      body: { databaseId: database.id },
    });
    expect(res.status).toEqual(403);

    const xlsx = await server.post("/api/databaseRows.export", outsider, {
      body: { databaseId: database.id, format: "xlsx" },
    });
    expect(xlsx.status).toEqual(403);
  });

  it("should write a spreadsheet with typed cells and text as strings", async () => {
    const { admin, database, notes, estimate } = await buildExportRows();
    const done = await createProperty(admin, {
      databaseId: database.id,
      name: "Done",
      type: DatabasePropertyType.Checkbox,
    });
    const due = await createProperty(admin, {
      databaseId: database.id,
      name: "Due",
      type: DatabasePropertyType.Date,
    });
    const b = await Document.findOne({
      where: { parentDocumentId: database.id, title: "B" },
    });
    expect(b).not.toBeNull();
    await updateValues(admin, b?.id ?? "", {
      [done.id]: true,
      [due.id]: { start: "2026-03-05" },
    });

    const res = await server.post("/api/databaseRows.export", admin, {
      body: {
        databaseId: database.id,
        format: "xlsx",
        propertyIds: [estimate.id, notes.id, done.id, due.id],
        sorts: [{ propertyId: estimate.id, direction: "desc" }],
      },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.csv).toBeUndefined();
    expect(body.data.fileName).toMatch(/\.xlsx$/);
    expect(body.data.rowCount).toEqual(3);
    const file = Buffer.from(body.data.xlsx, "base64");
    expect(await readXlsx(file)).toEqual([
      ["Name", "Estimate", "Notes", "Done", "Due"],
      ["B", "8", "", "true", "2026-03-05"],
      ["=cmd", "-5", "@x", "false", ""],
      ["C", "", "", "false", ""],
    ]);

    let sheet = "";
    await ZipHelper.walk(file, async (entry) => {
      if (entry.fileName === "xl/worksheets/sheet1.xml") {
        sheet = (await entry.readBuffer(1024 * 1024)).toString("utf8");
      }
    });
    expect(sheet).not.toContain("<f");
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain(
      '<c r="A3" t="inlineStr"><is><t xml:space="preserve">=cmd</t></is></c>'
    );
    expect(sheet).toContain('<c r="B3"><v>-5</v></c>');
    expect(sheet).toContain('<c r="D2" t="b"><v>1</v></c>');
  });

  it("should write formulas that read related rows", async () => {
    const { admin, database } = await buildDatabase();
    const other = await buildOtherDatabase(admin);
    const hours = await createProperty(admin, {
      databaseId: other.id,
      name: "Hours",
      type: DatabasePropertyType.Number,
    });
    const tasks = await createProperty(admin, {
      databaseId: database.id,
      name: "Tasks",
      type: DatabasePropertyType.Relation,
      options: { relationDatabaseId: other.id },
    });
    const total = await createProperty(admin, {
      databaseId: database.id,
      name: "Total",
      type: DatabasePropertyType.Formula,
      options: {
        formula: `prop("${tasks.id}").map(current.prop("${hours.id}")).sum()`,
      },
    });
    const build = (title: string, parent: Document) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: parent.collectionId,
        parentDocumentId: parent.id,
      });
    const [first, second, row] = [
      await build("First", other),
      await build("Second", other),
      await build("Row", database),
    ];
    await updateValues(admin, first.id, { [hours.id]: 2 });
    await updateValues(admin, second.id, { [hours.id]: 3 });
    expect(
      (await updateValues(admin, row.id, { [tasks.id]: [first.id, second.id] }))
        .status
    ).toEqual(200);

    const csv = await server.post("/api/databaseRows.export", admin, {
      body: { databaseId: database.id, propertyIds: [total.id] },
    });
    expect(parseCsv((await csv.json()).data.csv)).toEqual([
      ["Name", "Total"],
      ["Row", "5"],
    ]);

    const xlsx = await server.post("/api/databaseRows.export", admin, {
      body: {
        databaseId: database.id,
        propertyIds: [total.id],
        format: "xlsx",
      },
    });
    const file = Buffer.from((await xlsx.json()).data.xlsx, "base64");
    expect(await readXlsx(file)).toEqual([
      ["Name", "Total"],
      ["Row", "5"],
    ]);
  });
});

describe("#databaseRows.import", () => {
  it("should create a row for each entry with its values", async () => {
    const { admin, database } = await buildDatabase();
    const estimate = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const notes = await createProperty(admin, {
      databaseId: database.id,
      name: "Notes",
      type: DatabasePropertyType.Text,
    });

    const res = await server.post("/api/databaseRows.import", admin, {
      body: {
        databaseId: database.id,
        rows: [
          { title: "First", values: { [estimate.id]: 3, [notes.id]: "a" } },
          { title: "Second", values: { [estimate.id]: 5 } },
        ],
      },
    });
    expect(res.status).toEqual(200);
    expect((await res.json()).data.created).toEqual(2);

    const rows = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        sorts: [{ propertyId: estimate.id, direction: "asc" }],
      },
    });
    const body = await rows.json();
    expect(
      body.data.documents.map((document: { title: string }) => document.title)
    ).toEqual(["First", "Second"]);
    expect(body.data.documents[0].publishedAt).toBeTruthy();
    expect(body.data.values.length).toEqual(3);
  });

  it("should not create rows twice when a request is sent again", async () => {
    const { admin, database } = await buildDatabase();
    const body = {
      databaseId: database.id,
      rows: [
        { id: randomUUID(), title: "A", values: {} },
        { id: randomUUID(), title: "B", values: {} },
      ],
    };

    const responses = await Promise.all([
      server.post("/api/databaseRows.import", admin, { body }),
      server.post("/api/databaseRows.import", admin, { body }),
    ]);
    expect(responses.map((res) => res.status)).toEqual([200, 200]);

    const rows = await Document.findAll({
      where: { parentDocumentId: database.id },
    });
    expect(rows.map((row) => row.id).sort()).toEqual(
      body.rows.map((row) => row.id).sort()
    );
  });

  it("should not accept the id of another document", async () => {
    const { admin, database } = await buildDatabase();
    const other = await buildDocument({ teamId: admin.teamId });

    const res = await server.post("/api/databaseRows.import", admin, {
      body: {
        databaseId: database.id,
        rows: [{ id: other.id, title: "A", values: {} }],
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should number the rows of a unique id property", async () => {
    const { admin, database } = await buildDatabase();
    const id = await createProperty(admin, {
      databaseId: database.id,
      name: "ID",
      type: DatabasePropertyType.UniqueId,
    });

    const res = await server.post("/api/databaseRows.import", admin, {
      body: {
        databaseId: database.id,
        rows: [
          { title: "A", values: {} },
          { title: "B", values: {} },
        ],
      },
    });
    expect(res.status).toEqual(200);

    const numbers = await DocumentPropertyValue.findAll({
      where: { propertyId: id.id },
    });
    expect(
      numbers.map((n) => n.valueNumber).sort((x, y) => (x ?? 0) - (y ?? 0))
    ).toEqual([1, 2]);
  });

  it("should ignore values of relation, file and computed properties", async () => {
    const { admin, database } = await buildDatabase();
    const file = await createProperty(admin, {
      databaseId: database.id,
      name: "Files",
      type: DatabasePropertyType.File,
    });
    const created = await createProperty(admin, {
      databaseId: database.id,
      name: "Created",
      type: DatabasePropertyType.CreatedTime,
    });

    const res = await server.post("/api/databaseRows.import", admin, {
      body: {
        databaseId: database.id,
        rows: [
          {
            title: "A",
            values: { [file.id]: "report.pdf", [created.id]: "2026-01-01" },
          },
        ],
      },
    });
    expect(res.status).toEqual(200);
    expect(
      await DocumentPropertyValue.count({
        where: { propertyId: [file.id, created.id] },
      })
    ).toEqual(0);
  });

  it("should name the row and property of an invalid value", async () => {
    const { admin, database } = await buildDatabase();
    const estimate = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });

    const res = await server.post("/api/databaseRows.import", admin, {
      body: {
        databaseId: database.id,
        rows: [
          { title: "A", values: { [estimate.id]: 1 } },
          { title: "B", values: { [estimate.id]: "many" } },
        ],
      },
    });
    const body = await res.json();

    expect(res.status).toEqual(400);
    expect(body.message).toContain("Row 2");
    expect(body.message).toContain("Estimate");

    // The first row is not kept when a later row fails.
    const rows = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId: database.id },
    });
    expect((await rows.json()).data.documents.length).toEqual(0);
  });

  it("should reject more rows than a batch allows", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databaseRows.import", admin, {
      body: {
        databaseId: database.id,
        rows: Array.from(
          { length: DatabaseValidation.maxImportBatch + 1 },
          () => ({
            title: "Row",
            values: {},
          })
        ),
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should reject an empty batch", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databaseRows.import", admin, {
      body: { databaseId: database.id, rows: [] },
    });
    expect(res.status).toEqual(400);
  });

  it("should not import for a user who cannot create documents", async () => {
    const { admin, database } = await buildDatabase();
    const viewer = await buildViewer({ teamId: admin.teamId });

    const res = await server.post("/api/databaseRows.import", viewer, {
      body: {
        databaseId: database.id,
        rows: [{ title: "A", values: {} }],
      },
    });
    expect(res.status).toEqual(403);
  });
});

describe("file properties", () => {
  async function buildFileRow() {
    const { admin, database } = await buildDatabase();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Files",
      type: DatabasePropertyType.File,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });
    return { admin, database, property, document };
  }

  it("should store an attachment of the row with its own details", async () => {
    const { admin, property, document } = await buildFileRow();
    const attachment = await buildAttachment(
      { teamId: admin.teamId, userId: admin.id, documentId: document.id },
      "report.pdf"
    );

    const res = await updateValues(admin, document.id, {
      [property.id]: [
        { id: attachment.id, name: "fake.exe", contentType: "x/y", size: 1 },
      ],
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.values[0].value).toEqual([
      {
        id: attachment.id,
        name: "report.pdf",
        contentType: "image/png",
        size: 1_000_000,
      },
    ]);
    const stored = await DocumentPropertyValue.findOne({
      where: { propertyId: property.id, documentId: document.id },
    });
    expect(stored?.valueIds).toEqual([attachment.id]);
    expect(stored?.valueText).toEqual("report.pdf");
  });

  it("should reject an attachment of another document", async () => {
    const { admin, property, document } = await buildFileRow();
    const attachment = await buildAttachment({
      teamId: admin.teamId,
      userId: admin.id,
    });

    const res = await updateValues(admin, document.id, {
      [property.id]: [
        {
          id: attachment.id,
          name: "a.png",
          contentType: "image/png",
          size: 1,
        },
      ],
    });
    expect(res.status).toEqual(400);
  });

  it("should reject an attachment of another team", async () => {
    const { admin, property, document } = await buildFileRow();
    const attachment = await buildAttachment({ documentId: document.id });

    const res = await updateValues(admin, document.id, {
      [property.id]: [
        {
          id: attachment.id,
          name: "a.png",
          contentType: "image/png",
          size: 1,
        },
      ],
    });
    expect(res.status).toEqual(400);
  });

  it("should filter rows by whether they have files", async () => {
    const { admin, database, property, document } = await buildFileRow();
    const empty = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });
    const attachment = await buildAttachment({
      teamId: admin.teamId,
      userId: admin.id,
      documentId: document.id,
    });
    await updateValues(admin, document.id, {
      [property.id]: [
        {
          id: attachment.id,
          name: "a.png",
          contentType: "image/png",
          size: 1,
        },
      ],
    });

    const query = async (operator: DatabaseFilterOperator) => {
      const res = await server.post("/api/databaseRows.query", admin, {
        body: {
          databaseId: database.id,
          filters: [{ propertyId: property.id, operator }],
        },
      });
      return (await res.json()).data.documents.map(
        (item: { id: string }) => item.id
      );
    };
    expect(await query(DatabaseFilterOperator.IsEmpty)).toEqual([empty.id]);
    expect(await query(DatabaseFilterOperator.IsNotEmpty)).toEqual([
      document.id,
    ]);
  });

  it("should count files and refuse sorting by them", async () => {
    const { admin, database, property } = await buildFileRow();

    const calculated = await server.post("/api/databaseRows.calculate", admin, {
      body: {
        databaseId: database.id,
        calculations: { [property.id]: "count_empty" },
      },
    });
    expect(calculated.status).toEqual(200);
    expect((await calculated.json()).data[property.id]).toEqual(1);

    const unique = await server.post("/api/databaseRows.calculate", admin, {
      body: {
        databaseId: database.id,
        calculations: { [property.id]: "count_unique" },
      },
    });
    expect(unique.status).toEqual(400);

    const sorted = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        sorts: [{ propertyId: property.id, direction: "asc" }],
      },
    });
    expect(sorted.status).toEqual(400);
  });
});

/**
 * Creates a row template through the API.
 *
 * @param user the user creating the template.
 * @param body the body of the request.
 * @returns the response.
 */
function createRowTemplate(user: User, body: Record<string, unknown>) {
  return server.post("/api/databaseRowTemplates.create", user, { body });
}

describe("row templates", () => {
  it("should create, list, update and delete a template", async () => {
    const { admin, database } = await buildDatabase();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });

    const created = await createRowTemplate(admin, {
      databaseId: database.id,
      name: "Bug report",
      title: "Bug: ",
      icon: "🐛",
      values: { [property.id]: 3 },
    });
    const createdBody = await created.json();
    expect(created.status).toEqual(200);
    expect(createdBody.data.name).toEqual("Bug report");
    expect(createdBody.data.values[property.id]).toEqual(3);
    expect(createdBody.data.isDefault).toEqual(false);
    expect(createdBody.data.index).toBeTruthy();

    await createRowTemplate(admin, {
      databaseId: database.id,
      name: "Second",
    });

    const list = await server.post("/api/databaseRowTemplates.list", admin, {
      body: { databaseId: database.id },
    });
    const listBody = await list.json();
    expect(list.status).toEqual(200);
    expect(listBody.data.map((t: { name: string }) => t.name)).toEqual([
      "Bug report",
      "Second",
    ]);

    const updated = await server.post(
      "/api/databaseRowTemplates.update",
      admin,
      {
        body: { id: createdBody.data.id, name: "Defect", title: null },
      }
    );
    const updatedBody = await updated.json();
    expect(updated.status).toEqual(200);
    expect(updatedBody.data.name).toEqual("Defect");
    expect(updatedBody.data.title).toBeNull();

    const deleted = await server.post(
      "/api/databaseRowTemplates.delete",
      admin,
      {
        body: { id: createdBody.data.id },
      }
    );
    expect(deleted.status).toEqual(200);

    const after = await server.post("/api/databaseRowTemplates.list", admin, {
      body: { databaseId: database.id },
    });
    expect((await after.json()).data).toHaveLength(1);
  });

  it("should keep a single default template", async () => {
    const { admin, database } = await buildDatabase();

    const first = await (
      await createRowTemplate(admin, {
        databaseId: database.id,
        name: "First",
        isDefault: true,
      })
    ).json();
    const second = await (
      await createRowTemplate(admin, {
        databaseId: database.id,
        name: "Second",
        isDefault: true,
      })
    ).json();
    expect(second.data.isDefault).toEqual(true);

    const third = await (
      await createRowTemplate(admin, {
        databaseId: database.id,
        name: "Third",
      })
    ).json();
    await server.post("/api/databaseRowTemplates.update", admin, {
      body: { id: third.data.id, isDefault: true },
    });

    const list = await server.post("/api/databaseRowTemplates.list", admin, {
      body: { databaseId: database.id },
    });
    const templates = (await list.json()).data as {
      id: string;
      isDefault: boolean;
    }[];
    expect(templates.filter((t) => t.isDefault).map((t) => t.id)).toEqual([
      third.data.id,
    ]);
    expect(templates.find((t) => t.id === first.data.id)?.isDefault).toBe(
      false
    );
  });

  it("should not allow a viewer to write templates", async () => {
    const { admin, database } = await buildDatabase();
    const viewer = await buildViewer({ teamId: admin.teamId });
    const template = await (
      await createRowTemplate(admin, {
        databaseId: database.id,
        name: "Template",
      })
    ).json();

    const created = await createRowTemplate(viewer, {
      databaseId: database.id,
      name: "Nope",
    });
    expect(created.status).toEqual(403);

    const updated = await server.post(
      "/api/databaseRowTemplates.update",
      viewer,
      {
        body: { id: template.data.id, name: "Nope" },
      }
    );
    expect(updated.status).toEqual(403);

    const deleted = await server.post(
      "/api/databaseRowTemplates.delete",
      viewer,
      {
        body: { id: template.data.id },
      }
    );
    expect(deleted.status).toEqual(403);
  });

  it("should reject values that cannot be stored in a template", async () => {
    const { admin, database } = await buildDatabase();
    const estimate = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const created = await createProperty(admin, {
      databaseId: database.id,
      name: "Created",
      type: DatabasePropertyType.CreatedTime,
    });
    const other = await buildDatabase();
    const foreign = await createProperty(other.admin, {
      databaseId: other.database.id,
      name: "Foreign",
      type: DatabasePropertyType.Number,
    });

    for (const values of [
      { [created.id]: "2026-01-01" },
      { [foreign.id]: 1 },
      { [estimate.id]: "many" },
    ]) {
      const res = await createRowTemplate(admin, {
        databaseId: database.id,
        name: "Invalid",
        values,
      });
      expect(res.status).toEqual(400);
    }
  });

  it("should not link a template of another team", async () => {
    const { admin, database } = await buildDatabase();
    const foreign = await buildTemplate();

    const res = await createRowTemplate(admin, {
      databaseId: database.id,
      name: "Linked",
      templateId: foreign.id,
    });
    expect(res.status).toEqual(404);
  });

  it("should not allow more templates than the limit", async () => {
    const { admin, database } = await buildDatabase();
    await Promise.all(
      Array.from({ length: DatabaseValidation.maxRowTemplates }, (_, i) =>
        server.post("/api/databaseRowTemplates.create", admin, {
          body: { databaseId: database.id, name: `Template ${i}` },
        })
      )
    );

    const res = await createRowTemplate(admin, {
      databaseId: database.id,
      name: "One too many",
    });
    expect(res.status).toEqual(400);
    // Filling a database up to the limit takes many requests.
  }, 30000);

  it("should create a row from a template", async () => {
    const { admin, database } = await buildDatabase();
    const estimate = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const note = await createProperty(admin, {
      databaseId: database.id,
      name: "Note",
      type: DatabasePropertyType.Text,
    });
    const template = await (
      await createRowTemplate(admin, {
        databaseId: database.id,
        name: "Task",
        title: "Task from template",
        values: { [estimate.id]: 3, [note.id]: "from template" },
      })
    ).json();

    const res = await server.post("/api/databaseRows.create", admin, {
      body: {
        databaseId: database.id,
        rowTemplateId: template.data.id,
        values: { [note.id]: "from request" },
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.document.title).toEqual("Task from template");

    const stored = Object.fromEntries(
      body.data.values.map((v: { propertyId: string; value: unknown }) => [
        v.propertyId,
        v.value,
      ])
    );
    expect(stored[estimate.id]).toEqual(3);
    expect(stored[note.id]).toEqual("from request");

    const titled = await server.post("/api/databaseRows.create", admin, {
      body: {
        databaseId: database.id,
        rowTemplateId: template.data.id,
        title: "Own title",
      },
    });
    expect((await titled.json()).data.document.title).toEqual("Own title");
  });

  it("should skip values of deleted properties", async () => {
    const { admin, database } = await buildDatabase();
    const kept = await createProperty(admin, {
      databaseId: database.id,
      name: "Kept",
      type: DatabasePropertyType.Number,
    });
    const removed = await createProperty(admin, {
      databaseId: database.id,
      name: "Removed",
      type: DatabasePropertyType.Number,
    });
    const template = await (
      await createRowTemplate(admin, {
        databaseId: database.id,
        name: "Task",
        values: { [kept.id]: 1, [removed.id]: 2 },
      })
    ).json();
    await server.post("/api/databaseProperties.delete", admin, {
      body: { id: removed.id },
    });

    const res = await server.post("/api/databaseRows.create", admin, {
      body: { databaseId: database.id, rowTemplateId: template.data.id },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(
      body.data.values.map((v: { propertyId: string }) => v.propertyId)
    ).toEqual([kept.id]);
  });

  it("should copy the body of the linked document template", async () => {
    const { admin, database } = await buildDatabase();
    const documentTemplate = await buildTemplate({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      text: "Steps to reproduce",
    });
    const template = await (
      await createRowTemplate(admin, {
        databaseId: database.id,
        name: "Bug",
        templateId: documentTemplate.id,
      })
    ).json();

    const res = await server.post("/api/databaseRows.create", admin, {
      body: {
        databaseId: database.id,
        title: "Crash",
        rowTemplateId: template.data.id,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.document.text).toContain("Steps to reproduce");
  });

  it("should not find a template of another database", async () => {
    const { admin, database } = await buildDatabase();
    const other = await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
    });
    const template = await (
      await createRowTemplate(admin, {
        databaseId: other.id,
        name: "Elsewhere",
      })
    ).json();

    const res = await server.post("/api/databaseRows.create", admin, {
      body: { databaseId: database.id, rowTemplateId: template.data.id },
    });
    expect(res.status).toEqual(404);
  });
});

describe("relations between databases", () => {
  /**
   * Creates two databases and a relation from the first to the second.
   *
   * @param twoWay whether the relation gets a pair in the second database.
   */
  async function buildLinked(twoWay = true) {
    const { admin, database } = await buildDatabase();
    const other = await buildOtherDatabase(admin);
    const res = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "Tasks",
        type: DatabasePropertyType.Relation,
        options: { relationDatabaseId: other.id },
        ...(twoWay ? { twoWay: { name: "Project" } } : {}),
      },
    });
    expect(res.status).toEqual(200);
    const body = await res.json();
    const build = (title: string, parent: Document) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: parent.collectionId,
        parentDocumentId: parent.id,
      });
    return {
      admin,
      database,
      other,
      relation: body.data,
      pair: body.relatedProperty,
      build,
    };
  }

  /** Reads the ids a document holds for a property, or null without a value. */
  async function relatedIds(documentId: string, propertyId: string) {
    const value = await DocumentPropertyValue.findOne({
      where: { documentId, propertyId },
    });
    return value ? value.valueIds : null;
  }

  it("should relate to rows of another database", async () => {
    const { admin, database, other, relation, build } =
      await buildLinked(false);
    const [row, target, inside] = [
      await build("Row", database),
      await build("Target", other),
      await build("Inside", database),
    ];
    expect(relation.options.relationDatabaseId).toEqual(other.id);
    expect(relation.options.relatedPropertyId).toBeUndefined();

    let res = await updateValues(admin, row.id, { [relation.id]: [target.id] });
    expect(res.status).toEqual(200);
    expect(await relatedIds(row.id, relation.id)).toEqual([target.id]);

    res = await updateValues(admin, row.id, { [relation.id]: [inside.id] });
    expect(res.status).toEqual(400);
  });

  it("should not store the database of the property as the target", async () => {
    const { admin, database } = await buildDatabase();
    const relation = await createProperty(admin, {
      databaseId: database.id,
      name: "Depends on",
      type: DatabasePropertyType.Relation,
      options: { relationDatabaseId: database.id },
    });
    expect(relation.options.relationDatabaseId).toBeUndefined();
  });

  it("should reject a database the user cannot read", async () => {
    const { admin, database } = await buildDatabase();
    const hiddenCollection = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
      permission: null,
    });
    const hidden = await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: hiddenCollection.id,
    });
    // A member who can update the database but cannot read the other one.
    const member = await buildUser({ teamId: admin.teamId });

    const res = await server.post("/api/databaseProperties.create", member, {
      body: {
        databaseId: database.id,
        name: "Tasks",
        type: DatabasePropertyType.Relation,
        options: { relationDatabaseId: hidden.id },
      },
    });
    expect(res.status).toEqual(403);
  });

  it("should not pair with a database the user cannot update", async () => {
    const { admin, database, other } = await buildLinked(false);
    // The other database can only be read by members of the team.
    const otherCollection = await Collection.findByPk(
      other.collectionId as string,
      { rejectOnEmpty: true }
    );
    await otherCollection.update({ permission: CollectionPermission.Read });
    const member = await buildUser({ teamId: admin.teamId });
    const body = {
      databaseId: database.id,
      type: DatabasePropertyType.Relation,
      options: { relationDatabaseId: other.id },
    };

    let res = await server.post("/api/databaseProperties.create", member, {
      body: { ...body, name: "Paired", twoWay: { name: "Back" } },
    });
    expect(res.status).toEqual(403);

    res = await server.post("/api/databaseProperties.create", member, {
      body: { ...body, name: "One way" },
    });
    expect(res.status).toEqual(200);
  });

  it("should not pair with the database of the property", async () => {
    const { admin, database } = await buildDatabase();
    const res = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "Tasks",
        type: DatabasePropertyType.Relation,
        twoWay: { name: "Back" },
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should create the pair in the other database", async () => {
    const { admin, database, other, relation, pair } = await buildLinked();

    expect(pair.name).toEqual("Project");
    expect(pair.databaseId).toEqual(other.id);
    expect(pair.options).toEqual({
      relationDatabaseId: database.id,
      relatedPropertyId: relation.id,
    });
    expect(relation.options.relatedPropertyId).toEqual(pair.id);

    const res = await server.post("/api/databaseProperties.list", admin, {
      body: { databaseId: other.id },
    });
    expect((await res.json()).data.map((p: { id: string }) => p.id)).toEqual([
      pair.id,
    ]);
  });

  it("should keep both sides of a two-way relation in step", async () => {
    const { admin, database, other, relation, pair, build } =
      await buildLinked();
    const row = await build("Row", database);
    const [first, second] = [
      await build("First", other),
      await build("Second", other),
    ];

    await updateValues(admin, row.id, { [relation.id]: [first.id, second.id] });
    expect(await relatedIds(first.id, pair.id)).toEqual([row.id]);
    expect(await relatedIds(second.id, pair.id)).toEqual([row.id]);

    await updateValues(admin, row.id, { [relation.id]: [second.id] });
    expect(await relatedIds(first.id, pair.id)).toBeNull();
    expect(await relatedIds(second.id, pair.id)).toEqual([row.id]);

    // Writing from the other side changes the first side as well.
    const res = await updateValues(admin, first.id, { [pair.id]: [row.id] });
    expect(res.status).toEqual(200);
    expect(await relatedIds(row.id, relation.id)).toEqual([
      second.id,
      first.id,
    ]);

    await updateValues(admin, row.id, { [relation.id]: null });
    expect(await relatedIds(first.id, pair.id)).toBeNull();
    expect(await relatedIds(second.id, pair.id)).toBeNull();
  });

  it("should reject a pair value with too many documents", async () => {
    const { admin, database, other, relation, pair, build } =
      await buildLinked();
    const target = await build("Target", other);
    // The ids need not belong to documents, which are slow to create.
    const rows = Array.from(
      { length: DatabaseValidation.maxRelations },
      () => ({
        id: randomUUID(),
      })
    );
    await DocumentPropertyValue.create({
      documentId: target.id,
      propertyId: pair.id,
      databaseId: other.id,
      teamId: admin.teamId,
      value: rows.map((row) => row.id),
      valueIds: rows.map((row) => row.id),
    });
    const extra = await build("Extra", database);

    const res = await updateValues(admin, extra.id, {
      [relation.id]: [target.id],
    });
    expect(res.status).toEqual(400);
    expect(await relatedIds(extra.id, relation.id)).toBeNull();
  });

  it("should make the pair one way when the property is deleted", async () => {
    const { admin, database, other, relation, pair, build } =
      await buildLinked();
    const row = await build("Row", database);
    const target = await build("Target", other);
    await updateValues(admin, row.id, { [relation.id]: [target.id] });

    const res = await server.post("/api/databaseProperties.delete", admin, {
      body: { id: relation.id },
    });
    expect(res.status).toEqual(200);

    const kept = await DatabaseProperty.findByPk(pair.id);
    expect(kept?.options.relatedPropertyId).toBeUndefined();
    expect(kept?.options.relationDatabaseId).toEqual(database.id);
    expect(await relatedIds(target.id, pair.id)).toEqual([row.id]);
  });

  it("should not change the database or the pair of a relation", async () => {
    const { admin, database, other, relation, pair } = await buildLinked();

    const res = await server.post("/api/databaseProperties.update", admin, {
      body: {
        id: relation.id,
        options: {
          relationDatabaseId: database.id,
          relatedPropertyId: randomUUID(),
        },
      },
    });
    expect(res.status).toEqual(200);
    expect((await res.json()).data.options).toEqual({
      relationDatabaseId: other.id,
      relatedPropertyId: pair.id,
    });
  });

  it("should return the related documents the user can read", async () => {
    const { admin, database, other, relation, build } =
      await buildLinked(false);
    const [row, visible, removed] = [
      await build("Row", database),
      await build("Visible", other),
      await build("Removed", other),
    ];
    await updateValues(admin, row.id, {
      [relation.id]: [visible.id, removed.id],
    });
    await removed.destroy();

    const query = async (user: User) => {
      const res = await server.post("/api/databaseRows.query", user, {
        body: { databaseId: database.id },
      });
      return (await res.json()).data.related as {
        id: string;
        title: string;
        collectionId: string;
        path: string;
      }[];
    };
    const related = await query(admin);
    expect(related.map((d) => d.id)).toEqual([visible.id]);
    expect(related[0].collectionId).toEqual(other.collectionId);
    expect(related[0].path).toBeTruthy();

    // A member who can read the database but not the database it refers to.
    const otherCollection = await Collection.findByPk(
      other.collectionId as string,
      { rejectOnEmpty: true }
    );
    await otherCollection.update({ permission: null });
    const member = await buildUser({ teamId: admin.teamId });
    expect(await query(member)).toEqual([]);

    const res = await server.post("/api/documentProperties.list", member, {
      body: { documentId: row.id },
    });
    const body = await res.json();
    expect(body.data.length).toEqual(1);
    expect(body.related).toEqual([]);

    const listed = await server.post("/api/documentProperties.list", admin, {
      body: { documentId: row.id },
    });
    expect(
      (await listed.json()).related.map((d: { id: string }) => d.id)
    ).toEqual([visible.id]);
  });

  it("should name related rows of another database in an export", async () => {
    const { admin, database, other, relation, build } =
      await buildLinked(false);
    const row = await build("Row", database);
    const target = await build("Target", other);
    await updateValues(admin, row.id, { [relation.id]: [target.id] });

    const res = await server.post("/api/databaseRows.export", admin, {
      body: { databaseId: database.id, propertyIds: [relation.id] },
    });
    const rows = parseCsv((await res.json()).data.csv);
    expect(rows.find((r) => r[0] === "Row")).toEqual(["Row", "Target"]);
  });
});

describe("rollups", () => {
  /**
   * Creates two databases, a relation from the first to the second and a
   * number, a select, a checkbox and a date property in the second.
   */
  async function buildRollups() {
    const { admin, database } = await buildDatabase();
    const other = await buildOtherDatabase(admin);
    const relation = await createProperty(admin, {
      databaseId: database.id,
      name: "Tasks",
      type: DatabasePropertyType.Relation,
      options: { relationDatabaseId: other.id },
    });
    const choice = { id: randomUUID(), name: "Todo", color: "#ff0000" };
    const [points, kind, done, due] = [
      await createProperty(admin, {
        databaseId: other.id,
        name: "Points",
        type: DatabasePropertyType.Number,
      }),
      await createProperty(admin, {
        databaseId: other.id,
        name: "Kind",
        type: DatabasePropertyType.Select,
        options: { choices: [choice] },
      }),
      await createProperty(admin, {
        databaseId: other.id,
        name: "Done",
        type: DatabasePropertyType.Checkbox,
      }),
      await createProperty(admin, {
        databaseId: other.id,
        name: "Due",
        type: DatabasePropertyType.Date,
      }),
    ];
    const build = (title: string, parent: Document) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: parent.collectionId,
        parentDocumentId: parent.id,
      });
    const row = await build("Row", database);
    const [first, second] = [
      await build("First", other),
      await build("Second", other),
    ];
    await updateValues(admin, first.id, {
      [points.id]: 3,
      [kind.id]: choice.id,
      [done.id]: true,
      [due.id]: { start: "2026-03-05" },
    });
    await updateValues(admin, second.id, {
      [points.id]: 5,
      [done.id]: false,
      [due.id]: { start: "2026-02-01" },
    });
    await updateValues(admin, row.id, {
      [relation.id]: [first.id, second.id],
    });

    return {
      admin,
      database,
      other,
      relation,
      points,
      kind,
      done,
      due,
      row,
      createRollup: (
        name: string,
        target: string,
        calculation: string,
        user: User = admin
      ) =>
        server.post("/api/databaseProperties.create", user, {
          body: {
            databaseId: database.id,
            name,
            type: DatabasePropertyType.Rollup,
            options: {
              rollupRelationPropertyId: relation.id,
              rollupTargetPropertyId: target,
              rollupCalculation: calculation,
            },
          },
        }),
    };
  }

  /** Reads the rollup values of a row through the rows query. */
  async function rollupOf(
    user: User,
    databaseId: string,
    documentId: string,
    propertyId: string
  ) {
    const res = await server.post("/api/databaseRows.query", user, {
      body: { databaseId },
    });
    expect(res.status).toEqual(200);
    const { values } = (await res.json()).data;
    return values.find(
      (value: { documentId: string; propertyId: string }) =>
        value.documentId === documentId && value.propertyId === propertyId
    )?.value;
  }

  it("should validate the options of a rollup", async () => {
    const { admin, database, other, points, createRollup } =
      await buildRollups();
    const local = await createProperty(admin, {
      databaseId: database.id,
      name: "Notes",
      type: DatabasePropertyType.Text,
    });

    expect((await createRollup("Total", points.id, "sum")).status).toEqual(200);
    expect(
      (await createRollup("Titles", "title", "show_original")).status
    ).toEqual(200);

    // A property of the database itself, not of the related one.
    expect((await createRollup("Local", local.id, "count_all")).status).toEqual(
      400
    );
    // A calculation that does not fit the property.
    expect((await createRollup("Bad sum", "title", "sum")).status).toEqual(400);

    // The relation must be a relation property of the database.
    const res = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "Bad relation",
        type: DatabasePropertyType.Rollup,
        options: {
          rollupRelationPropertyId: local.id,
          rollupTargetPropertyId: "title",
          rollupCalculation: "show_original",
        },
      },
    });
    expect(res.status).toEqual(400);

    // A rollup cannot read a relation of the related database.
    const inner = await createProperty(admin, {
      databaseId: other.id,
      name: "Siblings",
      type: DatabasePropertyType.Relation,
    });
    expect(
      (await createRollup("Relation", inner.id, "count_all")).status
    ).toEqual(400);

    // Neither can it read through a relation that is not its own.
    const res2 = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "Foreign",
        type: DatabasePropertyType.Rollup,
        options: {
          rollupRelationPropertyId: inner.id,
          rollupTargetPropertyId: "title",
          rollupCalculation: "count_all",
        },
      },
    });
    expect(res2.status).toEqual(400);
  });

  it("should calculate sums and averages", async () => {
    const { admin, database, points, row, createRollup } = await buildRollups();
    const sum = (await (await createRollup("Sum", points.id, "sum")).json())
      .data;
    const average = (
      await (await createRollup("Average", points.id, "average")).json()
    ).data;

    expect(await rollupOf(admin, database.id, row.id, sum.id)).toEqual({
      kind: "number",
      value: 8,
    });
    expect(await rollupOf(admin, database.id, row.id, average.id)).toEqual({
      kind: "number",
      value: 4,
    });
  });

  it("should show the original values of a select and titles", async () => {
    const { admin, database, kind, row, createRollup } = await buildRollups();
    const selects = (
      await (await createRollup("Kinds", kind.id, "show_original")).json()
    ).data;
    const titles = (
      await (await createRollup("Titles", "title", "show_original")).json()
    ).data;

    expect(await rollupOf(admin, database.id, row.id, selects.id)).toEqual({
      kind: "items",
      items: [{ text: "Todo", color: "#ff0000" }],
    });
    const items = (await rollupOf(admin, database.id, row.id, titles.id)).items;
    expect(items.map((item: { text: string }) => item.text).sort()).toEqual([
      "First",
      "Second",
    ]);
  });

  it("should calculate the share of checked rows and the earliest date", async () => {
    const { admin, database, done, due, row, createRollup } =
      await buildRollups();
    const checked = (
      await (await createRollup("Checked", done.id, "percent_checked")).json()
    ).data;
    const earliest = (
      await (await createRollup("Earliest", due.id, "min")).json()
    ).data;

    expect(await rollupOf(admin, database.id, row.id, checked.id)).toEqual({
      kind: "percent",
      value: 50,
    });
    expect(await rollupOf(admin, database.id, row.id, earliest.id)).toEqual({
      kind: "date",
      value: { start: "2026-02-01", time: false },
    });
  });

  it("should leave out related documents the user cannot read", async () => {
    const { admin, database, other, row, createRollup } = await buildRollups();
    const count = (
      await (await createRollup("Count", "title", "count_all")).json()
    ).data;
    const otherCollection = await Collection.findByPk(
      other.collectionId as string,
      { rejectOnEmpty: true }
    );
    await otherCollection.update({ permission: null });
    const member = await buildUser({ teamId: admin.teamId });

    expect(await rollupOf(admin, database.id, row.id, count.id)).toEqual({
      kind: "number",
      value: 2,
    });
    expect(await rollupOf(member, database.id, row.id, count.id)).toEqual({
      kind: "number",
      value: 0,
    });

    const res = await server.post("/api/documentProperties.list", member, {
      body: { documentId: row.id },
    });
    const listed = (await res.json()).data.find(
      (value: { propertyId: string }) => value.propertyId === count.id
    );
    expect(listed.value).toEqual({ kind: "number", value: 0 });
  });

  it("should have no value when the property it reads was deleted", async () => {
    const { admin, database, points, row, createRollup } = await buildRollups();
    const sum = (await (await createRollup("Sum", points.id, "sum")).json())
      .data;
    expect(await rollupOf(admin, database.id, row.id, sum.id)).toBeTruthy();

    const deleted = await server.post("/api/databaseProperties.delete", admin, {
      body: { id: points.id },
    });
    expect(deleted.status).toEqual(200);

    expect(await rollupOf(admin, database.id, row.id, sum.id)).toBeNull();
  });

  it("should not write, filter, sort or calculate rollups", async () => {
    const { admin, database, points, row, createRollup } = await buildRollups();
    const sum = (await (await createRollup("Sum", points.id, "sum")).json())
      .data;

    expect((await updateValues(admin, row.id, { [sum.id]: 4 })).status).toEqual(
      400
    );

    let res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        sorts: [{ propertyId: sum.id, direction: "asc" }],
      },
    });
    expect(res.status).toEqual(400);

    res = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [
          { propertyId: sum.id, operator: DatabaseFilterOperator.Is, value: 8 },
        ],
      },
    });
    expect(res.status).toEqual(400);

    res = await server.post("/api/databaseRows.calculate", admin, {
      body: { databaseId: database.id, calculations: { [sum.id]: "sum" } },
    });
    expect(res.status).toEqual(400);

    res = await server.post("/api/databaseRows.calculate", admin, {
      body: {
        databaseId: database.id,
        calculations: { [sum.id]: "count_all" },
      },
    });
    expect(res.status).toEqual(200);
  });

  it("should write rollups as text in an export", async () => {
    const { admin, database, points, done, createRollup } =
      await buildRollups();
    const sum = (await (await createRollup("Sum", points.id, "sum")).json())
      .data;
    const checked = (
      await (await createRollup("Checked", done.id, "percent_checked")).json()
    ).data;
    const titles = (
      await (await createRollup("Titles", "title", "show_original")).json()
    ).data;

    const res = await server.post("/api/databaseRows.export", admin, {
      body: {
        databaseId: database.id,
        propertyIds: [sum.id, checked.id, titles.id],
      },
    });
    const rows = parseCsv((await res.json()).data.csv);
    const line = rows.find((r) => r[0] === "Row");
    expect(line?.slice(1, 3)).toEqual(["8", "50%"]);
    expect(line?.[3].split(", ").sort()).toEqual(["First", "Second"]);
  });
});

describe("formulas", () => {
  /**
   * Creates a database with a number, a checkbox, a text and a date property
   * and a row that holds 4, true, "Ann" and 5 March.
   */
  async function buildFormulas() {
    const { admin, database } = await buildDatabase();
    const create = (
      name: string,
      type: DatabasePropertyType,
      options?: Record<string, unknown>
    ) =>
      createProperty(admin, {
        databaseId: database.id,
        name,
        type,
        options,
      });
    const [amount, done, owner, due] = [
      await create("Amount", DatabasePropertyType.Number),
      await create("Done", DatabasePropertyType.Checkbox),
      await create("Owner", DatabasePropertyType.Text),
      await create("Due", DatabasePropertyType.Date),
    ];
    const row = await buildDocument({
      title: "Row",
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });
    await updateValues(admin, row.id, {
      [amount.id]: 4,
      [done.id]: true,
      [owner.id]: "Ann",
      [due.id]: { start: "2026-03-05" },
    });

    return {
      admin,
      database,
      amount,
      done,
      owner,
      due,
      row,
      createFormula: (name: string, formula: string, user: User = admin) =>
        server.post("/api/databaseProperties.create", user, {
          body: {
            databaseId: database.id,
            name,
            type: DatabasePropertyType.Formula,
            options: { formula },
          },
        }),
    };
  }

  /** Reads the value of a formula of a row through the rows query. */
  async function formulaOf(
    user: User,
    databaseId: string,
    documentId: string,
    propertyId: string
  ) {
    const res = await server.post("/api/databaseRows.query", user, {
      body: { databaseId },
    });
    expect(res.status).toEqual(200);
    const { values } = (await res.json()).data;
    return values.find(
      (value: { documentId: string; propertyId: string }) =>
        value.documentId === documentId && value.propertyId === propertyId
    )?.value;
  }

  it("should reject a formula that is not valid", async () => {
    const { createFormula } = await buildFormulas();

    const res = await createFormula("Broken", "1 +");
    expect(res.status).toEqual(400);
    expect((await res.json()).message).toContain("position");
  });

  it("should reject a formula that reads an unknown property", async () => {
    const { createFormula } = await buildFormulas();

    const res = await createFormula("Unknown", `prop("${randomUUID()}")`);
    expect(res.status).toEqual(400);
  });

  it("should accept an empty formula and give it no value", async () => {
    const { admin, database, row, createFormula } = await buildFormulas();

    const res = await createFormula("Empty", "");
    expect(res.status).toEqual(200);
    const { id } = (await res.json()).data;
    expect(await formulaOf(admin, database.id, row.id, id)).toBeNull();
  });

  it("should reject a formula that reads itself", async () => {
    const { admin, amount, createFormula } = await buildFormulas();
    const first = (
      await (await createFormula("First", `prop("${amount.id}")`)).json()
    ).data;
    const second = (
      await (await createFormula("Second", `prop("${first.id}") + 1`)).json()
    ).data;

    const res = await server.post("/api/databaseProperties.update", admin, {
      body: { id: first.id, options: { formula: `prop("${second.id}")` } },
    });
    expect(res.status).toEqual(400);
  });

  it("should reject formulas that read formulas too deep", async () => {
    const { amount, createFormula } = await buildFormulas();
    let formula = `prop("${amount.id}")`;
    let status = 200;
    for (let i = 0; i <= DatabaseValidation.maxFormulaReferences + 1; i++) {
      const res = await createFormula(`Level ${i}`, formula);
      status = res.status;
      if (status !== 200) {
        break;
      }
      formula = `prop("${(await res.json()).data.id}")`;
    }
    expect(status).toEqual(400);
  });

  it("should calculate from number, checkbox, text and date properties", async () => {
    const { admin, database, amount, done, owner, due, row, createFormula } =
      await buildFormulas();
    const create = async (name: string, formula: string) =>
      (await (await createFormula(name, formula)).json()).data;
    const number = await create("Double", `prop("${amount.id}") * 2`);
    const text = await create(
      "Label",
      `prop("${owner.id}") + " has " + prop("${amount.id}")`
    );
    const checkbox = await create("Big", `prop("${amount.id}") > 3`);
    const flag = await create("Flag", `if(prop("${done.id}"), "done", "open")`);
    const date = await create("Later", `dateAdd(prop("${due.id}"), 1, "days")`);
    const title = await create("Title", `upper(prop("title"))`);

    expect(await formulaOf(admin, database.id, row.id, number.id)).toEqual({
      kind: "number",
      value: 8,
    });
    expect(await formulaOf(admin, database.id, row.id, text.id)).toEqual({
      kind: "text",
      value: "Ann has 4",
    });
    expect(await formulaOf(admin, database.id, row.id, checkbox.id)).toEqual({
      kind: "boolean",
      value: true,
    });
    expect(await formulaOf(admin, database.id, row.id, flag.id)).toEqual({
      kind: "text",
      value: "done",
    });
    const later = await formulaOf(admin, database.id, row.id, date.id);
    expect(later.kind).toEqual("date");
    expect(later.value.start).toContain("2026-03-06");
    expect(await formulaOf(admin, database.id, row.id, title.id)).toEqual({
      kind: "text",
      value: "ROW",
    });
  });

  it("should list the formulas of a document", async () => {
    const { admin, amount, row, createFormula } = await buildFormulas();
    const double = (
      await (await createFormula("Double", `prop("${amount.id}") * 2`)).json()
    ).data;

    const res = await server.post("/api/documentProperties.list", admin, {
      body: { documentId: row.id },
    });
    expect(res.status).toEqual(200);
    const found = (await res.json()).data.find(
      (value: { propertyId: string }) => value.propertyId === double.id
    );
    expect(found.value).toEqual({ kind: "number", value: 8 });
  });

  it("should calculate a formula that reads a formula", async () => {
    const { admin, database, amount, row, createFormula } =
      await buildFormulas();
    const first = (
      await (await createFormula("First", `prop("${amount.id}") + 1`)).json()
    ).data;
    const second = (
      await (await createFormula("Second", `prop("${first.id}") * 10`)).json()
    ).data;

    expect(await formulaOf(admin, database.id, row.id, second.id)).toEqual({
      kind: "number",
      value: 50,
    });
  });

  it("should calculate a formula that reads a rollup", async () => {
    const { admin, database } = await buildDatabase();
    const other = await buildOtherDatabase(admin);
    const relation = await createProperty(admin, {
      databaseId: database.id,
      name: "Tasks",
      type: DatabasePropertyType.Relation,
      options: { relationDatabaseId: other.id },
    });
    const points = await createProperty(admin, {
      databaseId: other.id,
      name: "Points",
      type: DatabasePropertyType.Number,
    });
    const rollup = await createProperty(admin, {
      databaseId: database.id,
      name: "Total",
      type: DatabasePropertyType.Rollup,
      options: {
        rollupRelationPropertyId: relation.id,
        rollupTargetPropertyId: points.id,
        rollupCalculation: "sum",
      },
    });
    const build = (title: string, parent: Document) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: parent.collectionId,
        parentDocumentId: parent.id,
      });
    const row = await build("Row", database);
    const task = await build("Task", other);
    await updateValues(admin, task.id, { [points.id]: 6 });
    await updateValues(admin, row.id, { [relation.id]: [task.id] });

    const res = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "Plus one",
        type: DatabasePropertyType.Formula,
        options: { formula: `prop("${rollup.id}") + 1` },
      },
    });
    expect(res.status).toEqual(200);
    const formula = (await res.json()).data;

    expect(await formulaOf(admin, database.id, row.id, formula.id)).toEqual({
      kind: "number",
      value: 7,
    });
  });

  it("should give an error value once a property it reads is deleted", async () => {
    const { admin, database, amount, row, createFormula } =
      await buildFormulas();
    const double = (
      await (await createFormula("Double", `prop("${amount.id}") * 2`)).json()
    ).data;

    const deleted = await server.post("/api/databaseProperties.delete", admin, {
      body: { id: amount.id },
    });
    expect(deleted.status).toEqual(200);

    expect(await formulaOf(admin, database.id, row.id, double.id)).toEqual({
      kind: "error",
      message: "Property not found",
    });
  });

  it("should not allow values, sorts, filters or rollups on a formula", async () => {
    const { admin, database, amount, row, createFormula } =
      await buildFormulas();
    const double = (
      await (await createFormula("Double", `prop("${amount.id}") * 2`)).json()
    ).data;

    expect(
      (await updateValues(admin, row.id, { [double.id]: 1 })).status
    ).toEqual(400);
    const sorted = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        sorts: [{ propertyId: double.id, direction: "asc" }],
      },
    });
    expect(sorted.status).toEqual(400);
    const filtered = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [{ propertyId: double.id, operator: "is", value: 8 }],
      },
    });
    expect(filtered.status).toEqual(400);

    const relation = await createProperty(admin, {
      databaseId: database.id,
      name: "Self",
      type: DatabasePropertyType.Relation,
      options: { relationDatabaseId: database.id },
    });
    const rollup = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "Rolled",
        type: DatabasePropertyType.Rollup,
        options: {
          rollupRelationPropertyId: relation.id,
          rollupTargetPropertyId: double.id,
          rollupCalculation: "count_all",
        },
      },
    });
    expect(rollup.status).toEqual(400);
  });

  it("should write formulas as text in an export", async () => {
    const { admin, database, amount, done, createFormula } =
      await buildFormulas();
    const double = (
      await (await createFormula("Double", `prop("${amount.id}") * 2`)).json()
    ).data;
    const flag = (
      await (await createFormula("Flag", `prop("${done.id}")`)).json()
    ).data;
    const broken = (
      await (await createFormula("Broken", `prop("${amount.id}") / 0`)).json()
    ).data;

    const res = await server.post("/api/databaseRows.export", admin, {
      body: {
        databaseId: database.id,
        propertyIds: [double.id, flag.id, broken.id],
      },
    });
    expect(res.status).toEqual(200);
    const rows = parseCsv((await res.json()).data.csv);
    const line = rows.find((r) => r[0] === "Row");
    expect(line?.slice(1, 4)).toEqual(["8", "true", ""]);
  });
});

describe("#databases.create", () => {
  it("should create a database document with a table view", async () => {
    const admin = await buildAdmin();
    const collection = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
    });

    const res = await server.post("/api/databases.create", admin, {
      body: { collectionId: collection.id, title: "Tasks" },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.id).toEqual(body.data.documentId);
    expect(body.data.collectionId).toEqual(collection.id);
    expect(body.data.parentDocumentId).toBeNull();
    expect(body.data.title).toEqual("Tasks");
    expect(body.data.url).toBeTruthy();
    expect(body.data.properties).toEqual([]);
    expect(body.data.views.length).toEqual(1);
    expect(body.data.views[0].type).toEqual(DatabaseViewType.Table);
    expect(body.data.views[0].name).toEqual("Table");

    const document = await Document.findByPk(body.data.id, {
      rejectOnEmpty: true,
    });
    expect(document.publishedAt).toBeTruthy();
    expect(document.fullWidth).toEqual(true);
    expect(
      await Database.count({ where: { documentId: document.id } })
    ).toEqual(1);
  });

  it("should create a date property for a calendar view", async () => {
    const admin = await buildAdmin();
    const collection = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
    });

    const res = await server.post("/api/databases.create", admin, {
      body: {
        collectionId: collection.id,
        viewType: DatabaseViewType.Calendar,
        datePropertyName: "Due",
      },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.properties.length).toEqual(1);
    expect(body.data.properties[0].name).toEqual("Due");
    expect(body.data.properties[0].type).toEqual(DatabasePropertyType.Date);
    expect(body.data.views[0].type).toEqual(DatabaseViewType.Calendar);
    expect(body.data.views[0].name).toEqual("Calendar");
    expect(body.data.views[0].config.datePropertyId).toEqual(
      body.data.properties[0].id
    );
  });

  it("should create a status property for a board view", async () => {
    const admin = await buildAdmin();
    const collection = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
    });

    const res = await server.post("/api/databases.create", admin, {
      body: {
        collectionId: collection.id,
        viewType: DatabaseViewType.Board,
        statusPropertyName: "Stage",
        statusChoiceNames: ["Open", "Doing", "Closed"],
      },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.properties.length).toEqual(1);
    const [property] = body.data.properties;
    expect(property.name).toEqual("Stage");
    expect(property.type).toEqual(DatabasePropertyType.Status);
    expect(
      property.options.choices.map((c: { name: string; group: string }) => [
        c.name,
        c.group,
      ])
    ).toEqual([
      ["Open", "todo"],
      ["Doing", "in_progress"],
      ["Closed", "done"],
    ]);
    expect(body.data.views[0].config.groupByPropertyId).toEqual(property.id);
  });

  it("should nest the database under a document of the collection", async () => {
    const { admin, database } = await buildDatabase();
    const parent = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
    });

    const res = await server.post("/api/databases.create", admin, {
      body: {
        collectionId: database.collectionId,
        parentDocumentId: parent.id,
        viewName: "All",
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.parentDocumentId).toEqual(parent.id);
    expect(body.data.views[0].name).toEqual("All");

    const other = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
    });
    const elsewhere = await server.post("/api/databases.create", admin, {
      body: { collectionId: other.id, parentDocumentId: parent.id },
    });
    expect(elsewhere.status).toEqual(400);
  });

  it("should not allow a viewer to create a database", async () => {
    const admin = await buildAdmin();
    const viewer = await buildViewer({ teamId: admin.teamId });
    const collection = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
    });

    const res = await server.post("/api/databases.create", viewer, {
      body: { collectionId: collection.id },
    });
    expect(res.status).toEqual(403);
  });
});

describe("#databases.info", () => {
  it("should return the database with its views and properties", async () => {
    const { admin, database } = await buildDatabase();
    const property = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });

    const res = await server.post("/api/databases.info", admin, {
      body: { id: database.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.id).toEqual(database.id);
    expect(body.data.title).toEqual(database.title);
    expect(body.data.properties.map((p: { id: string }) => p.id)).toEqual([
      property.id,
    ]);
    expect(body.data.views.length).toEqual(1);
  });

  it("should not return a document that is not a database", async () => {
    const { admin, database } = await buildDatabase();
    const row = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });

    const res = await server.post("/api/databases.info", admin, {
      body: { id: row.id },
    });
    expect(res.status).toEqual(404);
  });
});

describe("restoring a database", () => {
  it("should restore the rows that were deleted with it", async () => {
    const { admin, database } = await buildDatabase();
    const build = (parentDocumentId: string) =>
      buildDocument({
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: database.collectionId,
        parentDocumentId,
      });
    const row = await build(database.id);
    const subItem = await build(row.id);
    const trashed = await build(database.id);
    const trashedChild = await build(trashed.id);
    const post = (path: string, id: string) =>
      server.post(path, admin, { body: { id } });

    expect((await post("/api/documents.delete", trashed.id)).status).toBe(200);
    expect((await post("/api/documents.delete", database.id)).status).toBe(200);
    expect(await Document.count({ where: { id: [row.id, subItem.id] } })).toBe(
      0
    );
    expect((await post("/api/documents.restore", database.id)).status).toBe(
      200
    );

    const restored = await Document.findAll({
      where: { id: [row.id, subItem.id, trashed.id, trashedChild.id] },
    });
    expect(restored.map((document) => document.id).sort()).toEqual(
      [row.id, subItem.id].sort()
    );

    const collection = await server.post("/api/collections.documents", admin, {
      body: { id: database.collectionId },
    });
    const node = (await collection.json()).data.find(
      (item: { id: string }) => item.id === database.id
    );
    expect(node.children.map((item: { id: string }) => item.id)).toEqual([
      row.id,
    ]);
    expect(node.children[0].children[0].id).toEqual(subItem.id);
  });

  it("should not restore the nested documents of other documents", async () => {
    const { admin, database } = await buildDatabase();
    const parent = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
    });
    const child = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: parent.id,
    });
    for (const path of ["/api/documents.delete", "/api/documents.restore"]) {
      await server.post(path, admin, { body: { id: parent.id } });
    }
    expect(await Document.findByPk(parent.id)).toBeTruthy();
    expect(await Document.findByPk(child.id)).toBeNull();
  });
});

describe("#databases.list", () => {
  it("should list the databases the user can read", async () => {
    const { admin, database } = await buildDatabase();
    const second = await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
    });
    const elsewhere = await buildOtherDatabase(admin);
    // A document that is not a database is not listed.
    await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
    });
    // Nor is a database of another team.
    await buildDatabase();

    const res = await server.post("/api/databases.list", admin, {
      body: {},
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.map((d: { id: string }) => d.id).sort()).toEqual(
      [database.id, second.id, elsewhere.id].sort()
    );

    const filtered = await server.post("/api/databases.list", admin, {
      body: { collectionId: database.collectionId },
    });
    expect(
      (await filtered.json()).data.map((d: { id: string }) => d.id).sort()
    ).toEqual([database.id, second.id].sort());
  });

  it("should list a database in a collection that was just created", async () => {
    const { admin } = await buildDatabase();
    // The collections the user can access are cached by this.
    await admin.collectionIds();

    const recent = await buildOtherDatabase(admin);
    const res = await server.post("/api/databases.list", admin, {
      body: { collectionId: recent.collectionId },
    });
    expect((await res.json()).data.map((d: { id: string }) => d.id)).toEqual([
      recent.id,
    ]);
  });

  it("should leave out databases of collections the user cannot read", async () => {
    const { admin, database } = await buildDatabase();
    const hiddenCollection = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
      permission: null,
    });
    await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: hiddenCollection.id,
    });
    const member = await buildUser({ teamId: admin.teamId });

    const res = await server.post("/api/databases.list", member, {
      body: {},
    });
    expect((await res.json()).data.map((d: { id: string }) => d.id)).toEqual([
      database.id,
    ]);
  });
});

describe("#databases.list views and descriptions", () => {
  it("should return the views in order and the description", async () => {
    const { admin, database } = await buildDatabase();
    await Database.update(
      { description: "Tasks of the team" },
      { where: { documentId: database.id } }
    );
    for (const [name, index] of [
      ["Later", "b"],
      ["Earlier", "a"],
    ]) {
      const res = await server.post("/api/databaseViews.create", admin, {
        body: {
          databaseId: database.id,
          name,
          type: DatabaseViewType.Table,
          index,
        },
      });
      expect(res.status).toEqual(200);
    }

    const res = await server.post("/api/databases.list", admin, {
      body: { collectionId: database.collectionId },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.length).toEqual(1);
    expect(body.data[0].description).toEqual("Tasks of the team");
    expect(body.data[0].views.map((v: { name: string }) => v.name)).toEqual([
      "Earlier",
      "Later",
    ]);
  });

  it("should not query more as there are more databases", async () => {
    /**
     * Lists the databases of a new admin who has a number of them, counting
     * the queries that are made.
     *
     * @param count the number of databases.
     * @returns the number of queries.
     */
    const countQueries = async (count: number) => {
      const { admin, database } = await buildDatabase();
      for (let i = 1; i < count; i++) {
        await buildDatabaseDocument({
          teamId: admin.teamId,
          userId: admin.id,
          collectionId: database.collectionId,
        });
      }
      const views = vi.spyOn(DatabaseView, "findAll");
      const databases = vi.spyOn(Database, "findAll");
      try {
        const res = await server.post("/api/databases.list", admin, {
          body: {},
        });
        expect((await res.json()).data.length).toEqual(count);
        return views.mock.calls.length + databases.mock.calls.length;
      } finally {
        views.mockRestore();
        databases.mockRestore();
      }
    };

    const one = await countQueries(1);
    const three = await countQueries(3);
    expect(one).toEqual(2);
    expect(three).toEqual(one);
  });

  it("should return no description for a new database", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databases.list", admin, {
      body: { collectionId: database.collectionId },
    });
    const body = await res.json();
    expect(body.data[0].description).toBeNull();
    expect(body.data[0].views).toEqual([]);
  });
});

describe("#databases.update", () => {
  it("should require authentication", async () => {
    const res = await server.post("/api/databases.update", { body: {} });
    expect(res.status).toEqual(401);
  });

  it("should set the description of a database", async () => {
    const { admin, database } = await buildDatabase();
    const member = await buildUser({ teamId: admin.teamId });

    const res = await server.post("/api/databases.update", member, {
      body: { id: database.id, description: "  What the team works on  " },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.description).toEqual("What the team works on");

    const info = await server.post("/api/databases.info", admin, {
      body: { id: database.id },
    });
    expect((await info.json()).data.description).toEqual(
      "What the team works on"
    );
  });

  it("should remove the description with null", async () => {
    const { admin, database } = await buildDatabase();
    await Database.update(
      { description: "Old" },
      { where: { documentId: database.id } }
    );

    const res = await server.post("/api/databases.update", admin, {
      body: { id: database.id, description: null },
    });
    expect(res.status).toEqual(200);
    expect((await res.json()).data.description).toBeNull();
    const stored = await Database.findByPk(database.id);
    expect(stored?.description).toBeNull();
  });

  it("should not allow a read only user to change the description", async () => {
    const { admin, database } = await buildDatabase();
    const viewer = await buildViewer({ teamId: admin.teamId });

    const res = await server.post("/api/databases.update", viewer, {
      body: { id: database.id, description: "Changed" },
    });
    expect(res.status).toEqual(403);
  });

  it("should not allow a user of another team to change the description", async () => {
    const { database } = await buildDatabase();
    const outsider = await buildUser();

    const res = await server.post("/api/databases.update", outsider, {
      body: { id: database.id, description: "Changed" },
    });
    expect(res.status).toEqual(403);
  });

  it("should reject a description that is too long", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databases.update", admin, {
      body: { id: database.id, description: "a".repeat(1001) },
    });
    expect(res.status).toEqual(400);
  });
});

describe("#databaseRows.query with a search", () => {
  /**
   * Creates a database with a text and a select property, and rows whose
   * titles and values hold characters that are wildcards in SQL.
   */
  async function buildSearchRows() {
    const { admin, database } = await buildDatabase();
    const [urgent, later] = [randomUUID(), randomUUID()];
    const notes = await createProperty(admin, {
      databaseId: database.id,
      name: "Notes",
      type: DatabasePropertyType.Text,
    });
    const status = await createProperty(admin, {
      databaseId: database.id,
      name: "Status",
      type: DatabasePropertyType.Select,
      options: {
        choices: [
          { id: urgent, name: "Urgent" },
          { id: later, name: "Later" },
        ],
      },
    });

    const build = (title: string) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: database.collectionId,
        parentDocumentId: database.id,
      });
    const alpha = await build("Alpha report");
    const beta = await build("Beta");
    const gamma = await build("Gamma");
    await build("1000 items");
    await build("under_score");
    await build("back\\slash");

    await updateValues(admin, beta.id, { [notes.id]: "Takes 100% effort" });
    await updateValues(admin, gamma.id, { [status.id]: urgent });
    await updateValues(admin, alpha.id, { [status.id]: later });

    return { admin, database, status, urgent };
  }

  const search = async (
    user: User,
    body: Record<string, unknown>
  ): Promise<string[]> => {
    const res = await server.post("/api/databaseRows.query", user, { body });
    expect(res.status).toEqual(200);
    const json = await res.json();
    return json.data.documents
      .map((document: { title: string }) => document.title)
      .sort();
  };

  it("should find rows by title, text value and choice name", async () => {
    const { admin, database } = await buildSearchRows();
    const databaseId = database.id;

    expect(await search(admin, { databaseId, query: "report" })).toEqual([
      "Alpha report",
    ]);
    expect(await search(admin, { databaseId, query: "EFFORT" })).toEqual([
      "Beta",
    ]);
    expect(await search(admin, { databaseId, query: "urg" })).toEqual([
      "Gamma",
    ]);
    expect(await search(admin, { databaseId, query: "   " })).toHaveLength(6);
  });

  it("should match wildcards only as themselves", async () => {
    const { admin, database } = await buildSearchRows();
    const databaseId = database.id;

    expect(await search(admin, { databaseId, query: "100%" })).toEqual([
      "Beta",
    ]);
    expect(await search(admin, { databaseId, query: "a_p" })).toEqual([]);
    expect(await search(admin, { databaseId, query: "r_s" })).toEqual([
      "under_score",
    ]);
    expect(await search(admin, { databaseId, query: "k\\s" })).toEqual([
      "back\\slash",
    ]);
  });

  it("should combine the search with the filters", async () => {
    const { admin, database, status, urgent } = await buildSearchRows();
    const filters = [
      {
        propertyId: status.id,
        operator: DatabaseFilterOperator.Is,
        value: urgent,
      },
    ];

    expect(
      await search(admin, { databaseId: database.id, filters, query: "gam" })
    ).toEqual(["Gamma"]);
    expect(
      await search(admin, { databaseId: database.id, filters, query: "alpha" })
    ).toEqual([]);
  });

  it("should apply the search to calculations", async () => {
    const { admin, database } = await buildSearchRows();

    const res = await server.post("/api/databaseRows.calculate", admin, {
      body: {
        databaseId: database.id,
        query: "a",
        calculations: { title: "count_all" },
      },
    });
    expect(res.status).toEqual(200);
    // Alpha report, Beta, Gamma and back\slash have an "a" in their title,
    // and Alpha report is also Later.
    expect((await res.json()).data.title).toEqual(4);
  });

  it("should not search the rows of a database the user cannot read", async () => {
    const { database } = await buildSearchRows();
    const outsider = await buildUser();

    const res = await server.post("/api/databaseRows.query", outsider, {
      body: { databaseId: database.id, query: "alpha" },
    });
    expect(res.status).toEqual(403);
  });

  it("should reject a query that is too long", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId: database.id, query: "a".repeat(201) },
    });
    expect(res.status).toEqual(400);
  });
});

describe("#databases.convert", () => {
  /**
   * Creates a published document in a new collection of a new admin.
   *
   * @param text the body of the document.
   * @returns the admin, the collection and the document.
   */
  async function buildConvertible(text: string) {
    const admin = await buildAdmin();
    const collection = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
      title: "Plans",
      text,
    });
    return { admin, collection, document };
  }

  it("should move the body, comments and attachments to the first row", async () => {
    const { admin, collection, document } = await buildConvertible("Hello");
    const child = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
      parentDocumentId: document.id,
    });
    const comment = await buildComment({
      userId: admin.id,
      documentId: document.id,
    });
    const attachment = await buildAttachment({
      teamId: admin.teamId,
      userId: admin.id,
      documentId: document.id,
    });
    const content = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "Keep this body",
              marks: [
                {
                  type: "comment",
                  attrs: { id: comment.id, userId: admin.id },
                },
              ],
            },
          ],
        },
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "file",
              marks: [
                { type: "link", attrs: { href: attachment.redirectUrl } },
              ],
            },
          ],
        },
      ],
    };
    const ydoc = new Y.Doc();
    ydoc.getXmlFragment("default");
    await document.update({
      content,
      state: Buffer.from(Y.encodeStateAsUpdate(ydoc)),
    });
    const { stateGeneration } = document;

    const res = await server.post("/api/databases.convert", admin, {
      body: { documentId: document.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.id).toEqual(document.id);
    expect(body.data.views.length).toEqual(1);
    expect(body.data.views[0].type).toEqual(DatabaseViewType.Table);
    expect(body.data.properties).toEqual([]);
    expect(body.policies.length).toBeGreaterThan(0);
    expect(
      await Database.count({ where: { documentId: document.id } })
    ).toEqual(1);

    const rowId = body.data.rowDocumentId;
    const row = await Document.findByPk(rowId, { rejectOnEmpty: true });
    expect(row.title).toEqual("Plans");
    expect(row.parentDocumentId).toEqual(document.id);
    expect(row.publishedAt).toBeTruthy();
    expect(row.text).toContain("Keep this body");
    expect(JSON.stringify(row.content)).toContain(comment.id);
    expect(await databaseIdOf(row.id)).toEqual(document.id);
    expect(await databaseIdOf(child.id)).toEqual(document.id);

    const structure = (
      await Collection.findByPk(collection.id, {
        includeDocumentStructure: true,
        rejectOnEmpty: true,
      })
    ).documentStructure;
    const node = structure?.find((item) => item.id === document.id);
    expect(node?.children[0].id).toEqual(row.id);

    expect(
      (await Comment.findByPk(comment.id, { rejectOnEmpty: true })).documentId
    ).toEqual(row.id);
    expect(
      (await Attachment.findByPk(attachment.id, { rejectOnEmpty: true }))
        .documentId
    ).toEqual(row.id);

    const emptied = await Document.unscoped().findOne({
      where: { id: document.id },
      rejectOnEmpty: true,
    });
    expect(emptied.text).toEqual("");
    expect(JSON.stringify(emptied.content)).not.toContain("Keep this body");
    expect(emptied.stateGeneration).toEqual(stateGeneration + 1);
    expect(emptied.state?.length).toBeGreaterThan(0);
    const state = new Y.Doc();
    Y.applyUpdate(state, emptied.state ?? new Uint8Array());
    expect(
      JSON.stringify(yDocToProsemirrorJSON(state, "default"))
    ).not.toContain("Keep this body");
  });

  it("should not create a row for a document without a body", async () => {
    const { admin, document } = await buildConvertible("");

    const res = await server.post("/api/databases.convert", admin, {
      body: { documentId: document.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.rowDocumentId).toBeNull();
    expect(
      await Document.count({ where: { parentDocumentId: document.id } })
    ).toEqual(0);
  });

  it("should not allow a read only user", async () => {
    const { admin, document } = await buildConvertible("Hello");
    const viewer = await buildViewer({ teamId: admin.teamId });

    const res = await server.post("/api/databases.convert", viewer, {
      body: { documentId: document.id },
    });

    expect(res.status).toEqual(403);
    expect(
      await Database.count({ where: { documentId: document.id } })
    ).toEqual(0);
  });

  it("should not allow a user of another team", async () => {
    const { document } = await buildConvertible("Hello");
    const user = await buildUser();

    const res = await server.post("/api/databases.convert", user, {
      body: { documentId: document.id },
    });

    expect([403, 404]).toContain(res.status);
    expect(
      await Database.count({ where: { documentId: document.id } })
    ).toEqual(0);
  });

  it("should reject a document that is already a database", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databases.convert", admin, {
      body: { documentId: database.id },
    });

    expect(res.status).toEqual(400);
  });

  it("should reject a template", async () => {
    const { admin, document } = await buildConvertible("Hello");
    await document.update({ template: true });

    const res = await server.post("/api/databases.convert", admin, {
      body: { documentId: document.id },
    });

    // A template cannot be updated as a document.
    expect(res.status).toEqual(403);
    expect(
      await Database.count({ where: { documentId: document.id } })
    ).toEqual(0);
  });

  it("should reject a draft outside of a collection", async () => {
    const admin = await buildAdmin();
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: null,
    });

    const res = await server.post("/api/databases.convert", admin, {
      body: { documentId: document.id },
    });

    expect(res.status).toEqual(400);
  });

  it("should reject an archived document", async () => {
    const { admin, document } = await buildConvertible("Hello");
    await document.update({ archivedAt: new Date() });

    const res = await server.post("/api/databases.convert", admin, {
      body: { documentId: document.id },
    });

    // An archived document cannot be updated.
    expect(res.status).toEqual(403);
  });
});

describe("button properties", () => {
  it("should store the label and actions of a button", async () => {
    const { admin, database } = await buildDatabase();
    const date = await createProperty(admin, {
      databaseId: database.id,
      name: "Done at",
      type: DatabasePropertyType.Date,
    });
    const person = await createProperty(admin, {
      databaseId: database.id,
      name: "Owner",
      type: DatabasePropertyType.Person,
    });
    const other = await buildOtherDatabase(admin);

    const button = await createProperty(admin, {
      databaseId: database.id,
      name: "Complete",
      type: DatabasePropertyType.Button,
      options: {
        label: "Mark done",
        actions: [
          {
            type: "set_values",
            values: {
              [date.id]: { $now: true },
              [person.id]: { $actor: true },
            },
          },
          { type: "create_row", databaseId: other.id, title: "Follow up" },
          { type: "notify", personPropertyId: person.id, message: "Done" },
        ],
      },
    });

    expect(button.options.label).toEqual("Mark done");
    expect(button.options.actions).toHaveLength(3);
    expect(button.options.actions[0].values[date.id]).toEqual({ $now: true });
  });

  it("should not allow $now on a property that is not a date", async () => {
    const { admin, database } = await buildDatabase();
    const person = await createProperty(admin, {
      databaseId: database.id,
      name: "Owner",
      type: DatabasePropertyType.Person,
    });

    const res = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "Complete",
        type: DatabasePropertyType.Button,
        options: {
          actions: [
            { type: "set_values", values: { [person.id]: { $now: true } } },
          ],
        },
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should not allow $actor on a property that is not a person", async () => {
    const { admin, database } = await buildDatabase();
    const text = await createProperty(admin, {
      databaseId: database.id,
      name: "Notes",
      type: DatabasePropertyType.Text,
    });

    const res = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "Complete",
        type: DatabasePropertyType.Button,
        options: {
          actions: [
            { type: "set_values", values: { [text.id]: { $actor: true } } },
          ],
        },
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should not allow actions on a property of another database", async () => {
    const { admin, database } = await buildDatabase();
    const other = await buildOtherDatabase(admin);
    const text = await createProperty(admin, {
      databaseId: other.id,
      name: "Notes",
      type: DatabasePropertyType.Text,
    });

    const res = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "Complete",
        type: DatabasePropertyType.Button,
        options: {
          actions: [{ type: "set_values", values: { [text.id]: "done" } }],
        },
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should not create rows in a database the user cannot read", async () => {
    const { admin, database } = await buildDatabase();
    const stranger = await buildAdmin();
    const other = await buildOtherDatabase(stranger);

    const res = await server.post("/api/databaseProperties.create", admin, {
      body: {
        databaseId: database.id,
        name: "Complete",
        type: DatabasePropertyType.Button,
        options: {
          actions: [{ type: "create_row", databaseId: other.id }],
        },
      },
    });
    expect(res.status).not.toEqual(200);
  });

  it("should check the actions when a button is updated", async () => {
    const { admin, database } = await buildDatabase();
    const text = await createProperty(admin, {
      databaseId: database.id,
      name: "Notes",
      type: DatabasePropertyType.Text,
    });
    const button = await createProperty(admin, {
      databaseId: database.id,
      name: "Complete",
      type: DatabasePropertyType.Button,
    });

    const res = await server.post("/api/databaseProperties.update", admin, {
      body: {
        id: button.id,
        options: {
          actions: [
            { type: "set_values", values: { [text.id]: { $now: true } } },
          ],
        },
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should not store a value for a button", async () => {
    const { admin, database } = await buildDatabase();
    const button = await createProperty(admin, {
      databaseId: database.id,
      name: "Complete",
      type: DatabasePropertyType.Button,
    });
    const row = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });

    const res = await updateValues(admin, row.id, { [button.id]: "clicked" });
    expect(res.status).toEqual(400);
    expect(
      await DocumentPropertyValue.count({ where: { propertyId: button.id } })
    ).toEqual(0);
  });

  it("should not filter or sort by a button", async () => {
    const { admin, database } = await buildDatabase();
    const button = await createProperty(admin, {
      databaseId: database.id,
      name: "Complete",
      type: DatabasePropertyType.Button,
    });

    const filtered = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        filters: [
          { propertyId: button.id, operator: DatabaseFilterOperator.IsEmpty },
        ],
      },
    });
    expect(filtered.status).toEqual(400);

    const sorted = await server.post("/api/databaseRows.query", admin, {
      body: {
        databaseId: database.id,
        sorts: [{ propertyId: button.id, direction: "asc" }],
      },
    });
    expect(sorted.status).toEqual(400);
  });

  it("should leave buttons out of an export", async () => {
    const { admin, database } = await buildDatabase();
    await createProperty(admin, {
      databaseId: database.id,
      name: "Notes",
      type: DatabasePropertyType.Text,
    });
    const button = await createProperty(admin, {
      databaseId: database.id,
      name: "Complete",
      type: DatabasePropertyType.Button,
    });

    const res = await server.post("/api/databaseRows.export", admin, {
      body: { databaseId: database.id },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(parseCsv(body.data.csv)[0]).toEqual(["Name", "Notes"]);

    const named = await server.post("/api/databaseRows.export", admin, {
      body: { databaseId: database.id, propertyIds: [button.id] },
    });
    expect(parseCsv((await named.json()).data.csv)[0]).toEqual(["Name"]);
  });

  it("should skip button values of an import", async () => {
    const { admin, database } = await buildDatabase();
    const button = await createProperty(admin, {
      databaseId: database.id,
      name: "Complete",
      type: DatabasePropertyType.Button,
    });

    const res = await server.post("/api/databaseRows.import", admin, {
      body: {
        databaseId: database.id,
        rows: [{ title: "Row", values: { [button.id]: "clicked" } }],
      },
    });
    expect(res.status).toEqual(200);
    expect(
      await DocumentPropertyValue.count({ where: { propertyId: button.id } })
    ).toEqual(0);
  });

  it("should not allow a button in a row template", async () => {
    const { admin, database } = await buildDatabase();
    const button = await createProperty(admin, {
      databaseId: database.id,
      name: "Complete",
      type: DatabasePropertyType.Button,
    });

    const res = await server.post("/api/databaseRowTemplates.create", admin, {
      body: {
        databaseId: database.id,
        name: "Template",
        values: { [button.id]: "clicked" },
      },
    });
    expect(res.status).toEqual(400);
  });
});

describe("chart and form views", () => {
  /**
   * Creates a database with a text, a number and a formula property, and a
   * form view that requires the title and the text.
   */
  async function buildForm() {
    const { admin, database } = await buildDatabase();
    const notes = await createProperty(admin, {
      databaseId: database.id,
      name: "Notes",
      type: DatabasePropertyType.Text,
    });
    const estimate = await createProperty(admin, {
      databaseId: database.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        databaseId: database.id,
        name: "Request",
        type: DatabaseViewType.Form,
        config: {
          form: {
            questions: [
              { propertyId: "title", required: true },
              { propertyId: notes.id, required: true },
              { propertyId: estimate.id },
            ],
          },
        },
      },
    });
    expect(res.status).toEqual(200);
    const view = (await res.json()).data;
    return { admin, database, notes, estimate, view };
  }

  it("should require the answers to required questions of a form", async () => {
    const { admin, database, notes, view } = await buildForm();

    const untitled = await server.post("/api/databaseRows.create", admin, {
      body: {
        databaseId: database.id,
        viewId: view.id,
        values: { [notes.id]: "Some notes" },
      },
    });
    expect(untitled.status).toEqual(400);

    const unanswered = await server.post("/api/databaseRows.create", admin, {
      body: { databaseId: database.id, viewId: view.id, title: "Request" },
    });
    expect(unanswered.status).toEqual(400);

    const answered = await server.post("/api/databaseRows.create", admin, {
      body: {
        databaseId: database.id,
        viewId: view.id,
        title: "Request",
        values: { [notes.id]: "Some notes" },
      },
    });
    expect(answered.status).toEqual(200);
  });

  it("should not require answers without the form view", async () => {
    const { admin, database } = await buildForm();

    const res = await server.post("/api/databaseRows.create", admin, {
      body: { databaseId: database.id },
    });
    expect(res.status).toEqual(200);
  });

  it("should skip required questions of deleted properties", async () => {
    const { admin, database, notes, view } = await buildForm();
    await server.post("/api/databaseProperties.delete", admin, {
      body: { id: notes.id },
    });

    const res = await server.post("/api/databaseRows.create", admin, {
      body: { databaseId: database.id, viewId: view.id, title: "Request" },
    });
    expect(res.status).toEqual(200);
  });

  it("should not ask for computed or button properties", async () => {
    const { admin, database } = await buildDatabase();
    const button = await createProperty(admin, {
      databaseId: database.id,
      name: "Complete",
      type: DatabasePropertyType.Button,
    });
    const created = await createProperty(admin, {
      databaseId: database.id,
      name: "Created",
      type: DatabasePropertyType.CreatedTime,
    });

    for (const property of [button, created]) {
      const res = await server.post("/api/databaseViews.create", admin, {
        body: {
          databaseId: database.id,
          name: "Form",
          type: DatabaseViewType.Form,
          config: { form: { questions: [{ propertyId: property.id }] } },
        },
      });
      expect(res.status).toEqual(400);
    }
  });

  it("should check the properties of a chart", async () => {
    const { admin, database, notes, estimate } = await buildForm();

    const valid = await server.post("/api/databaseViews.create", admin, {
      body: {
        databaseId: database.id,
        name: "Chart",
        type: DatabaseViewType.Chart,
        config: {
          chart: {
            kind: "bar",
            groupPropertyId: notes.id,
            calculation: "sum",
            valuePropertyId: estimate.id,
          },
        },
      },
    });
    expect(valid.status).toEqual(200);
    const view = (await valid.json()).data;
    expect(view.config.chart.groupPropertyId).toEqual(notes.id);

    const byNumber = await server.post("/api/databaseViews.update", admin, {
      body: {
        id: view.id,
        config: { chart: { kind: "bar", groupPropertyId: estimate.id } },
      },
    });
    expect(byNumber.status).toEqual(400);

    const ofText = await server.post("/api/databaseViews.update", admin, {
      body: {
        id: view.id,
        config: {
          chart: {
            kind: "donut",
            calculation: "sum",
            valuePropertyId: notes.id,
          },
        },
      },
    });
    expect(ofText.status).toEqual(400);
  });
});

describe("writes of automations", () => {
  it("should record the automation on the events of the writes", async () => {
    const { admin, database } = await buildDatabase();
    const notes = await createProperty(admin, {
      databaseId: database.id,
      name: "Notes",
      type: DatabasePropertyType.Text,
    });
    const collection = await Collection.findByPk(database.collectionId ?? "", {
      rejectOnEmpty: true,
    });
    const automationId = randomUUID();

    const { document } = await withContext(admin, (ctx) =>
      rowCreator(ctx, {
        databaseId: database.id,
        collection,
        title: "Created",
        parentDocumentId: database.id,
        values: { [notes.id]: "first" },
        source: { automationId },
      })
    );
    const created = await Event.findOne({
      where: { name: "documents.create", documentId: document.id },
    });
    expect(created?.data).toMatchObject({ automationId });

    await withContext(admin, (ctx) =>
      propertyValuesWriter(ctx, {
        document,
        values: { [notes.id]: "second" },
        source: { automationId },
      })
    );
    const updates = await Event.findAll({
      where: { name: "documents.properties_update", documentId: document.id },
    });
    expect(updates).toHaveLength(2);
    for (const update of updates) {
      expect(update.data).toMatchObject({
        propertyIds: [notes.id],
        automationId,
      });
    }
  });

  it("should not record an automation on other writes", async () => {
    const { admin, database } = await buildDatabase();

    const res = await server.post("/api/databaseRows.create", admin, {
      body: { databaseId: database.id, title: "Row" },
    });
    const row = (await res.json()).data.document;
    const created = await Event.findOne({
      where: { name: "documents.create", documentId: row.id },
    });
    expect(created).toBeTruthy();
    expect(created?.data?.automationId).toBeUndefined();
  });
});
