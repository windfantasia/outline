import { randomUUID } from "node:crypto";
import {
  DatabasePropertyType,
  type DatabasePropertyOptions,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import {
  type Document,
  DatabaseProperty,
  DocumentPropertyValue,
} from "@server/models";
import {
  buildAdmin,
  buildCollection,
  buildDatabaseDocument,
  buildDocument,
  buildViewer,
} from "@server/test/factories";
import DatabaseProcessor from "./DatabaseProcessor";

const ip = "127.0.0.1";

/**
 * Creates a row of a database.
 *
 * @param database the document of the database.
 * @param parentDocumentId the document the row is nested under, the database
 * document when omitted.
 * @returns the document of the row.
 */
function buildRow(database: Document, parentDocumentId?: string) {
  return buildDocument({
    teamId: database.teamId,
    userId: database.createdById,
    collectionId: database.collectionId,
    parentDocumentId: parentDocumentId ?? database.id,
  });
}

/**
 * Runs the processor for the move of a document.
 *
 * @param admin the user that moved the document.
 * @param documentId the moved document.
 * @param collectionId the collection the document is in.
 */
function performMove(
  admin: { id: string; teamId: string },
  documentId: string,
  collectionId: string
) {
  return new DatabaseProcessor().perform({
    name: "documents.move",
    documentId,
    collectionId,
    teamId: admin.teamId,
    actorId: admin.id,
    ip,
    data: { collectionIds: [collectionId], documentIds: [] },
  });
}

async function buildRelations() {
  const admin = await buildAdmin();
  const collection = await buildCollection({
    teamId: admin.teamId,
    userId: admin.id,
  });
  const database = await buildDatabaseDocument({
    teamId: admin.teamId,
    userId: admin.id,
    collectionId: collection.id,
  });
  const property = await DatabaseProperty.create({
    name: "Depends on",
    type: DatabasePropertyType.Relation,
    options: {},
    index: "a0",
    databaseId: database.id,
    teamId: admin.teamId,
    createdById: admin.id,
  });
  const [a, b, c] = [
    await buildRow(database),
    await buildRow(database),
    await buildRow(database),
  ];
  await DocumentPropertyValue.create({
    documentId: a.id,
    propertyId: property.id,
    databaseId: database.id,
    teamId: admin.teamId,
    value: [b.id, c.id],
    valueIds: [b.id, c.id],
  });
  return { admin, collection, database, property, a, b, c };
}

describe("DatabaseProcessor", () => {
  it("should remove deleted documents from relation values", async () => {
    const { admin, collection, property, a, b, c } = await buildRelations();
    const processor = new DatabaseProcessor();
    const perform = (documentId: string) =>
      processor.perform({
        name: "documents.delete",
        documentId,
        collectionId: collection.id,
        teamId: admin.teamId,
        actorId: admin.id,
        ip,
      });

    await perform(b.id);
    let value = await DocumentPropertyValue.findOne({
      where: { documentId: a.id, propertyId: property.id },
    });
    expect(value?.valueIds).toEqual([c.id]);
    expect(value?.value).toEqual([c.id]);

    await perform(c.id);
    value = await DocumentPropertyValue.findOne({
      where: { documentId: a.id, propertyId: property.id },
    });
    expect(value).toBeNull();
  });

  it("should remove moved documents from relation values of the previous database", async () => {
    const { admin, collection, property, a, b, c } = await buildRelations();
    await b.update({ parentDocumentId: null });

    await performMove(admin, b.id, collection.id);

    const value = await DocumentPropertyValue.findOne({
      where: { documentId: a.id, propertyId: property.id },
    });
    expect(value?.valueIds).toEqual([c.id]);
  });

  it("should remove the values of a row moved out of the database", async () => {
    const { admin, collection, property, a, b } = await buildRelations();
    const child = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
      parentDocumentId: a.id,
    });
    await DocumentPropertyValue.create({
      documentId: child.id,
      propertyId: property.id,
      databaseId: property.databaseId,
      teamId: admin.teamId,
      value: [b.id],
      valueIds: [b.id],
    });
    await a.update({ parentDocumentId: null });

    await performMove(admin, a.id, collection.id);

    expect(
      await DocumentPropertyValue.count({
        where: { documentId: [a.id, child.id] },
      })
    ).toEqual(0);
  });

  it("should keep the values of rows when the database document is moved", async () => {
    const { admin, database, property, a, b, c } = await buildRelations();
    const elsewhere = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
    });
    const parent = await buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: elsewhere.id,
    });
    await database.update({
      collectionId: elsewhere.id,
      parentDocumentId: parent.id,
    });
    for (const row of [a, b, c]) {
      await row.update({ collectionId: elsewhere.id });
    }

    await new DatabaseProcessor().perform({
      name: "documents.move",
      documentId: database.id,
      collectionId: elsewhere.id,
      teamId: admin.teamId,
      actorId: admin.id,
      ip,
      data: {
        collectionIds: [elsewhere.id],
        documentIds: [database.id, a.id, b.id, c.id],
      },
    });

    const value = await DocumentPropertyValue.findOne({
      where: { documentId: a.id, propertyId: property.id },
    });
    expect(value?.valueIds).toEqual([b.id, c.id]);
  });

  it("should remove the values of a row moved to another database", async () => {
    const { admin, collection, property, a } = await buildRelations();
    const other = await buildDatabaseDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
    });
    await a.update({ parentDocumentId: other.id });

    await performMove(admin, a.id, collection.id);

    expect(
      await DocumentPropertyValue.count({
        where: { documentId: a.id, propertyId: property.id },
      })
    ).toEqual(0);
  });

  describe("two-way relations between databases", () => {
    /**
     * Creates a row in one database and a row in another that refer to each
     * other through a pair of relation properties.
     */
    async function buildTwoWay() {
      const admin = await buildAdmin();
      const collection = await buildCollection({
        teamId: admin.teamId,
        userId: admin.id,
      });
      const [first, second] = [
        await buildDatabaseDocument({
          teamId: admin.teamId,
          userId: admin.id,
          collectionId: collection.id,
        }),
        await buildDatabaseDocument({
          teamId: admin.teamId,
          userId: admin.id,
          collectionId: collection.id,
        }),
      ];
      const property = (databaseId: string, name: string, options: object) =>
        DatabaseProperty.create({
          name,
          type: DatabasePropertyType.Relation,
          options,
          index: "a0",
          databaseId,
          teamId: admin.teamId,
          createdById: admin.id,
        });
      const tasks = await property(first.id, "Tasks", {
        relationDatabaseId: second.id,
      });
      const project = await property(second.id, "Project", {
        relationDatabaseId: first.id,
        relatedPropertyId: tasks.id,
      });
      await tasks.update({
        options: { ...tasks.options, relatedPropertyId: project.id },
      });

      const row = await buildRow(first);
      const target = await buildRow(second);
      const write = (
        documentId: string,
        propertyId: string,
        databaseId: string,
        ids: string[]
      ) =>
        DocumentPropertyValue.create({
          documentId,
          propertyId,
          databaseId,
          teamId: admin.teamId,
          value: ids,
          valueIds: ids,
        });
      await write(row.id, tasks.id, first.id, [target.id]);
      await write(target.id, project.id, second.id, [row.id]);

      const valueOf = (documentId: string, propertyId: string) =>
        DocumentPropertyValue.findOne({ where: { documentId, propertyId } });
      return {
        admin,
        collection,
        first,
        second,
        tasks,
        project,
        row,
        target,
        valueOf,
      };
    }

    it("should remove a deleted document from both sides", async () => {
      const { admin, collection, tasks, project, row, target, valueOf } =
        await buildTwoWay();

      await new DatabaseProcessor().perform({
        name: "documents.delete",
        documentId: row.id,
        collectionId: collection.id,
        teamId: admin.teamId,
        actorId: admin.id,
        ip,
      });

      expect(await valueOf(target.id, project.id)).toBeNull();
      // The deleted document keeps its own values until it is removed.
      expect((await valueOf(row.id, tasks.id))?.valueIds).toEqual([target.id]);
    });

    it("should remove a moved document from the pair of its values", async () => {
      const { admin, collection, tasks, project, row, target, valueOf } =
        await buildTwoWay();
      await row.update({ parentDocumentId: null });

      await performMove(admin, row.id, collection.id);

      expect(await valueOf(row.id, tasks.id)).toBeNull();
      expect(await valueOf(target.id, project.id)).toBeNull();
    });

    it("should remove a document moved out of the target database", async () => {
      const { admin, collection, tasks, project, row, target, valueOf } =
        await buildTwoWay();
      await target.update({ parentDocumentId: null });

      await performMove(admin, target.id, collection.id);

      expect(await valueOf(row.id, tasks.id)).toBeNull();
      expect(await valueOf(target.id, project.id)).toBeNull();
    });
  });

  describe("moving a row to another database", () => {
    /**
     * Creates two databases in a collection, and a row of the first.
     *
     * @returns the admin, the databases, the row and helpers to define
     * properties and values.
     */
    async function buildMove() {
      const admin = await buildAdmin();
      const collection = await buildCollection({
        teamId: admin.teamId,
        userId: admin.id,
      });
      const [source, target] = [
        await buildDatabaseDocument({
          teamId: admin.teamId,
          userId: admin.id,
          collectionId: collection.id,
        }),
        await buildDatabaseDocument({
          teamId: admin.teamId,
          userId: admin.id,
          collectionId: collection.id,
        }),
      ];
      const row = await buildRow(source);

      const property = (
        databaseId: string,
        name: string,
        type: DatabasePropertyType,
        options: DatabasePropertyOptions = {}
      ) =>
        DatabaseProperty.create({
          name,
          type,
          options,
          index: "a0",
          databaseId,
          teamId: admin.teamId,
          createdById: admin.id,
        });
      const write = async (
        documentId: string,
        prop: DatabaseProperty,
        raw: unknown
      ) => {
        const normalized = DatabasePropertyHelper.normalize(
          prop.type,
          prop.options,
          raw
        );
        if (!normalized) {
          throw new Error("Empty value");
        }
        return DocumentPropertyValue.create({
          ...normalized,
          documentId,
          propertyId: prop.id,
          databaseId: prop.databaseId,
          teamId: admin.teamId,
        });
      };
      const valueOf = (documentId: string, propertyId: string) =>
        DocumentPropertyValue.findOne({ where: { documentId, propertyId } });
      const move = async (actor: { id: string; teamId: string } = admin) => {
        await row.update({ parentDocumentId: target.id });
        await performMove(actor, row.id, collection.id);
      };

      return {
        admin,
        collection,
        source,
        target,
        row,
        property,
        write,
        valueOf,
        move,
      };
    }

    it("should keep the values of properties with the same name and type", async () => {
      const { source, target, row, property, write, valueOf, move } =
        await buildMove();
      const notes = await property(
        source.id,
        "Notes",
        DatabasePropertyType.Text
      );
      const targetNotes = await property(
        target.id,
        " notes ",
        DatabasePropertyType.Text
      );
      const estimate = await property(
        source.id,
        "Estimate",
        DatabasePropertyType.Number
      );
      await property(target.id, "Estimate", DatabasePropertyType.Text);
      const done = await property(
        source.id,
        "Done",
        DatabasePropertyType.Checkbox
      );
      const targetDone = await property(
        target.id,
        "Done",
        DatabasePropertyType.Checkbox
      );
      await write(row.id, notes, "Remember");
      await write(row.id, estimate, 3);
      await write(row.id, done, true);

      await move();

      expect((await valueOf(row.id, targetNotes.id))?.value).toEqual(
        "Remember"
      );
      expect((await valueOf(row.id, targetDone.id))?.valueBoolean).toEqual(
        true
      );
      expect(
        await DocumentPropertyValue.count({ where: { documentId: row.id } })
      ).toEqual(2);
    });

    it("should not overwrite a value the row already holds", async () => {
      const { source, target, row, property, write, valueOf, move } =
        await buildMove();
      const notes = await property(
        source.id,
        "Notes",
        DatabasePropertyType.Text
      );
      const targetNotes = await property(
        target.id,
        "Notes",
        DatabasePropertyType.Text
      );
      await write(row.id, notes, "Old");
      await write(row.id, targetNotes, "Current");

      await move();

      expect((await valueOf(row.id, targetNotes.id))?.value).toEqual("Current");
      expect(await valueOf(row.id, notes.id)).toBeNull();
    });

    it("should match choices by name and add the missing ones", async () => {
      const { source, target, row, property, write, valueOf, move } =
        await buildMove();
      const [red, blue] = [randomUUID(), randomUUID()];
      const tags = await property(
        source.id,
        "Tags",
        DatabasePropertyType.MultiSelect,
        {
          choices: [
            { id: red, name: "Red", color: "#ff0000" },
            { id: blue, name: "Blue" },
          ],
        }
      );
      const targetRed = randomUUID();
      const targetTags = await property(
        target.id,
        "Tags",
        DatabasePropertyType.MultiSelect,
        { choices: [{ id: targetRed, name: "red" }] }
      );
      await write(row.id, tags, [red, blue]);

      await move();

      await targetTags.reload();
      const choices = targetTags.options?.choices ?? [];
      expect(choices.map((choice) => choice.name)).toEqual(["red", "Blue"]);
      expect((await valueOf(row.id, targetTags.id))?.valueIds).toEqual([
        targetRed,
        choices[1].id,
      ]);
    });

    it("should leave out choices the actor cannot add to the database", async () => {
      const { admin, source, target, row, property, write, valueOf, move } =
        await buildMove();
      const viewer = await buildViewer({ teamId: admin.teamId });
      const [red, blue] = [randomUUID(), randomUUID()];
      const choices = [
        { id: red, name: "Red" },
        { id: blue, name: "Blue" },
      ];
      const tags = await property(
        source.id,
        "Tags",
        DatabasePropertyType.MultiSelect,
        { choices }
      );
      const stage = await property(
        source.id,
        "Stage",
        DatabasePropertyType.Select,
        { choices }
      );
      const targetRed = randomUUID();
      const targetTags = await property(
        target.id,
        "Tags",
        DatabasePropertyType.MultiSelect,
        { choices: [{ id: targetRed, name: "Red" }] }
      );
      const targetStage = await property(
        target.id,
        "Stage",
        DatabasePropertyType.Select,
        { choices: [{ id: randomUUID(), name: "Green" }] }
      );
      await write(row.id, tags, [red, blue]);
      await write(row.id, stage, blue);

      await move(viewer);

      await targetTags.reload();
      await targetStage.reload();
      expect(targetTags.options?.choices?.length).toEqual(1);
      expect(targetStage.options?.choices?.length).toEqual(1);
      expect((await valueOf(row.id, targetTags.id))?.valueIds).toEqual([
        targetRed,
      ]);
      expect(await valueOf(row.id, targetStage.id)).toBeNull();
    });

    it("should keep a relation only when it refers to the same database", async () => {
      const {
        admin,
        collection,
        source,
        target,
        row,
        property,
        write,
        valueOf,
        move,
      } = await buildMove();
      const projects = await buildDatabaseDocument({
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: collection.id,
      });
      const project = await buildRow(projects);
      const sourceProject = await property(
        source.id,
        "Project",
        DatabasePropertyType.Relation,
        { relationDatabaseId: projects.id }
      );
      const targetProject = await property(
        target.id,
        "Project",
        DatabasePropertyType.Relation,
        { relationDatabaseId: projects.id }
      );
      const pair = await property(
        projects.id,
        "Tasks",
        DatabasePropertyType.Relation,
        {
          relationDatabaseId: target.id,
          relatedPropertyId: targetProject.id,
        }
      );
      await targetProject.update({
        options: { ...targetProject.options, relatedPropertyId: pair.id },
      });
      const sourceLinks = await property(
        source.id,
        "Links",
        DatabasePropertyType.Relation,
        { relationDatabaseId: projects.id }
      );
      const targetLinks = await property(
        target.id,
        "Links",
        DatabasePropertyType.Relation,
        { relationDatabaseId: source.id }
      );
      await write(row.id, sourceProject, [project.id]);
      await write(row.id, sourceLinks, [project.id]);

      await move();

      expect((await valueOf(row.id, targetProject.id))?.valueIds).toEqual([
        project.id,
      ]);
      expect((await valueOf(project.id, pair.id))?.valueIds).toEqual([row.id]);
      expect(await valueOf(row.id, targetLinks.id)).toBeNull();
    });

    it("should not keep a unique id", async () => {
      const { admin, source, target, row, property, valueOf, move } =
        await buildMove();
      const sourceId = await property(
        source.id,
        "ID",
        DatabasePropertyType.UniqueId
      );
      const targetId = await property(
        target.id,
        "ID",
        DatabasePropertyType.UniqueId
      );
      await DocumentPropertyValue.create({
        documentId: row.id,
        propertyId: sourceId.id,
        databaseId: source.id,
        teamId: admin.teamId,
        value: 7,
        valueNumber: 7,
      });

      await move();

      expect(await valueOf(row.id, targetId.id)).toBeNull();
      expect(await valueOf(row.id, sourceId.id)).toBeNull();
    });

    it("should give the same result when the move is processed twice", async () => {
      const {
        admin,
        collection,
        source,
        target,
        row,
        property,
        write,
        valueOf,
        move,
      } = await buildMove();
      const red = randomUUID();
      const tags = await property(
        source.id,
        "Tags",
        DatabasePropertyType.MultiSelect,
        { choices: [{ id: red, name: "Red" }] }
      );
      const targetTags = await property(
        target.id,
        "Tags",
        DatabasePropertyType.MultiSelect,
        { choices: [] }
      );
      await write(row.id, tags, [red]);

      await move();
      const first = await valueOf(row.id, targetTags.id);
      await performMove(admin, row.id, collection.id);

      await targetTags.reload();
      expect(targetTags.options?.choices?.length).toEqual(1);
      const second = await valueOf(row.id, targetTags.id);
      expect(second?.id).toEqual(first?.id);
      expect(second?.valueIds).toEqual([targetTags.options?.choices?.[0].id]);
    });
  });
});
