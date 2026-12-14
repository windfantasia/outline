import { DatabasePropertyType } from "@shared/types";
import { DatabaseProperty, DocumentPropertyValue } from "@server/models";
import {
  buildAdmin,
  buildCollection,
  buildDocument,
} from "@server/test/factories";
import DatabaseProcessor from "./DatabaseProcessor";

const ip = "127.0.0.1";

async function buildRelations() {
  const admin = await buildAdmin();
  const collection = await buildCollection({
    teamId: admin.teamId,
    userId: admin.id,
  });
  const property = await DatabaseProperty.create({
    name: "Depends on",
    type: DatabasePropertyType.Relation,
    options: {},
    index: "a0",
    collectionId: collection.id,
    teamId: admin.teamId,
    createdById: admin.id,
  });
  const build = () =>
    buildDocument({
      teamId: admin.teamId,
      userId: admin.id,
      collectionId: collection.id,
    });
  const [a, b, c] = [await build(), await build(), await build()];
  await DocumentPropertyValue.create({
    documentId: a.id,
    propertyId: property.id,
    collectionId: collection.id,
    teamId: admin.teamId,
    value: [b.id, c.id],
    valueIds: [b.id, c.id],
  });
  return { admin, collection, property, a, b, c };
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

  it("should remove moved documents from relation values of the previous collection", async () => {
    const { admin, collection, property, a, b, c } = await buildRelations();
    const target = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
    });
    await b.update({ collectionId: target.id });

    await new DatabaseProcessor().perform({
      name: "documents.move",
      documentId: b.id,
      collectionId: collection.id,
      teamId: admin.teamId,
      actorId: admin.id,
      ip,
      data: { collectionIds: [collection.id], documentIds: [] },
    });

    const value = await DocumentPropertyValue.findOne({
      where: { documentId: a.id, propertyId: property.id },
    });
    expect(value?.valueIds).toEqual([c.id]);
  });

  describe("two-way relations between collections", () => {
    /**
     * Creates a document in one collection and a document in another that
     * refer to each other through a pair of relation properties.
     */
    async function buildTwoWay() {
      const admin = await buildAdmin();
      const [first, second] = [
        await buildCollection({ teamId: admin.teamId, userId: admin.id }),
        await buildCollection({ teamId: admin.teamId, userId: admin.id }),
      ];
      const property = (collectionId: string, name: string, options: object) =>
        DatabaseProperty.create({
          name,
          type: DatabasePropertyType.Relation,
          options,
          index: "a0",
          collectionId,
          teamId: admin.teamId,
          createdById: admin.id,
        });
      const tasks = await property(first.id, "Tasks", {
        relationCollectionId: second.id,
      });
      const project = await property(second.id, "Project", {
        relationCollectionId: first.id,
        relatedPropertyId: tasks.id,
      });
      await tasks.update({
        options: { ...tasks.options, relatedPropertyId: project.id },
      });

      const row = await buildDocument({
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: first.id,
      });
      const target = await buildDocument({
        teamId: admin.teamId,
        userId: admin.id,
        collectionId: second.id,
      });
      const write = (
        documentId: string,
        propertyId: string,
        collectionId: string,
        ids: string[]
      ) =>
        DocumentPropertyValue.create({
          documentId,
          propertyId,
          collectionId,
          teamId: admin.teamId,
          value: ids,
          valueIds: ids,
        });
      await write(row.id, tasks.id, first.id, [target.id]);
      await write(target.id, project.id, second.id, [row.id]);

      const valueOf = (documentId: string, propertyId: string) =>
        DocumentPropertyValue.findOne({ where: { documentId, propertyId } });
      return { admin, first, second, tasks, project, row, target, valueOf };
    }

    const perform = (
      name: "documents.move" | "documents.delete",
      admin: { id: string; teamId: string },
      collectionId: string,
      documentId: string
    ) =>
      new DatabaseProcessor().perform(
        name === "documents.move"
          ? {
              name,
              documentId,
              collectionId,
              teamId: admin.teamId,
              actorId: admin.id,
              ip,
              data: { collectionIds: [collectionId], documentIds: [] },
            }
          : {
              name,
              documentId,
              collectionId,
              teamId: admin.teamId,
              actorId: admin.id,
              ip,
            }
      );

    it("should remove a deleted document from both sides", async () => {
      const { admin, first, tasks, project, row, target, valueOf } =
        await buildTwoWay();

      await perform("documents.delete", admin, first.id, row.id);

      expect(await valueOf(target.id, project.id)).toBeNull();
      // The deleted document keeps its own values until it is removed.
      expect((await valueOf(row.id, tasks.id))?.valueIds).toEqual([target.id]);
    });

    it("should remove a moved document from the pair of its values", async () => {
      const { admin, first, tasks, project, row, target, valueOf } =
        await buildTwoWay();
      const elsewhere = await buildCollection({
        teamId: admin.teamId,
        userId: admin.id,
      });
      await row.update({ collectionId: elsewhere.id });

      await perform("documents.move", admin, first.id, row.id);

      expect(await valueOf(row.id, tasks.id)).toBeNull();
      expect(await valueOf(target.id, project.id)).toBeNull();
    });

    it("should remove a document moved out of the target collection", async () => {
      const { admin, second, tasks, project, row, target, valueOf } =
        await buildTwoWay();
      const elsewhere = await buildCollection({
        teamId: admin.teamId,
        userId: admin.id,
      });
      await target.update({ collectionId: elsewhere.id });

      await perform("documents.move", admin, second.id, target.id);

      expect(await valueOf(row.id, tasks.id)).toBeNull();
      expect(await valueOf(target.id, project.id)).toBeNull();
    });
  });
});
