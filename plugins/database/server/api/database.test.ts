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

  it("should match rows that satisfy any condition of an or group", async () => {
    const { admin, collection, estimate, status, done } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection, estimate, status, done } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection, estimate, status } = await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection, estimate, status, todo, done } =
      await buildRows();

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection, estimate } = await buildRows();

    let res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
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
        collectionId: collection.id,
        filters: [{ operator: "and", filters: [] }],
      },
    });
    expect(res.status).toEqual(200);
    expect((await res.json()).data.documents.length).toEqual(3);
  });

  it("should reject more conditions than allowed counting those in groups", async () => {
    const { admin, collection, estimate } = await buildRows();
    const condition = { propertyId: estimate.id, operator: "gt", value: 5 };

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
        filters: [
          { operator: "or", filters: Array(15).fill(condition) },
          { operator: "or", filters: Array(15).fill(condition) },
        ],
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should store and apply the groups of a saved view", async () => {
    const { admin, collection, estimate, status, done } = await buildRows();

    const created = await server.post("/api/databaseViews.create", admin, {
      body: {
        collectionId: collection.id,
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
        collectionId: collection.id,
        viewId: view.id,
        sorts: [{ field: "title", direction: "asc" }],
      },
    });
    expect(titles(await res.json())).toEqual(["A", "B"]);
  });

  it("should skip conditions in a saved group that refer to a deleted property", async () => {
    const { admin, collection, estimate, status, done } = await buildRows();
    const other = await createProperty(admin, {
      collectionId: collection.id,
      name: "Other",
      type: DatabasePropertyType.Number,
    });

    const created = await server.post("/api/databaseViews.create", admin, {
      body: {
        collectionId: collection.id,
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
      body: { collectionId: collection.id, viewId: view.id },
    });
    expect(res.status).toEqual(200);
    expect(titles(await res.json())).toEqual(["A"]);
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

describe("#databaseRows.calculate", () => {
  /**
   * Creates a database with a number, a checkbox, a date and a text property,
   * and three rows. The first holds 2, true and 1-10 December, the second 8,
   * false and 20 December, and the third holds nothing.
   */
  async function buildCalculations() {
    const { admin, collection } = await buildDatabase();
    const create = (name: string, type: DatabasePropertyType) =>
      createProperty(admin, { collectionId: collection.id, name, type });
    const estimate = await create("Estimate", DatabasePropertyType.Number);
    const approved = await create("Approved", DatabasePropertyType.Checkbox);
    const due = await create("Due", DatabasePropertyType.Date);
    const notes = await create("Notes", DatabasePropertyType.Text);

    const build = (title: string) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: collection.id,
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

    return { admin, collection, estimate, approved, due, notes };
  }

  const calculate = (
    user: User,
    collectionId: string,
    calculations: Record<string, string>,
    extra: Record<string, unknown> = {}
  ) =>
    server.post("/api/databaseRows.calculate", user, {
      body: { collectionId, calculations, ...extra },
    });

  it("should require authentication", async () => {
    const res = await server.post("/api/databaseRows.calculate", { body: {} });
    expect(res.status).toEqual(401);
  });

  it("should count rows and values", async () => {
    const { admin, collection, estimate, notes } = await buildCalculations();

    const res = await calculate(admin, collection.id, {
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
    const { admin, collection, estimate } = await buildCalculations();
    const run = async (calculation: string) =>
      (
        await (
          await calculate(admin, collection.id, {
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
    const { admin, collection, estimate } = await buildCalculations();

    const res = await calculate(
      admin,
      collection.id,
      { [estimate.id]: "sum" },
      {
        filters: [{ field: "title", operator: "is", value: "C" }],
      }
    );
    expect((await res.json()).data[estimate.id]).toBeNull();
  });

  it("should find the earliest start and latest end of a date", async () => {
    const { admin, collection, due } = await buildCalculations();

    const [min, max] = await Promise.all([
      calculate(admin, collection.id, { [due.id]: "min" }),
      calculate(admin, collection.id, { [due.id]: "max" }),
    ]);
    expect((await min.json()).data[due.id]).toEqual("2026-12-01T00:00:00.000Z");
    expect((await max.json()).data[due.id]).toEqual("2026-12-20T00:00:00.000Z");
  });

  it("should calculate the percentage of checked rows", async () => {
    const { admin, collection, approved } = await buildCalculations();

    const res = await calculate(admin, collection.id, {
      [approved.id]: "percent_checked",
    });
    expect((await res.json()).data[approved.id]).toEqual(33.3);
  });

  it("should only calculate over rows that match the filters", async () => {
    const { admin, collection, estimate, approved } = await buildCalculations();

    const res = await calculate(
      admin,
      collection.id,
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
    const { admin, collection, estimate } = await buildCalculations();

    const created = await server.post("/api/databaseViews.create", admin, {
      body: {
        collectionId: collection.id,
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
      collection.id,
      { title: "count_all" },
      { viewId: view.id }
    );
    expect((await res.json()).data.title).toEqual(2);
  });

  it("should reject a calculation that does not fit the property", async () => {
    const { admin, collection, approved, notes } = await buildCalculations();

    for (const [key, calculation] of [
      [approved.id, "sum"],
      [notes.id, "average"],
      ["title", "count_values"],
    ]) {
      const res = await calculate(admin, collection.id, {
        [key]: calculation,
      });
      expect(res.status).toEqual(400);
    }

    const unknown = await calculate(admin, collection.id, {
      [randomUUID()]: "count_all",
    });
    expect(unknown.status).toEqual(400);

    const invalid = await calculate(admin, collection.id, {
      title: "median",
    });
    expect(invalid.status).toEqual(400);
  });

  it("should not calculate for a user without read access", async () => {
    const { collection } = await buildCalculations();
    const outsider = await buildUser();

    const res = await calculate(outsider, collection.id, {
      title: "count_all",
    });
    expect(res.status).toEqual(403);
  });
});

describe("#databaseRows.query with nested groups", () => {
  async function buildNested() {
    const { admin, collection } = await buildDatabase();
    const estimate = await createProperty(admin, {
      collectionId: collection.id,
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
        collectionId: collection.id,
      });
      await updateValues(admin, doc.id, { [estimate.id]: value });
    }
    return { admin, collection, estimate };
  }

  it("should match filters of groups nested three levels deep", async () => {
    const { admin, collection, estimate } = await buildNested();
    const condition = (operator: string, value: number) => ({
      propertyId: estimate.id,
      operator,
      value,
    });

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection, estimate } = await buildNested();
    const condition = { propertyId: estimate.id, operator: "gt", value: 0 };

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();
    const create = (
      name: string,
      type: DatabasePropertyType,
      options?: object
    ) =>
      createProperty(admin, {
        collectionId: collection.id,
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
        collectionId: collection.id,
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

    return { admin, collection, estimate, approved, due, notes, created, tags };
  }

  const run = async (
    admin: User,
    collectionId: string,
    id: string,
    calculation: string
  ) => {
    const res = await server.post("/api/databaseRows.calculate", admin, {
      body: { collectionId, calculations: { [id]: calculation } },
    });
    expect(res.status).toEqual(200);
    return (await res.json()).data[id];
  };

  it("should count unique and non empty values", async () => {
    const { admin, collection, estimate, notes, tags } = await buildMore();
    const go = (id: string, calculation: string) =>
      run(admin, collection.id, id, calculation);

    expect(await go(estimate.id, "count_unique")).toEqual(2);
    expect(await go(notes.id, "count_unique")).toEqual(1);
    expect(await go(tags.id, "count_unique")).toEqual(2);
    expect(await go(tags.id, "count_values")).toEqual(3);
    expect(await go(estimate.id, "count_not_empty")).toEqual(3);
    expect(await go(notes.id, "count_not_empty")).toEqual(2);
  });

  it("should compute the percentage of empty and not empty rows", async () => {
    const { admin, collection, notes } = await buildMore();

    expect(await run(admin, collection.id, notes.id, "percent_empty")).toEqual(
      50
    );
    expect(
      await run(admin, collection.id, notes.id, "percent_not_empty")
    ).toEqual(50);
  });

  it("should compute the median and range of numbers", async () => {
    const { admin, collection, estimate } = await buildMore();

    expect(await run(admin, collection.id, estimate.id, "median")).toEqual(2);
    expect(await run(admin, collection.id, estimate.id, "range")).toEqual(6);
  });

  it("should compute the range of dates in days", async () => {
    const { admin, collection, due } = await buildMore();

    expect(await run(admin, collection.id, due.id, "range")).toEqual(19);
  });

  it("should compute the period of created time", async () => {
    const { admin, collection, created } = await buildMore();

    expect(await run(admin, collection.id, created.id, "range")).toEqual(0);
    expect(typeof (await run(admin, collection.id, created.id, "min"))).toEqual(
      "string"
    );
  });

  it("should count checked and unchecked rows", async () => {
    const { admin, collection, approved } = await buildMore();
    const go = (calculation: string) =>
      run(admin, collection.id, approved.id, calculation);

    expect(await go("checked")).toEqual(1);
    expect(await go("unchecked")).toEqual(3);
    expect(await go("percent_unchecked")).toEqual(75);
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

  it("should store the section property of a timeline view", async () => {
    const { admin, collection, relation } = await buildRelations();

    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();

    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();

    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();

    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();

    const res = await server.post("/api/databaseViews.create", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();

    const res = await server.post("/api/databaseProperties.create", admin, {
      body: {
        collectionId: collection.id,
        name: "Status",
        type: DatabasePropertyType.Status,
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should store the group of each choice", async () => {
    const { admin, collection } = await buildDatabase();

    const property = await createProperty(admin, {
      collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "Status",
      type: DatabasePropertyType.Status,
      options: { choices },
    });
    const build = (title: string) =>
      buildDocument({
        title,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: collection.id,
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
        collectionId: collection.id,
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
        collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();
    const email = await createProperty(admin, {
      collectionId: collection.id,
      name: "Email",
      type: DatabasePropertyType.Email,
    });
    const phone = await createProperty(admin, {
      collectionId: collection.id,
      name: "Phone",
      type: DatabasePropertyType.Phone,
    });
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();
    const document = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
    });

    for (const type of types) {
      const property = await createProperty(admin, {
        collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();
    const other = await buildUser({ teamId: admin.teamId });
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "Created by",
      type: DatabasePropertyType.CreatedBy,
    });
    await buildDocument({
      title: "Mine",
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
    });
    await buildDocument({
      title: "Theirs",
      teamId: admin.teamId,
      userId: other.id,
      collectionId: collection.id,
    });

    const query = async (operator: string) => {
      const res = await server.post("/api/databaseRows.query", admin, {
        body: {
          collectionId: collection.id,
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
        collectionId: collection.id,
        filters: [{ propertyId: property.id, operator: "is_empty" }],
      },
    });
    expect(empty.status).toEqual(400);
  });

  it("should sort by the time a row was created", async () => {
    const { admin, collection } = await buildDatabase();
    const property = await createProperty(admin, {
      collectionId: collection.id,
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
        collectionId: collection.id,
      });
    await build("Middle", new Date("2026-02-01T00:00:00Z"));
    await build("Newest", new Date("2026-03-01T00:00:00Z"));
    await build("Oldest", new Date("2026-01-01T00:00:00Z"));

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "Created by",
      type: DatabasePropertyType.CreatedBy,
    });

    const res = await server.post("/api/databaseRows.query", admin, {
      body: {
        collectionId: collection.id,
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
    const { admin, collection } = await buildDatabase();
    const build = (title: string, createdAt: Date) =>
      buildDocument({
        title,
        createdAt,
        updatedAt: createdAt,
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: collection.id,
      });
    const a = await build("A", new Date("2026-01-01T00:00:00Z"));
    const b = await build("B", new Date("2026-01-02T00:00:00Z"));
    const c = await build("C", new Date("2026-01-03T00:00:00Z"));
    return { admin, collection, a, b, c };
  }

  const numbers = async (
    admin: User,
    collectionId: string,
    propertyId: string
  ) => {
    const res = await server.post("/api/databaseRows.query", admin, {
      body: { collectionId },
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
    const { admin, collection } = await buildNumberedRows();
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "ID",
      type: DatabasePropertyType.UniqueId,
      options: { prefix: "TASK" },
    });
    expect(property.options.prefix).toEqual("TASK");

    const rows = await numbers(admin, collection.id, property.id);
    expect(Object.fromEntries(rows)).toEqual({ A: 1, B: 2, C: 3 });
  });

  it("should give a new row the next number", async () => {
    const { admin, collection } = await buildNumberedRows();
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "ID",
      type: DatabasePropertyType.UniqueId,
    });

    const res = await server.post("/api/databaseRows.create", admin, {
      body: { collectionId: collection.id, title: "D" },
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
    const { admin, collection } = await buildNumberedRows();
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "ID",
      type: DatabasePropertyType.UniqueId,
    });

    const first = await numbers(admin, collection.id, property.id);
    const second = await numbers(admin, collection.id, property.id);
    expect(second).toEqual(first);
    expect(
      await DocumentPropertyValue.count({ where: { propertyId: property.id } })
    ).toEqual(3);
  });

  it("should reject writing a value and a second unique id property", async () => {
    const { admin, collection, a } = await buildNumberedRows();
    const property = await createProperty(admin, {
      collectionId: collection.id,
      name: "ID",
      type: DatabasePropertyType.UniqueId,
    });

    const write = await updateValues(admin, a.id, { [property.id]: 10 });
    expect(write.status).toEqual(400);

    const second = await server.post("/api/databaseProperties.create", admin, {
      body: {
        collectionId: collection.id,
        name: "Other ID",
        type: DatabasePropertyType.UniqueId,
      },
    });
    expect(second.status).toEqual(400);
  });
});
