import { DatabasePropertyType } from "@shared/types";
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
});
