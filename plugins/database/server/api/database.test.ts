import { randomUUID } from "node:crypto";
import { DatabasePropertyType, DatabaseViewType } from "@shared/types";
import type { User } from "@server/models";
import { DocumentPropertyValue } from "@server/models";
import {
  buildAdmin,
  buildCollection,
  buildDocument,
  buildUser,
  buildViewer,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";

const server = getTestServer();

/**
 * Creates a collection in the team of a new admin, who may define properties.
 *
 * @returns the admin and the collection.
 */
async function buildDatabase() {
  const admin = await buildAdmin();
  const collection = await buildCollection({
    teamId: admin.teamId,
    userId: admin.id,
  });
  return { admin, collection };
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
    const { admin, collection } = await buildDatabase();

    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "Status",
      type: DatabasePropertyType.Select,
      options: { choices: [{ id: randomUUID(), name: "Todo" }] },
    });

    expect(property.name).toEqual("Status");
    expect(property.options.choices.length).toEqual(1);
    expect(property.index).toBeTruthy();

    const res = await server.post("/api/databaseViews.list", admin, {
      body: { collectionId: collection.id },
    });
    const body = await res.json();
    expect(body.data.length).toEqual(1);
    expect(body.data[0].type).toEqual(DatabaseViewType.Table);
  });

  it("should order properties by creation", async () => {
    const { admin, collection } = await buildDatabase();
    for (const name of ["First", "Second", "Third"]) {
      await createProperty(admin, {
        collectionId: collection.id,
        name,
        type: DatabasePropertyType.Text,
      });
    }

    const res = await server.post("/api/databaseProperties.list", admin, {
      body: { collectionId: collection.id },
    });
    const body = await res.json();

    expect(body.data.map((p: { name: string }) => p.name)).toEqual([
      "First",
      "Second",
      "Third",
    ]);
  });

  it("should reject a duplicate name regardless of case", async () => {
    const { admin, collection } = await buildDatabase();
    await createProperty(admin, {
      collectionId: collection.id,
      name: "Status",
      type: DatabasePropertyType.Text,
    });

    const res = await server.post("/api/databaseProperties.create", admin, {
      body: {
        collectionId: collection.id,
        name: "status",
        type: DatabasePropertyType.Number,
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should allow reusing the name of a deleted property", async () => {
    const { admin, collection } = await buildDatabase();
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "Status",
      type: DatabasePropertyType.Text,
    });
    const deleted = await server.post("/api/databaseProperties.delete", admin, {
      body: { id: property.id },
    });
    expect(deleted.status).toEqual(200);

    await createProperty(admin, {
      collectionId: collection.id,
      name: "Status",
      type: DatabasePropertyType.Text,
    });
  });

  it("should not allow a member without manage permission", async () => {
    const { admin, collection } = await buildDatabase();
    const member = await buildUser({ teamId: admin.teamId });

    const res = await server.post("/api/databaseProperties.create", member, {
      body: {
        collectionId: collection.id,
        name: "Status",
        type: DatabasePropertyType.Text,
      },
    });
    expect(res.status).toEqual(403);
  });

  it("should not allow a user of another team", async () => {
    const { collection } = await buildDatabase();
    const outsider = await buildAdmin();

    const res = await server.post("/api/databaseProperties.create", outsider, {
      body: {
        collectionId: collection.id,
        name: "Status",
        type: DatabasePropertyType.Text,
      },
    });
    expect(res.status).toEqual(403);
  });
});

describe("#databaseProperties.update", () => {
  it("should remove deleted choices from values", async () => {
    const { admin, collection } = await buildDatabase();
    const [todo, done] = [randomUUID(), randomUUID()];
    const property = await createProperty(admin, {
      collectionId: collection.id,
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
      collectionId: collection.id,
    });
    const onlyDone = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
    });

    const res = await updateValues(admin, document.id, {
      [property.id]: "three",
    });
    expect(res.status).toEqual(400);
  });

  it("should reject a property of another collection", async () => {
    const { admin, collection } = await buildDatabase();
    const other = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
    });
    const property = await createProperty(admin, {
      collectionId: other.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
    });

    const res = await updateValues(admin, document.id, { [property.id]: 3 });
    expect(res.status).toEqual(400);
  });

  it("should reject a person of another team", async () => {
    const { admin, collection } = await buildDatabase();
    const outsider = await buildUser();
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "Owner",
      type: DatabasePropertyType.Person,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
    });

    const res = await updateValues(admin, document.id, {
      [property.id]: [outsider.id],
    });
    expect(res.status).toEqual(400);
  });

  it("should not allow a viewer to write values", async () => {
    const { admin, collection } = await buildDatabase();
    const viewer = await buildViewer({ teamId: admin.teamId });
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();
    const [todo, done] = [randomUUID(), randomUUID()];
    const estimate = await createProperty(admin, {
      collectionId: collection.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });
    const status = await createProperty(admin, {
      collectionId: collection.id,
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
      collectionId: collection.id,
      name: "Due",
      type: DatabasePropertyType.Date,
    });

    const build = (title: string) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: collection.id,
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

    return { admin, collection, estimate, status, due, todo, done, a, b, c };
  }

  const titles = (body: { data: { documents: { title: string }[] } }) =>
    body.data.documents.map((document) => document.title);

  it("should return rows with their values", async () => {
    const { admin, collection } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: { collectionId: collection.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.documents.length).toEqual(3);
    expect(body.data.values.length).toEqual(6);
  });

  it("should filter by a number", async () => {
    const { admin, collection, estimate } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
        filters: [{ propertyId: estimate.id, operator: "gt", value: 5 }],
      },
    });
    expect(titles(await res.json())).toEqual(["B"]);
  });

  it("should filter by a choice and by empty values", async () => {
    const { admin, collection, status, done } = await buildRows();

    let res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
        filters: [{ propertyId: status.id, operator: "is", value: done }],
      },
    });
    expect(titles(await res.json())).toEqual(["A"]);

    res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
        filters: [{ propertyId: status.id, operator: "is_empty" }],
      },
    });
    expect(titles(await res.json())).toEqual(["C"]);
  });

  it("should sort by a number with empty values last", async () => {
    const { admin, collection, estimate } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
        sorts: [{ propertyId: estimate.id, direction: "desc" }],
      },
    });
    expect(titles(await res.json())).toEqual(["B", "A", "C"]);
  });

  it("should sort a select by the order of its choices", async () => {
    const { admin, collection, status } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
        sorts: [{ propertyId: status.id, direction: "asc" }],
      },
    });
    expect(titles(await res.json())).toEqual(["B", "A", "C"]);
  });

  it("should return rows whose date overlaps a range", async () => {
    const { admin, collection, due } = await buildRows();

    let res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
        datePropertyId: due.id,
        range: { start: "2026-12-10", end: "2026-12-15" },
        sorts: [{ field: "title", direction: "asc" }],
      },
    });
    expect(titles(await res.json())).toEqual(["A"]);

    res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
        datePropertyId: due.id,
        withoutDate: true,
      },
    });
    expect(titles(await res.json())).toEqual(["C"]);
  });

  it("should reject a filter that does not fit the property", async () => {
    const { admin, collection, estimate } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
        filters: [
          { propertyId: estimate.id, operator: "contains", value: "1" },
        ],
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should not return rows to a user of another team", async () => {
    const { collection } = await buildRows();
    const outsider = await buildUser();

    const res = await server.post("/api/databaseRows.query", outsider, {
      body: { collectionId: collection.id },
    });
    expect(res.status).toEqual(403);
  });
});

describe("#databaseRows.create", () => {
  it("should create a published document with values", async () => {
    const { admin, collection } = await buildDatabase();
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });

    const res = await server.post("/api/databaseRows.create", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "Estimate",
      type: DatabasePropertyType.Number,
    });

    const res = await server.post("/api/databaseRows.create", admin, {
      body: {
        collectionId: collection.id,
        title: "New row",
        values: { [property.id]: "two" },
      },
    });
    expect(res.status).toEqual(400);

    const rows = await server.post("/api/databaseRows.query", admin, {
      body: { collectionId: collection.id },
    });
    expect((await rows.json()).data.documents.length).toEqual(0);
  });
});

describe("relation properties", () => {
  /**
   * Creates a database with a relation property and three documents.
   */
  async function buildRelations() {
    const { admin, collection } = await buildDatabase();
    const relation = await createProperty(admin, {
      collectionId: collection.id,
      name: "Depends on",
      type: DatabasePropertyType.Relation,
    });
    const build = (title: string, collectionId = collection.id) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId,
      });
    const [a, b, c] = [await build("A"), await build("B"), await build("C")];
    return { admin, collection, relation, a, b, c, build };
  }

  it("should store and return the documents a row depends on", async () => {
    const { admin, collection, relation, a, b } = await buildRelations();

    const res = await updateValues(admin, b.id, { [relation.id]: [a.id] });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.values[0].value).toEqual([a.id]);

    const query = await server.post("/api/databaseRows.query", admin, {
      body: { collectionId: collection.id },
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

  it("should reject a document of another collection", async () => {
    const { admin, relation, a, build } = await buildRelations();
    const other = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
    });
    const outside = await build("Outside", other.id);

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
    const { admin, collection, relation, a, b } = await buildRelations();
    await updateValues(admin, b.id, { [relation.id]: [a.id] });

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
        filters: [{ propertyId: relation.id, operator: "is", value: a.id }],
      },
    });
    const body = await res.json();
    expect(body.data.documents.map((d: { title: string }) => d.title)).toEqual([
      "B",
    ]);
  });

  it("should store the dependency settings of a timeline view", async () => {
    const { admin, collection, relation } = await buildRelations();

    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        collectionId: collection.id,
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
});
