import { randomUUID } from "node:crypto";
import { addDays } from "date-fns";
import {
  DatabaseFilterOperator as Operator,
  DatabasePropertyType as Type,
  DatabaseRowField,
  DatabaseViewType,
  type DatabaseFilter,
  type DatabaseFilterItem,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import {
  matchesDatabaseFilters,
  type DatabaseFilterProperty,
  type DatabaseFilterRow,
} from "@shared/utils/databaseFilterMatcher";
import {
  DatabaseView,
  Document,
  DocumentPropertyValue,
  type User,
} from "@server/models";
import {
  buildAdmin,
  buildAttachment,
  buildDatabaseDocument,
  buildDocument,
  buildUser,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";

const server = getTestServer();

type Presented = { id: string; type: Type };

async function createProperty(
  user: User,
  body: Record<string, unknown>
): Promise<Presented> {
  const res = await server.post("/api/databaseProperties.create", user, {
    body,
  });
  expect(res.status).toEqual(200);
  return (await res.json()).data;
}

async function updateValues(
  user: User,
  documentId: string,
  values: Record<string, unknown>
) {
  const res = await server.post("/api/documentProperties.update", user, {
    body: { documentId, values },
  });
  expect(res.status, await res.clone().text()).toEqual(200);
}

/**
 * Creates a database with a property of every type that can be filtered by
 * and rows that hold a spread of values, and the conditions to compare with.
 */
async function buildFixture() {
  const admin = await buildAdmin();
  const other = await buildUser({ teamId: admin.teamId });
  const database = await buildDatabaseDocument({
    teamId: admin.teamId,
    userId: admin.id,
  });
  const create = (name: string, type: Type, options?: object) =>
    createProperty(admin, { databaseId: database.id, name, type, options });

  const [todo, doing, done] = [randomUUID(), randomUUID(), randomUUID()];
  const [red, blue] = [randomUUID(), randomUUID()];

  const p = {
    text: await create("Text", Type.Text),
    url: await create("Url", Type.Url),
    email: await create("Email", Type.Email),
    number: await create("Number", Type.Number),
    checkbox: await create("Checkbox", Type.Checkbox),
    select: await create("Select", Type.Select, {
      choices: [
        { id: red, name: "Red" },
        { id: blue, name: "Blue" },
      ],
    }),
    status: await create("Status", Type.Status, {
      choices: [
        { id: todo, name: "Todo", group: "todo" },
        { id: doing, name: "Doing", group: "in_progress" },
        { id: done, name: "Done", group: "done" },
      ],
    }),
    multi: await create("Multi", Type.MultiSelect, {
      choices: [
        { id: red, name: "Red" },
        { id: blue, name: "Blue" },
      ],
    }),
    person: await create("Person", Type.Person),
    relation: await create("Relation", Type.Relation),
    date: await create("Date", Type.Date),
    moment: await create("Moment", Type.Date, { includeTime: true }),
    file: await create("File", Type.File),
    createdTime: await create("Created", Type.CreatedTime),
    updatedTime: await create("Updated", Type.UpdatedTime),
    createdBy: await create("Creator", Type.CreatedBy),
    updatedBy: await create("Editor", Type.UpdatedBy),
    uniqueId: await create("Key", Type.UniqueId),
    formula: await create("Formula", Type.Formula, {
      formula: "1 + 1",
    }),
  };

  const build = (title: string, user: User) =>
    buildDocument({
      title,
      teamId: admin.teamId,
      userId: user.id,
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });
  const rows = [
    await build("Alpha", admin),
    await build("beta 100%", other),
    await build("", admin),
    await build("Gamma", other),
    await build("delta", admin),
  ];
  const [a, b, c, d] = rows;
  const attachment = await buildAttachment(
    { teamId: admin.teamId, userId: admin.id, documentId: a.id },
    "cover.png"
  );

  await updateValues(admin, a.id, {
    [p.text.id]: "Alpha text",
    [p.url.id]: "https://example.com/a",
    [p.email.id]: "a@example.com",
    [p.number.id]: 3,
    [p.checkbox.id]: true,
    [p.select.id]: red,
    [p.status.id]: done,
    [p.multi.id]: [red, blue],
    [p.person.id]: [admin.id],
    [p.relation.id]: [b.id],
    [p.date.id]: { start: "2026-03-10", end: "2026-03-12" },
    [p.moment.id]: { start: "2026-03-10T15:00:00.000Z", time: true },
    [p.file.id]: [
      {
        id: attachment.id,
        name: "cover.png",
        contentType: "image/png",
        size: 1,
      },
    ],
  });
  await updateValues(admin, b.id, {
    [p.text.id]: "alpha TEXT",
    [p.number.id]: -1.5,
    [p.checkbox.id]: false,
    [p.select.id]: blue,
    [p.status.id]: todo,
    [p.multi.id]: [blue],
    [p.person.id]: [admin.id, other.id],
    [p.relation.id]: [c.id, d.id],
    [p.date.id]: { start: "2026-03-13" },
    [p.moment.id]: { start: "2026-03-10T09:00:00.000Z", time: true },
  });
  await updateValues(admin, c.id, {
    [p.text.id]: "100% done_",
    [p.number.id]: 0,
    [p.status.id]: doing,
    [p.person.id]: [other.id],
    [p.date.id]: { start: "2026-02-01", end: "2026-04-01" },
  });
  await updateValues(admin, d.id, {
    [p.number.id]: 2,
    [p.date.id]: { start: "2026-03-09" },
  });

  // Unique ids are given to rows when they are first queried.
  await query(admin, database.id, []);

  const today = DatabasePropertyHelper.formatDay(a.createdAt);
  const yesterday = DatabasePropertyHelper.formatDay(addDays(a.createdAt, -1));
  const tomorrow = DatabasePropertyHelper.formatDay(addDays(a.createdAt, 1));

  const filters: DatabaseFilter[] = [
    ...[p.text, p.url, p.email].flatMap((property) => [
      { propertyId: property.id, operator: Operator.Is, value: "Alpha text" },
      {
        propertyId: property.id,
        operator: Operator.IsNot,
        value: "Alpha text",
      },
      { propertyId: property.id, operator: Operator.Contains, value: "ALPHA" },
      {
        propertyId: property.id,
        operator: Operator.Contains,
        value: "example",
      },
      { propertyId: property.id, operator: Operator.Contains, value: "%" },
      { propertyId: property.id, operator: Operator.Contains, value: "_" },
      { propertyId: property.id, operator: Operator.IsEmpty },
      { propertyId: property.id, operator: Operator.IsNotEmpty },
      { propertyId: property.id, operator: Operator.Is, value: 3 },
      { propertyId: property.id, operator: Operator.GreaterThan, value: "a" },
    ]),
    ...[p.number, p.uniqueId].flatMap((property) => [
      { propertyId: property.id, operator: Operator.Is, value: 3 },
      { propertyId: property.id, operator: Operator.Is, value: 1 },
      { propertyId: property.id, operator: Operator.IsNot, value: 3 },
      { propertyId: property.id, operator: Operator.GreaterThan, value: 0 },
      { propertyId: property.id, operator: Operator.GreaterThan, value: 1 },
      { propertyId: property.id, operator: Operator.LessThan, value: 2 },
      { propertyId: property.id, operator: Operator.LessThan, value: -1 },
      { propertyId: property.id, operator: Operator.IsEmpty },
      { propertyId: property.id, operator: Operator.IsNotEmpty },
      { propertyId: property.id, operator: Operator.GreaterThan, value: "1" },
      { propertyId: property.id, operator: Operator.Contains, value: 1 },
    ]),
    ...[true, false].flatMap((value) => [
      { propertyId: p.checkbox.id, operator: Operator.Is, value },
      { propertyId: p.checkbox.id, operator: Operator.IsNot, value },
    ]),
    { propertyId: p.checkbox.id, operator: Operator.IsEmpty },
    { propertyId: p.checkbox.id, operator: Operator.IsNotEmpty },
    { propertyId: p.checkbox.id, operator: Operator.Is, value: "true" },
    ...[p.select, p.multi].flatMap((property) => [
      { propertyId: property.id, operator: Operator.Is, value: red },
      { propertyId: property.id, operator: Operator.IsNot, value: red },
      { propertyId: property.id, operator: Operator.Contains, value: blue },
      { propertyId: property.id, operator: Operator.IsEmpty },
      { propertyId: property.id, operator: Operator.IsNotEmpty },
      { propertyId: property.id, operator: Operator.Is, value: "Red" },
      { propertyId: property.id, operator: Operator.GreaterThan, value: red },
    ]),
    ...[todo, doing, done].flatMap((value) => [
      { propertyId: p.status.id, operator: Operator.Is, value },
      { propertyId: p.status.id, operator: Operator.IsNot, value },
    ]),
    { propertyId: p.status.id, operator: Operator.IsEmpty },
    ...[admin.id, other.id].flatMap((value) => [
      { propertyId: p.person.id, operator: Operator.Contains, value },
      { propertyId: p.person.id, operator: Operator.IsNot, value },
    ]),
    { propertyId: p.person.id, operator: Operator.IsEmpty },
    ...[a.id, b.id, c.id].flatMap((value) => [
      { propertyId: p.relation.id, operator: Operator.Contains, value },
      { propertyId: p.relation.id, operator: Operator.IsNot, value },
    ]),
    ...["2026-03-09", "2026-03-10", "2026-03-12", "2026-03-13"].flatMap(
      (value) => [
        { propertyId: p.date.id, operator: Operator.Is, value },
        { propertyId: p.date.id, operator: Operator.IsNot, value },
        { propertyId: p.date.id, operator: Operator.Before, value },
        { propertyId: p.date.id, operator: Operator.After, value },
      ]
    ),
    {
      propertyId: p.date.id,
      operator: Operator.Before,
      value: "2026-03-10T12:00:00.000Z",
    },
    {
      propertyId: p.date.id,
      operator: Operator.Within,
      value: { start: "2026-03-11", end: "2026-03-13" },
    },
    {
      propertyId: p.date.id,
      operator: Operator.Within,
      value: { start: "2026-05-01", end: "2026-06-01" },
    },
    { propertyId: p.date.id, operator: Operator.IsEmpty },
    { propertyId: p.date.id, operator: Operator.Is, value: "tomorrow" },
    {
      propertyId: p.date.id,
      operator: Operator.Within,
      value: { start: "2026-03-13", end: "2026-03-11" },
    },
    { propertyId: p.moment.id, operator: Operator.Is, value: "2026-03-10" },
    {
      propertyId: p.moment.id,
      operator: Operator.Is,
      value: "2026-03-10T15:00:00.000Z",
    },
    {
      propertyId: p.moment.id,
      operator: Operator.Before,
      value: "2026-03-10T12:00:00.000Z",
    },
    {
      propertyId: p.moment.id,
      operator: Operator.After,
      value: "2026-03-10T12:00:00.000Z",
    },
    { propertyId: p.file.id, operator: Operator.IsEmpty },
    { propertyId: p.file.id, operator: Operator.IsNotEmpty },
    { propertyId: p.file.id, operator: Operator.Contains, value: "cover" },
    { propertyId: p.formula.id, operator: Operator.IsEmpty },
    { propertyId: p.formula.id, operator: Operator.Is, value: 2 },
    ...[p.createdTime, p.updatedTime].flatMap((property) => [
      { propertyId: property.id, operator: Operator.Is, value: today },
      { propertyId: property.id, operator: Operator.Is, value: yesterday },
      { propertyId: property.id, operator: Operator.Before, value: tomorrow },
      { propertyId: property.id, operator: Operator.After, value: yesterday },
      { propertyId: property.id, operator: Operator.After, value: today },
      {
        propertyId: property.id,
        operator: Operator.Within,
        value: { start: yesterday, end: today },
      },
      { propertyId: property.id, operator: Operator.IsEmpty },
      { propertyId: property.id, operator: Operator.IsNot, value: today },
    ]),
    ...[p.createdBy, p.updatedBy].flatMap((property) => [
      { propertyId: property.id, operator: Operator.Is, value: admin.id },
      { propertyId: property.id, operator: Operator.IsNot, value: admin.id },
      { propertyId: property.id, operator: Operator.Contains, value: admin.id },
      { propertyId: property.id, operator: Operator.Is, value: "me" },
    ]),
    { field: DatabaseRowField.Title, operator: Operator.Is, value: "Alpha" },
    { field: DatabaseRowField.Title, operator: Operator.Is, value: "alpha" },
    { field: DatabaseRowField.Title, operator: Operator.IsNot, value: "Alpha" },
    { field: DatabaseRowField.Title, operator: Operator.Contains, value: "A" },
    { field: DatabaseRowField.Title, operator: Operator.Contains, value: "%" },
    { field: DatabaseRowField.Title, operator: Operator.IsEmpty },
    { field: DatabaseRowField.Title, operator: Operator.IsNotEmpty },
    { field: DatabaseRowField.Title, operator: Operator.GreaterThan, value: 1 },
    { field: DatabaseRowField.CreatedAt, operator: Operator.Is, value: today },
    {
      field: DatabaseRowField.UpdatedAt,
      operator: Operator.Before,
      value: today,
    },
    {
      field: DatabaseRowField.CreatedAt,
      operator: Operator.IsNotEmpty,
    },
    {
      field: DatabaseRowField.CreatedBy,
      operator: Operator.Is,
      value: other.id,
    },
    {
      field: DatabaseRowField.CreatedBy,
      operator: Operator.IsNot,
      value: other.id,
    },
  ];

  const groups: { filters: DatabaseFilterItem[]; operator: "and" | "or" }[] = [
    {
      operator: "or",
      filters: [
        { propertyId: p.number.id, operator: Operator.GreaterThan, value: 2 },
        { propertyId: p.select.id, operator: Operator.Is, value: blue },
      ],
    },
    {
      operator: "and",
      filters: [
        { propertyId: p.checkbox.id, operator: Operator.Is, value: false },
        {
          operator: "or",
          filters: [
            { field: DatabaseRowField.Title, operator: Operator.IsEmpty },
            {
              propertyId: p.date.id,
              operator: Operator.After,
              value: "2026-03-09",
            },
          ],
        },
      ],
    },
    {
      operator: "or",
      filters: [
        { propertyId: p.text.id, operator: Operator.IsEmpty },
        { operator: "and", filters: [] },
      ],
    },
    {
      operator: "or",
      filters: [
        { propertyId: p.text.id, operator: Operator.IsEmpty },
        { propertyId: p.formula.id, operator: Operator.IsEmpty },
      ],
    },
  ];

  const properties = new Map<string, DatabaseFilterProperty>(
    Object.values(p).map((property) => [
      property.id,
      { id: property.id, type: property.type },
    ])
  );

  return { admin, database, rows, properties, filters, groups };
}

async function query(
  user: User,
  databaseId: string,
  filters: DatabaseFilterItem[],
  filterOperator: "and" | "or" = "and"
): Promise<string[] | "rejected"> {
  const res = await server.post("/api/databaseRows.query", user, {
    body: { databaseId, filters, filterOperator, limit: 100 },
  });
  if (res.status === 400) {
    return "rejected";
  }
  expect(res.status).toEqual(200);
  const body = await res.json();
  return body.data.documents.map((document: { id: string }) => document.id);
}

/**
 * Reads the rows as the app holds them: the document attributes and the
 * values of each property.
 */
async function loadRows(
  rows: Document[]
): Promise<{ id: string; row: DatabaseFilterRow }[]> {
  const ids = rows.map((row) => row.id);
  const [documents, values] = await Promise.all([
    Document.findAll({ where: { id: ids } }),
    DocumentPropertyValue.findAll({ where: { documentId: ids } }),
  ]);
  return documents.map((document) => {
    const byProperty = new Map(
      values
        .filter((value) => value.documentId === document.id)
        .map((value) => [value.propertyId, value.value])
    );
    return {
      id: document.id,
      row: {
        title: document.title,
        createdAt: document.createdAt,
        updatedAt: document.updatedAt,
        createdById: document.createdById,
        updatedById: document.lastModifiedById,
        value: (propertyId: string) => byProperty.get(propertyId),
      },
    };
  });
}

describe("databaseFilterMatcher", () => {
  it("should match the rows the server returns for every condition", async () => {
    const { admin, database, rows, properties, filters, groups } =
      await buildFixture();
    const loaded = await loadRows(rows);

    type Case = { filters: DatabaseFilterItem[]; operator: "and" | "or" };
    const cases: Case[] = [
      ...filters.map((filter): Case => ({
        filters: [filter],
        operator: "and",
      })),
      ...groups.map((group): Case => ({ filters: [group], operator: "and" })),
      ...groups,
    ];

    let rejected = 0;
    for (const item of cases) {
      const returned = await query(
        admin,
        database.id,
        item.filters,
        item.operator
      );
      const expected = returned === "rejected" ? [] : [...returned].sort();
      if (returned === "rejected") {
        rejected++;
      }
      const matched = loaded
        .filter(({ row }) =>
          matchesDatabaseFilters(item.filters, row, properties, item.operator)
        )
        .map(({ id }) => id)
        .sort();

      expect(matched, JSON.stringify(item)).toEqual(expected);
    }

    // Both outcomes are covered, so the comparison is meaningful.
    expect(rejected).toBeGreaterThan(0);
    expect(rejected).toBeLessThan(cases.length);

    // A saved condition on a property that was deleted is skipped.
    const saved: DatabaseFilterItem[] = [
      { propertyId: randomUUID(), operator: Operator.IsEmpty },
      { field: DatabaseRowField.Title, operator: Operator.IsNotEmpty },
    ];
    const view = await DatabaseView.create({
      databaseId: database.id,
      teamId: database.teamId,
      name: "Saved",
      type: DatabaseViewType.Table,
      index: "z",
      config: { filters: saved },
    });
    const res = await server.post("/api/databaseRows.query", admin, {
      body: { databaseId: database.id, viewId: view.id, limit: 100 },
    });
    expect(res.status).toEqual(200);
    const body = await res.json();
    const returned = body.data.documents
      .map((document: { id: string }) => document.id)
      .sort();
    const matched = loaded
      .filter(({ row }) => matchesDatabaseFilters(saved, row, properties))
      .map(({ id }) => id)
      .sort();
    expect(matched).toEqual(returned);
    // Every condition is sent to the server, which takes a while.
  }, 120000);
});
