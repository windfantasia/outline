import { DatabasePropertyType } from "@shared/types";
import { createContext } from "@server/context";
import {
  DatabaseProperty,
  type Document,
  DocumentPropertyValue,
  type User,
} from "@server/models";
import { sequelize } from "@server/storage/database";
import {
  buildAdmin,
  buildCollection,
  buildDatabaseDocument,
  buildDocument,
  buildUser,
} from "@server/test/factories";
import {
  applyFormulaValues,
  loadFormulaValues,
  planFormulas,
} from "./formulaValues";
import { loadRelatedDocuments } from "./relatedDocuments";

let index = 0;

async function createProperty(
  user: User,
  databaseId: string,
  type: DatabasePropertyType,
  options: DatabaseProperty["options"] = {}
) {
  index++;
  return DatabaseProperty.create({
    name: `Property ${index}`,
    type,
    options,
    index: `a${index}`,
    databaseId,
    teamId: user.teamId,
    createdById: user.id,
  });
}

async function setValue(
  document: Document,
  property: DatabaseProperty,
  value: DocumentPropertyValue["value"],
  valueIds?: string[]
) {
  await DocumentPropertyValue.create({
    documentId: document.id,
    propertyId: property.id,
    databaseId: property.databaseId,
    teamId: document.teamId,
    value,
    valueIds: valueIds ?? null,
  });
}

/**
 * Creates a database of tasks, a database of projects whose rows relate to
 * tasks, and a task in a collection that the member cannot read.
 */
async function buildProjects() {
  const admin = await buildAdmin();
  const member = await buildUser({ teamId: admin.teamId, name: "Mia" });
  const collection = await buildCollection({
    teamId: admin.teamId,
    userId: admin.id,
  });
  const hiddenCollection = await buildCollection({
    teamId: admin.teamId,
    userId: admin.id,
    permission: null,
  });
  const database = (collectionId: string) =>
    buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId,
    });
  const [projects, tasks, hidden] = [
    await database(collection.id),
    await database(collection.id),
    await database(hiddenCollection.id),
  ];
  const row = (parent: Document, title: string) =>
    buildDocument({
      title,
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: parent.collectionId,
      parentDocumentId: parent.id,
    });

  const [hours, owner, hiddenHours, relation] = await Promise.all([
    createProperty(admin, tasks.id, DatabasePropertyType.Number),
    createProperty(admin, tasks.id, DatabasePropertyType.Person),
    createProperty(admin, hidden.id, DatabasePropertyType.Number),
    createProperty(admin, projects.id, DatabasePropertyType.Relation, {
      relationDatabaseId: tasks.id,
    }),
  ]);
  const formula = (source: string) =>
    createProperty(admin, projects.id, DatabasePropertyType.Formula, {
      formula: source,
    });
  const [double, total, titles, owners, count] = await Promise.all([
    createProperty(admin, tasks.id, DatabasePropertyType.Formula, {
      formula: `prop("${hours.id}") * 2`,
    }),
    formula(`prop("${relation.id}").map(current.prop("${hours.id}")).sum()`),
    formula(`prop("${relation.id}").map(current.prop("title"))`),
    formula(`prop("${relation.id}").map(current.prop("${owner.id}"))`),
    formula(`prop("${relation.id}").length()`),
  ]);
  const doubles = await formula(
    `prop("${relation.id}").map(current.prop("${double.id}"))`
  );

  const [first, second, third] = [
    await row(tasks, "First"),
    await row(tasks, "Second"),
    await row(tasks, "Third"),
  ];
  const secret = await row(hidden, "Secret");
  await Promise.all([
    setValue(first, hours, 2),
    setValue(second, hours, 3),
    setValue(third, hours, 7),
    setValue(secret, hiddenHours, 100),
    setValue(first, owner, [member.id], [member.id]),
  ]);

  const projectRows = [
    await row(projects, "A"),
    await row(projects, "B"),
    await row(projects, "C"),
  ];
  const links = [[first, second, secret], [third], [first]];
  await Promise.all(
    projectRows.map((project, i) => {
      const ids = links[i].map((task) => task.id);
      return setValue(project, relation, ids, ids);
    })
  );

  const properties = await DatabaseProperty.findAll({
    where: { databaseId: projects.id },
  });
  return {
    admin,
    member,
    properties,
    projectRows,
    formulas: { total, titles, doubles, owners, count },
  };
}

/** Calculates the formulas of rows the way the rows query does. */
async function calculate(
  user: User,
  properties: DatabaseProperty[],
  rows: Document[]
) {
  const ctx = createContext({ user });
  const values = await DocumentPropertyValue.findAll({
    where: { documentId: rows.map((item) => item.id) },
  });
  const related = await loadRelatedDocuments(
    ctx,
    values.flatMap((item) => item.valueIds ?? [])
  );
  const results = await loadFormulaValues(
    ctx,
    properties,
    rows,
    values,
    related
  );
  return (rowId: string, propertyId: string) =>
    results.find(
      (item) => item.documentId === rowId && item.propertyId === propertyId
    )?.value;
}

// Each test creates three databases and their rows, which takes a while.
vi.setConfig({ testTimeout: 30_000 });

describe("loadFormulaValues", () => {
  it("should read the properties of related rows the user can read", async () => {
    const { member, properties, projectRows, formulas } = await buildProjects();
    const [a, b, c] = projectRows;
    const valueOf = await calculate(member, properties, projectRows);

    // The task in the hidden collection is left out.
    expect(valueOf(a.id, formulas.total.id)).toEqual({
      kind: "number",
      value: 5,
    });
    expect(valueOf(a.id, formulas.titles.id)).toEqual({
      kind: "text",
      value: "First, Second",
    });
    expect(valueOf(a.id, formulas.count.id)).toEqual({
      kind: "number",
      value: 2,
    });
    expect(valueOf(b.id, formulas.total.id)).toEqual({
      kind: "number",
      value: 7,
    });
    expect(valueOf(c.id, formulas.owners.id)).toEqual({
      kind: "text",
      value: "Mia",
    });
  });

  it("should include related rows the admin can read", async () => {
    const { admin, properties, projectRows, formulas } = await buildProjects();
    const valueOf = await calculate(admin, properties, projectRows);

    expect(valueOf(projectRows[0].id, formulas.titles.id)).toEqual({
      kind: "text",
      value: "First, Second, Secret",
    });
    // The hidden task belongs to another database, without the property.
    expect(valueOf(projectRows[0].id, formulas.total.id)).toEqual({
      kind: "number",
      value: 5,
    });
  });

  it("should not calculate the formulas of related rows", async () => {
    const { member, properties, projectRows, formulas } = await buildProjects();
    const valueOf = await calculate(member, properties, projectRows);

    expect(valueOf(projectRows[0].id, formulas.doubles.id)).toBeNull();
  });

  it("should read related rows with a fixed number of queries", async () => {
    const { member, properties, projectRows } = await buildProjects();
    const spy = vi.spyOn(sequelize, "query");
    const count = async (rows: Document[]) => {
      spy.mockClear();
      await calculate(member, properties, rows);
      return spy.mock.calls.length;
    };

    try {
      // The first call reads the collections of the user, which are cached.
      await count(projectRows);
      const one = await count(projectRows.slice(0, 1));
      const all = await count(projectRows);
      expect(all).toEqual(one);
    } finally {
      spy.mockRestore();
    }
  });

  it("should read related rows as empty without them", async () => {
    const { properties, projectRows, formulas } = await buildProjects();
    const values = await DocumentPropertyValue.findAll({
      where: { documentId: projectRows.map((item) => item.id) },
    });
    const results = applyFormulaValues(
      planFormulas(properties),
      projectRows,
      values,
      { documents: {} },
      { date: new Date() }
    );

    expect(
      results.find(
        (item) =>
          item.documentId === projectRows[0].id &&
          item.propertyId === formulas.total.id
      )?.value
    ).toBeNull();
  });
});
