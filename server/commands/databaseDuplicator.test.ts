import {
  DatabaseCalculation,
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseViewType,
  type DatabasePropertyOptions,
} from "@shared/types";
import { randomUUID } from "node:crypto";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import {
  Collection,
  Database,
  DatabaseAutomation,
  DatabaseCalendarFeed,
  DatabaseProperty,
  DatabaseRowTemplate,
  DatabaseView,
  Document,
  DocumentPropertyValue,
  Event,
  type User,
} from "@server/models";
import DuplicateCollectionDocumentsTask from "@server/queues/tasks/DuplicateCollectionDocumentsTask";
import {
  buildAttachment,
  buildCollection,
  buildDatabaseDocument,
  buildDocument,
  buildUser,
} from "@server/test/factories";
import { withContext } from "@server/test/support";
import propertyValuesWriter from "plugins/database/server/commands/propertyValuesWriter";
import { assignUniqueIds } from "plugins/database/server/commands/uniqueIdAssigner";
import documentDuplicator from "./documentDuplicator";

async function buildProperty(
  database: Document,
  type: DatabasePropertyType,
  index: string,
  options: DatabasePropertyOptions = {}
) {
  return DatabaseProperty.create({
    databaseId: database.id,
    teamId: database.teamId,
    name: `${type} ${index}`,
    type,
    index,
    options,
  });
}

async function buildRow(database: Document, user: User, parent?: Document) {
  return buildDocument({
    userId: user.id,
    teamId: user.teamId,
    collectionId: database.collectionId,
    parentDocumentId: (parent ?? database).id,
  });
}

async function setValue(
  row: Document,
  property: DatabaseProperty,
  value: string | number | string[]
) {
  return DocumentPropertyValue.create({
    documentId: row.id,
    propertyId: property.id,
    databaseId: property.databaseId,
    teamId: row.teamId,
    value,
    valueText: typeof value === "string" ? value : null,
    valueNumber: typeof value === "number" ? value : null,
    valueIds: Array.isArray(value) ? value : null,
  });
}

async function duplicate(
  user: User,
  document: Document,
  options: { recursive?: boolean; parentDocumentId?: string } = {}
) {
  const collection = await Collection.findByPk(document.collectionId ?? "");
  return withContext(user, (ctx) =>
    documentDuplicator(ctx, { document, collection, ...options })
  );
}

/** Everything stored for the given databases and documents, as JSON. */
async function snapshot(databaseIds: string[], documentIds: string[]) {
  const order: [string, string][] = [["id", "ASC"]];
  const [properties, views, templates, automations, values] = await Promise.all(
    [
      DatabaseProperty.findAll({ where: { databaseId: databaseIds }, order }),
      DatabaseView.findAll({ where: { databaseId: databaseIds }, order }),
      DatabaseRowTemplate.findAll({
        where: { databaseId: databaseIds },
        order,
      }),
      DatabaseAutomation.findAll({ where: { databaseId: databaseIds }, order }),
      DocumentPropertyValue.findAll({
        where: { documentId: documentIds },
        order,
      }),
    ]
  );
  return JSON.stringify(
    [properties, views, templates, automations, values].map((list) =>
      list.map((item) => item.toJSON())
    )
  );
}

function byNumber(a: number | null | undefined, b: number | null | undefined) {
  return (a ?? 0) - (b ?? 0);
}

async function valuesOf(documentId: string) {
  const values = await DocumentPropertyValue.findAll({ where: { documentId } });
  return new Map(values.map((value) => [value.propertyId, value]));
}

describe("databaseDuplicator", () => {
  it("should copy a database with its rows and remap every id", async () => {
    const user = await buildUser();
    const database = await buildDatabaseDocument({
      userId: user.id,
      teamId: user.teamId,
    });
    await Database.update(
      { description: "Tasks of the team" },
      { where: { documentId: database.id } }
    );
    const text = await buildProperty(database, DatabasePropertyType.Text, "a");
    const number = await buildProperty(
      database,
      DatabasePropertyType.Number,
      "b"
    );
    const select = await buildProperty(
      database,
      DatabasePropertyType.Select,
      "c",
      { choices: [{ id: "4a3e0b8e-2f43-4d3c-9b1e-0d5b0a1c2e3f", name: "One" }] }
    );
    const relation = await buildProperty(
      database,
      DatabasePropertyType.Relation,
      "d",
      { relationDatabaseId: database.id }
    );
    const rollup = await buildProperty(
      database,
      DatabasePropertyType.Rollup,
      "e",
      {
        rollupRelationPropertyId: relation.id,
        rollupTargetPropertyId: text.id,
        rollupCalculation: DatabaseCalculation.CountAll,
      }
    );
    const formula = await buildProperty(
      database,
      DatabasePropertyType.Formula,
      "f",
      { formula: `prop("${number.id}") * 2 + length(prop("${text.id}"))` }
    );
    const uniqueId = await buildProperty(
      database,
      DatabasePropertyType.UniqueId,
      "g",
      { prefix: "T" }
    );
    const date = await buildProperty(database, DatabasePropertyType.Date, "h");
    const person = await buildProperty(
      database,
      DatabasePropertyType.Person,
      "i"
    );
    const button = await buildProperty(
      database,
      DatabasePropertyType.Button,
      "j",
      {
        label: "Done",
        actions: [
          {
            type: "set_values",
            values: {
              [date.id]: { $now: true },
              [person.id]: { $actor: true },
            },
          },
          {
            type: "create_row",
            databaseId: database.id,
            values: { [text.id]: "follow up" },
          },
          { type: "notify", personPropertyId: person.id, message: "Done" },
        ],
      }
    );

    const row1 = await buildRow(database, user);
    const row2 = await buildRow(database, user);
    await setValue(row1, text, "first");
    await setValue(row1, number, 1);
    await setValue(row1, select, [select.options.choices?.[0].id ?? ""]);
    await setValue(row1, relation, [row2.id]);
    await setValue(row2, text, "second");
    await assignUniqueIds(database.id, [uniqueId]);

    await DatabaseView.create({
      databaseId: database.id,
      teamId: database.teamId,
      name: "Board",
      type: DatabaseViewType.Board,
      index: "a",
      config: {
        filters: [
          {
            operator: "or",
            filters: [
              {
                propertyId: text.id,
                operator: DatabaseFilterOperator.Contains,
                value: "f",
              },
              {
                operator: "and",
                filters: [
                  {
                    propertyId: relation.id,
                    operator: DatabaseFilterOperator.Contains,
                    value: row2.id,
                  },
                ],
              },
            ],
          },
        ],
        sorts: [{ propertyId: number.id, direction: "desc" }],
        groupByPropertyId: select.id,
        visiblePropertyIds: [text.id, number.id, formula.id],
        columnWidths: { [text.id]: 120, title: 300 },
        calculations: { [number.id]: DatabaseCalculation.Sum },
        datePropertyId: date.id,
        timeline: {
          dependencyPropertyId: relation.id,
          sectionPropertyId: select.id,
        },
      },
    });
    await DatabaseRowTemplate.create({
      databaseId: database.id,
      teamId: database.teamId,
      name: "Template",
      values: { [text.id]: "from template", [relation.id]: [row1.id] },
      index: "a",
    });
    const chart = await DatabaseView.create({
      databaseId: database.id,
      teamId: database.teamId,
      name: "Chart",
      type: DatabaseViewType.Chart,
      index: "b",
      config: {
        chart: {
          kind: "bar",
          groupPropertyId: select.id,
          calculation: "sum",
          valuePropertyId: number.id,
        },
      },
    });
    await DatabaseView.create({
      databaseId: database.id,
      teamId: database.teamId,
      name: "Form",
      type: DatabaseViewType.Form,
      index: "c",
      config: {
        form: {
          questions: [
            { propertyId: "title", required: true },
            { propertyId: text.id, label: "Text" },
          ],
        },
      },
    });
    const author = await buildUser({ teamId: user.teamId });
    await DatabaseAutomation.create({
      databaseId: database.id,
      teamId: database.teamId,
      createdById: author.id,
      name: "When selected",
      enabled: true,
      trigger: {
        type: "values_changed",
        propertyId: select.id,
        filter: {
          propertyId: number.id,
          operator: DatabaseFilterOperator.GreaterThan,
          value: 1,
        },
      },
      actions: [
        { type: "set_values", values: { [text.id]: "changed" } },
        {
          type: "notify",
          userIds: [author.id],
          personPropertyId: person.id,
          message: "Selected",
        },
      ],
      index: "a",
    });
    await DatabaseCalendarFeed.create({
      databaseId: database.id,
      viewId: chart.id,
      userId: user.id,
      teamId: user.teamId,
      tokenHash: DatabaseCalendarFeed.hashToken(
        DatabaseCalendarFeed.generateToken()
      ),
    });

    const originalProperties = [
      text,
      number,
      select,
      relation,
      rollup,
      formula,
      uniqueId,
      date,
      person,
      button,
    ];
    const originalIds = [
      database.id,
      row1.id,
      row2.id,
      ...originalProperties.map((property) => property.id),
    ];
    const before = await snapshot([database.id], [row1.id, row2.id]);

    const response = await duplicate(user, database, { recursive: true });

    expect(response).toHaveLength(3);
    const copy = response[0];
    expect((await Database.findByPk(copy.id))?.description).toEqual(
      "Tasks of the team"
    );

    const properties = await DatabaseProperty.findAll({
      where: { databaseId: copy.id },
      order: [["index", "ASC"]],
    });
    expect(properties.map((property) => property.name)).toEqual(
      originalProperties.map((property) => property.name)
    );
    const [
      copyText,
      copyNumber,
      copySelect,
      copyRelation,
      copyRollup,
      copyFormula,
      copyUniqueId,
      copyDate,
      copyPerson,
      copyButton,
    ] = properties;
    expect(copySelect.options.choices).toEqual(select.options.choices);
    expect(copyRelation.options.relationDatabaseId).toEqual(copy.id);
    expect(copyRollup.options.rollupRelationPropertyId).toEqual(
      copyRelation.id
    );
    expect(copyRollup.options.rollupTargetPropertyId).toEqual(copyText.id);
    expect(copyFormula.options.formula).toEqual(
      `prop("${copyNumber.id}") * 2 + length(prop("${copyText.id}"))`
    );
    expect(copyUniqueId.options.prefix).toEqual("T");
    expect(copyButton.options.label).toEqual("Done");
    expect(copyButton.options.actions).toEqual([
      {
        type: "set_values",
        values: {
          [copyDate.id]: { $now: true },
          [copyPerson.id]: { $actor: true },
        },
      },
      {
        type: "create_row",
        databaseId: copy.id,
        values: { [copyText.id]: "follow up" },
      },
      { type: "notify", personPropertyId: copyPerson.id, message: "Done" },
    ]);

    const views = await DatabaseView.findAll({
      where: { databaseId: copy.id },
      order: [["index", "ASC"]],
    });
    const templates = await DatabaseRowTemplate.findAll({
      where: { databaseId: copy.id },
    });
    expect(views).toHaveLength(3);
    expect(templates).toHaveLength(1);
    const [copyBoard, copyChart, copyForm] = views;
    expect(copyBoard.config.groupByPropertyId).toEqual(copySelect.id);
    expect(copyBoard.config.columnWidths).toEqual({
      [copyText.id]: 120,
      title: 300,
    });
    expect(copyChart.config.chart).toEqual({
      kind: "bar",
      groupPropertyId: copySelect.id,
      calculation: "sum",
      valuePropertyId: copyNumber.id,
    });
    expect(copyForm.config.form?.questions).toEqual([
      { propertyId: "title", required: true },
      { propertyId: copyText.id, label: "Text" },
    ]);
    expect(templates[0].values[copyText.id]).toEqual("from template");

    // Automations are copied turned off, by the user who duplicated them.
    const automations = await DatabaseAutomation.findAll({
      where: { databaseId: copy.id },
    });
    expect(automations).toHaveLength(1);
    expect(automations[0].enabled).toBe(false);
    expect(automations[0].createdById).toEqual(user.id);
    expect(automations[0].trigger).toEqual({
      type: "values_changed",
      propertyId: copySelect.id,
      filter: {
        propertyId: copyNumber.id,
        operator: DatabaseFilterOperator.GreaterThan,
        value: 1,
      },
    });
    expect(automations[0].actions).toEqual([
      { type: "set_values", values: { [copyText.id]: "changed" } },
      {
        type: "notify",
        userIds: [author.id],
        personPropertyId: copyPerson.id,
        message: "Selected",
      },
    ]);

    // Calendar feeds belong to a user and are not copied.
    expect(
      await DatabaseCalendarFeed.count({ where: { databaseId: copy.id } })
    ).toEqual(0);

    // No id of the original is left in the settings of the copy.
    const settings = JSON.stringify([
      properties.map((property) => property.options),
      views.map((view) => view.config),
      templates.map((template) => template.values),
      automations.map((automation) => [automation.trigger, automation.actions]),
    ]);
    for (const id of originalIds) {
      expect(settings).not.toContain(id);
    }

    const copyRow1 = response.find((document) => document.title === row1.title);
    const copyRow2 = response.find((document) => document.title === row2.title);
    expect(copyRow1?.parentDocumentId).toEqual(copy.id);
    const row1Values = await valuesOf(copyRow1?.id ?? "");
    const row2Values = await valuesOf(copyRow2?.id ?? "");
    expect(row1Values.get(copyText.id)?.value).toEqual("first");
    expect(row1Values.get(copyNumber.id)?.valueNumber).toEqual(1);
    expect(row1Values.get(copySelect.id)?.valueIds).toEqual(
      select.options.choices?.map((choice) => choice.id)
    );
    expect(row1Values.get(copyRelation.id)?.valueIds).toEqual([copyRow2?.id]);
    expect(row1Values.get(copyRelation.id)?.databaseId).toEqual(copy.id);
    expect(row2Values.get(copyText.id)?.value).toEqual("second");

    // Unique ids of the copy are numbered from one.
    const numbers = [
      row1Values.get(copyUniqueId.id)?.valueNumber,
      row2Values.get(copyUniqueId.id)?.valueNumber,
    ].sort(byNumber);
    expect(numbers).toEqual([1, 2]);

    expect(await snapshot([database.id], [row1.id, row2.id])).toEqual(before);
  });

  it("should copy only the structure without recursive", async () => {
    const user = await buildUser();
    const database = await buildDatabaseDocument({
      userId: user.id,
      teamId: user.teamId,
    });
    const text = await buildProperty(database, DatabasePropertyType.Text, "a");
    await DatabaseView.create({
      databaseId: database.id,
      teamId: database.teamId,
      name: "Table",
      type: DatabaseViewType.Table,
      index: "a",
      config: { visiblePropertyIds: [text.id] },
    });
    const row = await buildRow(database, user);
    await setValue(row, text, "value");

    const response = await duplicate(user, database);

    expect(response).toHaveLength(1);
    const copy = response[0];
    expect(await Database.count({ where: { documentId: copy.id } })).toEqual(1);
    const properties = await DatabaseProperty.findAll({
      where: { databaseId: copy.id },
    });
    expect(properties).toHaveLength(1);
    const views = await DatabaseView.findAll({
      where: { databaseId: copy.id },
    });
    expect(views[0].config.visiblePropertyIds).toEqual([properties[0].id]);
    expect(
      await Document.count({ where: { parentDocumentId: copy.id } })
    ).toEqual(0);
    expect(
      await DocumentPropertyValue.count({ where: { databaseId: copy.id } })
    ).toEqual(0);
  });

  it("should point the settings of copied views to the copies", async () => {
    const user = await buildUser();
    const database = await buildDatabaseDocument({
      userId: user.id,
      teamId: user.teamId,
    });
    const status = await buildProperty(
      database,
      DatabasePropertyType.Status,
      "a",
      {
        choices: [
          {
            id: "6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
            name: "Todo",
            group: "todo",
          },
        ],
      }
    );
    const select = await buildProperty(
      database,
      DatabasePropertyType.Select,
      "b"
    );
    const number = await buildProperty(
      database,
      DatabasePropertyType.Number,
      "c"
    );
    const template = await DatabaseRowTemplate.create({
      databaseId: database.id,
      teamId: database.teamId,
      name: "Template",
      values: {},
      index: "a",
    });
    const choiceId = status.options.choices?.[0].id ?? "";
    await DatabaseView.create({
      databaseId: database.id,
      teamId: database.teamId,
      name: "Board",
      type: DatabaseViewType.Board,
      index: "a",
      config: {
        groupByPropertyId: status.id,
        board: {
          subGroupPropertyId: select.id,
          hiddenGroupIds: [choiceId, "none"],
        },
        timeline: { sectionOrder: [choiceId, "none"] },
        colorRules: [
          {
            filter: {
              propertyId: number.id,
              operator: DatabaseFilterOperator.GreaterThan,
              value: 3,
            },
            color: "#c84b4b",
          },
        ],
        linked: true,
        defaultRowTemplateId: template.id,
      },
    });

    const [copy] = await duplicate(user, database);

    const properties = await DatabaseProperty.findAll({
      where: { databaseId: copy.id },
      order: [["index", "ASC"]],
    });
    const [copyStatus, copySelect, copyNumber] = properties;
    const [copyTemplate] = await DatabaseRowTemplate.findAll({
      where: { databaseId: copy.id },
    });
    const [view] = await DatabaseView.findAll({
      where: { databaseId: copy.id },
    });

    expect(copyTemplate.id).not.toEqual(template.id);
    expect(view.config.defaultRowTemplateId).toEqual(copyTemplate.id);
    expect(view.config.groupByPropertyId).toEqual(copyStatus.id);
    expect(view.config.board?.subGroupPropertyId).toEqual(copySelect.id);
    // Choices keep their ids in the copy, so the hidden groups stay as they are.
    expect(view.config.board?.hiddenGroupIds).toEqual([choiceId, "none"]);
    expect(view.config.timeline?.sectionOrder).toEqual([choiceId, "none"]);
    expect(view.config.colorRules?.[0].filter.propertyId).toEqual(
      copyNumber.id
    );
    expect(view.config.colorRules?.[0].color).toEqual("#c84b4b");
    expect(view.config.linked).toBe(true);
  });

  describe("two way relations", () => {
    async function buildPair() {
      const user = await buildUser();
      const parent = await buildDocument({
        userId: user.id,
        teamId: user.teamId,
      });
      const first = await buildDatabaseDocument({
        userId: user.id,
        teamId: user.teamId,
        collectionId: parent.collectionId,
        parentDocumentId: parent.id,
      });
      const second = await buildDatabaseDocument({
        userId: user.id,
        teamId: user.teamId,
        collectionId: parent.collectionId,
        parentDocumentId: parent.id,
      });
      const firstRelation = await buildProperty(
        first,
        DatabasePropertyType.Relation,
        "a",
        { relationDatabaseId: second.id }
      );
      const secondRelation = await buildProperty(
        second,
        DatabasePropertyType.Relation,
        "a",
        { relationDatabaseId: first.id, relatedPropertyId: firstRelation.id }
      );
      await firstRelation.update({
        options: {
          relationDatabaseId: second.id,
          relatedPropertyId: secondRelation.id,
        },
      });
      const firstRow = await buildRow(first, user);
      const secondRow = await buildRow(second, user);
      await setValue(firstRow, firstRelation, [secondRow.id]);
      await setValue(secondRow, secondRelation, [firstRow.id]);
      return {
        user,
        parent,
        first,
        second,
        firstRelation,
        secondRelation,
        firstRow,
        secondRow,
      };
    }

    it("should pair the copies when both databases are duplicated", async () => {
      const { user, parent, first, second, firstRow, secondRow } =
        await buildPair();

      const response = await duplicate(user, parent, { recursive: true });

      const copyFirst = response.find((d) => d.title === first.title);
      const copySecond = response.find((d) => d.title === second.title);
      const copyFirstRow = response.find((d) => d.title === firstRow.title);
      const copySecondRow = response.find((d) => d.title === secondRow.title);
      const [copyFirstRelation] = await DatabaseProperty.findAll({
        where: { databaseId: copyFirst?.id ?? "" },
      });
      const [copySecondRelation] = await DatabaseProperty.findAll({
        where: { databaseId: copySecond?.id ?? "" },
      });
      expect(copyFirstRelation.options).toEqual({
        relationDatabaseId: copySecond?.id,
        relatedPropertyId: copySecondRelation.id,
      });
      expect(copySecondRelation.options).toEqual({
        relationDatabaseId: copyFirst?.id,
        relatedPropertyId: copyFirstRelation.id,
      });
      expect(
        (await valuesOf(copyFirstRow?.id ?? "")).get(copyFirstRelation.id)
          ?.valueIds
      ).toEqual([copySecondRow?.id]);
      expect(
        (await valuesOf(copySecondRow?.id ?? "")).get(copySecondRelation.id)
          ?.valueIds
      ).toEqual([copyFirstRow?.id]);
    });

    it("should make the copy one way when one database is duplicated", async () => {
      const { user, first, second, secondRelation, firstRow, secondRow } =
        await buildPair();
      const before = await snapshot([second.id], [secondRow.id]);

      const response = await duplicate(user, first, { recursive: true });

      const copy = response[0];
      const copyRow = response.find((d) => d.title === firstRow.title);
      const [copyRelation] = await DatabaseProperty.findAll({
        where: { databaseId: copy.id },
      });
      expect(copyRelation.options).toEqual({ relationDatabaseId: second.id });
      expect(
        (await valuesOf(copyRow?.id ?? "")).get(copyRelation.id)?.valueIds
      ).toEqual([secondRow.id]);

      await secondRelation.reload();
      expect(secondRelation.options.relatedPropertyId).toBeDefined();
      expect(await snapshot([second.id], [secondRow.id])).toEqual(before);
    });

    it("should add a row duplicated in its database to the paired values", async () => {
      const {
        user,
        first,
        second,
        firstRelation,
        secondRelation,
        firstRow,
        secondRow,
      } = await buildPair();
      const otherRow = await buildRow(second, user);
      await DocumentPropertyValue.destroy({
        where: { documentId: firstRow.id },
      });
      await setValue(firstRow, firstRelation, [secondRow.id, otherRow.id]);
      await setValue(otherRow, secondRelation, [firstRow.id]);

      const [copy] = await duplicate(user, firstRow, {
        parentDocumentId: first.id,
      });

      expect((await valuesOf(copy.id)).get(firstRelation.id)?.valueIds).toEqual(
        [secondRow.id, otherRow.id]
      );
      for (const row of [secondRow, otherRow]) {
        expect(
          (await valuesOf(row.id)).get(secondRelation.id)?.valueIds
        ).toEqual([firstRow.id, copy.id]);
      }
      // The original keeps its value.
      expect(
        (await valuesOf(firstRow.id)).get(firstRelation.id)?.valueIds
      ).toEqual([secondRow.id, otherRow.id]);
      expect(
        await Event.count({
          where: {
            name: "documents.properties_update",
            documentId: [secondRow.id, otherRow.id],
          },
        })
      ).toEqual(2);
    });

    it("should pair rows duplicated together", async () => {
      const {
        user,
        first,
        firstRelation,
        secondRelation,
        firstRow,
        secondRow,
      } = await buildPair();
      const child = await buildRow(first, user, firstRow);
      await DocumentPropertyValue.destroy({
        where: { documentId: secondRow.id },
      });
      await setValue(child, firstRelation, [secondRow.id]);
      await setValue(secondRow, secondRelation, [firstRow.id, child.id]);

      const response = await duplicate(user, firstRow, {
        recursive: true,
        parentDocumentId: first.id,
      });

      const [copyRow, copyChild] = response;
      expect(response).toHaveLength(2);
      for (const copy of [copyRow, copyChild]) {
        expect(
          (await valuesOf(copy.id)).get(firstRelation.id)?.valueIds
        ).toEqual([secondRow.id]);
      }
      expect(
        (await valuesOf(secondRow.id)).get(secondRelation.id)?.valueIds?.sort()
      ).toEqual([firstRow.id, child.id, copyRow.id, copyChild.id].sort());
    });

    it("should leave out rows of a database the user cannot read", async () => {
      const user = await buildUser();
      const owner = await buildUser({ teamId: user.teamId });
      const first = await buildDatabaseDocument({
        userId: user.id,
        teamId: user.teamId,
      });
      const hidden = await buildCollection({
        userId: owner.id,
        teamId: user.teamId,
        permission: null,
      });
      const second = await buildDatabaseDocument({
        userId: owner.id,
        teamId: user.teamId,
        collectionId: hidden.id,
      });
      const secondRelation = await buildProperty(
        second,
        DatabasePropertyType.Relation,
        "a",
        { relationDatabaseId: first.id }
      );
      const firstRelation = await buildProperty(
        first,
        DatabasePropertyType.Relation,
        "a",
        { relationDatabaseId: second.id, relatedPropertyId: secondRelation.id }
      );
      await secondRelation.update({
        options: {
          relationDatabaseId: first.id,
          relatedPropertyId: firstRelation.id,
        },
      });
      const firstRow = await buildRow(first, user);
      const secondRow = await buildRow(second, owner);
      await setValue(firstRow, firstRelation, [secondRow.id]);
      await setValue(secondRow, secondRelation, [firstRow.id]);
      const before = await snapshot([second.id], [secondRow.id]);

      const [copy] = await duplicate(user, firstRow, {
        parentDocumentId: first.id,
      });

      expect((await valuesOf(copy.id)).has(firstRelation.id)).toBe(false);
      expect(await snapshot([second.id], [secondRow.id])).toEqual(before);
    });

    it("should leave out rows whose paired value is full", async () => {
      const {
        user,
        first,
        firstRelation,
        secondRelation,
        firstRow,
        secondRow,
      } = await buildPair();
      const full = Array.from(
        { length: DatabaseValidation.maxRelations },
        (_, index) => (index === 0 ? firstRow.id : randomUUID())
      );
      await DocumentPropertyValue.update(
        { value: full, valueIds: full },
        { where: { documentId: secondRow.id, propertyId: secondRelation.id } }
      );

      const [copy] = await duplicate(user, firstRow, {
        parentDocumentId: first.id,
      });

      expect((await valuesOf(copy.id)).has(firstRelation.id)).toBe(false);
      expect(
        (await valuesOf(secondRow.id)).get(secondRelation.id)?.valueIds
      ).toEqual(full);
    });
  });

  it("should keep a relation to its own database when a row is duplicated", async () => {
    const user = await buildUser();
    const database = await buildDatabaseDocument({
      userId: user.id,
      teamId: user.teamId,
    });
    const relation = await buildProperty(
      database,
      DatabasePropertyType.Relation,
      "a",
      { relationDatabaseId: database.id }
    );
    const target = await buildRow(database, user);
    const row = await buildRow(database, user);
    await setValue(row, relation, [target.id]);

    const [copy] = await duplicate(user, row, {
      parentDocumentId: database.id,
    });

    expect((await valuesOf(copy.id)).get(relation.id)?.valueIds).toEqual([
      target.id,
    ]);
    expect((await valuesOf(target.id)).size).toEqual(0);
  });

  it("should copy the values of a row duplicated in its database", async () => {
    const user = await buildUser();
    const database = await buildDatabaseDocument({
      userId: user.id,
      teamId: user.teamId,
    });
    const text = await buildProperty(database, DatabasePropertyType.Text, "a");
    const uniqueId = await buildProperty(
      database,
      DatabasePropertyType.UniqueId,
      "b"
    );
    const row = await buildRow(database, user);
    const child = await buildRow(database, user, row);
    await buildRow(database, user);
    await setValue(row, text, "row");
    await setValue(child, text, "child");
    await assignUniqueIds(database.id, [uniqueId]);

    const response = await duplicate(user, row, {
      recursive: true,
      parentDocumentId: database.id,
    });

    expect(response).toHaveLength(2);
    const [copyRow, copyChild] = response;
    const rowValues = await valuesOf(copyRow.id);
    const childValues = await valuesOf(copyChild.id);
    expect(rowValues.get(text.id)?.value).toEqual("row");
    expect(rowValues.get(text.id)?.databaseId).toEqual(database.id);
    expect(childValues.get(text.id)?.value).toEqual("child");
    expect(
      [
        rowValues.get(uniqueId.id)?.valueNumber,
        childValues.get(uniqueId.id)?.valueNumber,
      ].sort(byNumber)
    ).toEqual([4, 5]);
    expect(
      await DatabaseProperty.count({ where: { databaseId: database.id } })
    ).toEqual(2);
  });

  it("should keep the files of a duplicated row writable", async () => {
    const user = await buildUser();
    const database = await buildDatabaseDocument({
      userId: user.id,
      teamId: user.teamId,
    });
    const files = await buildProperty(database, DatabasePropertyType.File, "a");
    const row = await buildRow(database, user);
    const attachment = await buildAttachment({
      teamId: user.teamId,
      userId: user.id,
      documentId: row.id,
    });
    const file = {
      id: attachment.id,
      name: attachment.name,
      contentType: attachment.contentType,
      size: Number(attachment.size),
    };
    await withContext(user, (ctx) =>
      propertyValuesWriter(ctx, {
        document: row,
        values: { [files.id]: [file] },
      })
    );

    const [copy] = await duplicate(user, row, {
      parentDocumentId: database.id,
    });
    expect((await valuesOf(copy.id)).get(files.id)?.valueIds).toEqual([
      attachment.id,
    ]);

    const [stored] = await withContext(user, (ctx) =>
      propertyValuesWriter(ctx, {
        document: copy,
        values: { [files.id]: [{ ...file, name: "renamed" }] },
      })
    );
    expect(stored.valueIds).toEqual([attachment.id]);
  });

  it("should not copy the values of a row duplicated outside its database", async () => {
    const user = await buildUser();
    const database = await buildDatabaseDocument({
      userId: user.id,
      teamId: user.teamId,
    });
    const text = await buildProperty(database, DatabasePropertyType.Text, "a");
    const row = await buildRow(database, user);
    await setValue(row, text, "row");

    const [copy] = await duplicate(user, row);

    expect(copy.parentDocumentId).toBeNull();
    expect((await valuesOf(copy.id)).size).toEqual(0);
  });

  it("should copy databases when a collection is duplicated", async () => {
    const user = await buildUser();
    const original = await buildCollection({
      userId: user.id,
      teamId: user.teamId,
    });
    const collection = await buildCollection({
      userId: user.id,
      teamId: user.teamId,
    });
    const database = await buildDatabaseDocument({
      userId: user.id,
      teamId: user.teamId,
      collectionId: original.id,
    });
    const text = await buildProperty(database, DatabasePropertyType.Text, "a");
    const row = await buildRow(database, user);
    await setValue(row, text, "row");

    await new DuplicateCollectionDocumentsTask().perform({
      collectionId: collection.id,
      originalCollectionId: original.id,
      actorId: user.id,
      ip: null,
    });

    const documents = await Document.findAll({
      where: { collectionId: collection.id },
    });
    const copy = documents.find((document) => !document.parentDocumentId);
    const copyRow = documents.find((document) => !!document.parentDocumentId);
    expect(await Database.count({ where: { documentId: copy?.id } })).toEqual(
      1
    );
    const [copyText] = await DatabaseProperty.findAll({
      where: { databaseId: copy?.id },
    });
    expect(copyText.id).not.toEqual(text.id);
    expect((await valuesOf(copyRow?.id ?? "")).get(copyText.id)?.value).toEqual(
      "row"
    );
  });
});
