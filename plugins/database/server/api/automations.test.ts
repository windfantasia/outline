import { randomUUID } from "node:crypto";
import {
  CollectionPermission,
  DatabasePropertyType,
  NotificationEventType,
  type DatabaseAction,
} from "@shared/types";
import {
  DatabaseAutomation,
  DatabaseProperty,
  Document,
  DocumentPropertyValue,
  Notification,
  UserMembership,
  type User,
} from "@server/models";
import {
  buildCollection,
  buildDatabaseDocument,
  buildDocument,
  buildUser,
  buildViewer,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";

const server = getTestServer();

/**
 * Creates a database with a text property in a new collection of a new
 * member, and a row of the database.
 *
 * @returns the member, the database, its text property and the row.
 */
async function buildSetup() {
  const user = await buildUser();
  const collection = await buildCollection({
    teamId: user.teamId,
    userId: user.id,
  });
  const database = await buildDatabaseDocument({
    teamId: user.teamId,
    userId: user.id,
    collectionId: collection.id,
  });
  const status = await DatabaseProperty.create({
    name: "Status",
    type: DatabasePropertyType.Text,
    options: {},
    index: "a0",
    databaseId: database.id,
    teamId: user.teamId,
    createdById: user.id,
  });
  const row = await buildDocument({
    teamId: user.teamId,
    userId: user.id,
    collectionId: collection.id,
    parentDocumentId: database.id,
  });
  return { user, collection, database, status, row };
}

/**
 * Creates a button property directly, without the checks of the API.
 *
 * @param user the user who creates the property.
 * @param databaseId the database of the property.
 * @param actions the actions of the button.
 * @returns the property.
 */
function buildButton(
  user: User,
  databaseId: string,
  actions: DatabaseAction[]
) {
  return DatabaseProperty.create({
    name: "Button",
    type: DatabasePropertyType.Button,
    options: { actions },
    index: "b0",
    databaseId,
    teamId: user.teamId,
    createdById: user.id,
  });
}

/**
 * Reads the stored value of a property of a row.
 *
 * @param rowId the row.
 * @param propertyId the property.
 * @returns the value, undefined when there is none.
 */
async function valueOf(rowId: string, propertyId: string) {
  const stored = await DocumentPropertyValue.findOne({
    where: { documentId: rowId, propertyId },
  });
  return stored?.value;
}

describe("#databaseAutomations.create", () => {
  it("should require authentication", async () => {
    const res = await server.post("/api/databaseAutomations.create", {
      body: {},
    });
    expect(res.status).toEqual(401);
  });

  it("should create an automation", async () => {
    const { user, database, status } = await buildSetup();

    const res = await server.post("/api/databaseAutomations.create", user, {
      body: {
        databaseId: database.id,
        name: "Mark done",
        trigger: { type: "values_changed", propertyId: status.id },
        actions: [{ type: "set_values", values: { [status.id]: "Done" } }],
      },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.name).toEqual("Mark done");
    expect(body.data.enabled).toEqual(true);
    expect(body.data.createdById).toEqual(user.id);
    expect(body.data.index).toBeTruthy();
  });

  it("should reject a trigger on a property of another database", async () => {
    const { user, database } = await buildSetup();

    const res = await server.post("/api/databaseAutomations.create", user, {
      body: {
        databaseId: database.id,
        name: "Watch",
        trigger: { type: "values_changed", propertyId: randomUUID() },
        actions: [],
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should not allow a user who cannot update the database", async () => {
    const { user, database } = await buildSetup();
    const viewer = await buildViewer({ teamId: user.teamId });

    const res = await server.post("/api/databaseAutomations.create", viewer, {
      body: {
        databaseId: database.id,
        name: "Created",
        trigger: { type: "row_created" },
        actions: [],
      },
    });
    expect(res.status).toEqual(403);
  });
});

describe("#databaseAutomations.list", () => {
  it("should list the automations of a database", async () => {
    const { user, database } = await buildSetup();
    await DatabaseAutomation.create({
      name: "Existing",
      trigger: { type: "row_created" },
      actions: [],
      index: "a0",
      databaseId: database.id,
      teamId: user.teamId,
      createdById: user.id,
    });

    const res = await server.post("/api/databaseAutomations.list", user, {
      body: { databaseId: database.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.length).toEqual(1);
    expect(body.data[0].name).toEqual("Existing");
  });
});

describe("#databaseAutomations.update", () => {
  it("should make the user who changes the actions the owner", async () => {
    const { user, database, status } = await buildSetup();
    const editor = await buildUser({ teamId: user.teamId });
    const automation = await DatabaseAutomation.create({
      name: "Existing",
      trigger: { type: "row_created" },
      actions: [],
      index: "a0",
      databaseId: database.id,
      teamId: user.teamId,
      createdById: user.id,
    });

    const renamed = await server.post(
      "/api/databaseAutomations.update",
      editor,
      {
        body: { id: automation.id, name: "Renamed" },
      }
    );
    expect(renamed.status).toEqual(200);
    expect((await renamed.json()).data.createdById).toEqual(user.id);

    const res = await server.post("/api/databaseAutomations.update", editor, {
      body: {
        id: automation.id,
        actions: [{ type: "set_values", values: { [status.id]: "Done" } }],
      },
    });
    expect(res.status).toEqual(200);
    expect((await res.json()).data.createdById).toEqual(editor.id);
  });

  it("should make the user who turns the automation on the owner", async () => {
    const { user, database } = await buildSetup();
    const editor = await buildUser({ teamId: user.teamId });
    const automation = await DatabaseAutomation.create({
      name: "Existing",
      enabled: false,
      trigger: { type: "row_created" },
      actions: [],
      index: "a0",
      databaseId: database.id,
      teamId: user.teamId,
      createdById: user.id,
    });

    const res = await server.post("/api/databaseAutomations.update", editor, {
      body: { id: automation.id, enabled: true },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.enabled).toEqual(true);
    expect(body.data.createdById).toEqual(editor.id);
  });
});

describe("#databaseAutomations.delete", () => {
  it("should delete an automation", async () => {
    const { user, database } = await buildSetup();
    const automation = await DatabaseAutomation.create({
      name: "Existing",
      trigger: { type: "row_created" },
      actions: [],
      index: "a0",
      databaseId: database.id,
      teamId: user.teamId,
      createdById: user.id,
    });

    const res = await server.post("/api/databaseAutomations.delete", user, {
      body: { id: automation.id },
    });
    expect(res.status).toEqual(200);
    expect(await DatabaseAutomation.findByPk(automation.id)).toBeNull();
  });
});

describe("#databaseRows.runButton", () => {
  it("should run the actions of a button", async () => {
    const { user, database, status, row } = await buildSetup();
    const date = await DatabaseProperty.create({
      name: "Done at",
      type: DatabasePropertyType.Date,
      options: {},
      index: "a1",
      databaseId: database.id,
      teamId: user.teamId,
      createdById: user.id,
    });
    const people = await DatabaseProperty.create({
      name: "Done by",
      type: DatabasePropertyType.Person,
      options: {},
      index: "a2",
      databaseId: database.id,
      teamId: user.teamId,
      createdById: user.id,
    });
    const button = await buildButton(user, database.id, [
      {
        type: "set_values",
        values: {
          [status.id]: "Done",
          [date.id]: { $now: true },
          [people.id]: { $actor: true },
        },
      },
      { type: "create_row", databaseId: database.id, title: "Follow up" },
    ]);

    const res = await server.post("/api/databaseRows.runButton", user, {
      body: { documentId: row.id, propertyId: button.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(await valueOf(row.id, status.id)).toEqual("Done");
    expect(await valueOf(row.id, people.id)).toEqual([user.id]);
    const day = await valueOf(row.id, date.id);
    expect(day).toMatchObject({
      start: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(body.data.createdDocumentIds.length).toEqual(1);
    const created = await Document.findByPk(body.data.createdDocumentIds[0]);
    expect(created?.parentDocumentId).toEqual(database.id);
    expect(created?.title).toEqual("Follow up");
  });

  it("should not allow a user who can only read the row", async () => {
    const { user, database, status, row } = await buildSetup();
    const viewer = await buildViewer({ teamId: user.teamId });
    const button = await buildButton(user, database.id, [
      { type: "set_values", values: { [status.id]: "Done" } },
    ]);

    const res = await server.post("/api/databaseRows.runButton", viewer, {
      body: { documentId: row.id, propertyId: button.id },
    });
    expect(res.status).toEqual(403);
    expect(await valueOf(row.id, status.id)).toBeUndefined();
  });

  it("should reject a property that is not a button", async () => {
    const { user, status, row } = await buildSetup();

    const res = await server.post("/api/databaseRows.runButton", user, {
      body: { documentId: row.id, propertyId: status.id },
    });
    expect(res.status).toEqual(404);
  });

  it("should roll back when a row cannot be created in the target", async () => {
    const { user, database, status, row } = await buildSetup();
    const outsider = await buildUser({ teamId: user.teamId });
    const privateCollection = await buildCollection({
      teamId: user.teamId,
      userId: outsider.id,
      permission: null,
    });
    const target = await buildDatabaseDocument({
      teamId: user.teamId,
      userId: outsider.id,
      collectionId: privateCollection.id,
    });
    const button = await buildButton(user, database.id, [
      { type: "set_values", values: { [status.id]: "Done" } },
      { type: "create_row", databaseId: target.id, title: "Created" },
    ]);

    const res = await server.post("/api/databaseRows.runButton", user, {
      body: { documentId: row.id, propertyId: button.id },
    });
    expect(res.status).toEqual(403);
    expect(await valueOf(row.id, status.id)).toBeUndefined();
    expect(
      await Document.unsafeCount({ where: { parentDocumentId: target.id } })
    ).toEqual(0);
  });

  it("should skip values of deleted properties", async () => {
    const { user, database, status, row } = await buildSetup();
    const removed = await DatabaseProperty.create({
      name: "Removed",
      type: DatabasePropertyType.Text,
      options: {},
      index: "a1",
      databaseId: database.id,
      teamId: user.teamId,
      createdById: user.id,
    });
    const button = await buildButton(user, database.id, [
      {
        type: "set_values",
        values: { [removed.id]: "Lost", [status.id]: "Done" },
      },
    ]);
    await removed.destroy();

    const res = await server.post("/api/databaseRows.runButton", user, {
      body: { documentId: row.id, propertyId: button.id },
    });
    expect(res.status).toEqual(200);
    expect(await valueOf(row.id, status.id)).toEqual("Done");
  });

  it("should only notify users who can read the row", async () => {
    const user = await buildUser();
    const reader = await buildUser({ teamId: user.teamId });
    const outsider = await buildUser({ teamId: user.teamId });
    const collection = await buildCollection({
      teamId: user.teamId,
      userId: user.id,
      permission: null,
    });
    for (const member of [user, reader]) {
      await UserMembership.create({
        createdById: user.id,
        collectionId: collection.id,
        userId: member.id,
        permission: CollectionPermission.ReadWrite,
      });
    }
    const database = await buildDatabaseDocument({
      teamId: user.teamId,
      userId: user.id,
      collectionId: collection.id,
    });
    const row = await buildDocument({
      teamId: user.teamId,
      userId: user.id,
      collectionId: collection.id,
      parentDocumentId: database.id,
    });
    const button = await buildButton(user, database.id, [
      {
        type: "notify",
        userIds: [user.id, reader.id, outsider.id],
        message: "Please review",
      },
    ]);

    const res = await server.post("/api/databaseRows.runButton", user, {
      body: { documentId: row.id, propertyId: button.id },
    });
    expect(res.status).toEqual(200);

    const notifications = await Notification.findAll({
      where: {
        event: NotificationEventType.DatabaseAutomation,
        documentId: row.id,
      },
    });
    expect(notifications.map((n) => n.userId)).toEqual([reader.id]);
    expect(notifications[0].data?.message).toEqual("Please review");
  });

  it("should not notify users who turned the notifications off", async () => {
    const { user, database, row } = await buildSetup();
    const reader = await buildUser({ teamId: user.teamId });
    reader.setNotificationEventType(
      NotificationEventType.DatabaseAutomation,
      false
    );
    await reader.save();
    const button = await buildButton(user, database.id, [
      { type: "notify", userIds: [reader.id], message: "Please review" },
    ]);

    const res = await server.post("/api/databaseRows.runButton", user, {
      body: { documentId: row.id, propertyId: button.id },
    });
    expect(res.status).toEqual(200);
    expect(
      await Notification.count({
        where: {
          event: NotificationEventType.DatabaseAutomation,
          documentId: row.id,
        },
      })
    ).toEqual(0);
  });
});
