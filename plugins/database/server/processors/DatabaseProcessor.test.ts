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
});
