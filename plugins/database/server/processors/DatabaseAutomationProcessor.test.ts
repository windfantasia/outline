import { randomUUID } from "node:crypto";
import { subDays } from "date-fns";
import {
  DatabaseFilterOperator,
  DatabasePropertyType,
  NotificationEventType,
  UserRole,
  type DatabaseAction,
  type DatabaseAutomationTrigger,
} from "@shared/types";
import {
  DatabaseAutomation,
  DatabaseAutomationRun,
  DatabaseProperty,
  Document,
  DocumentPropertyValue,
  Event as EventModel,
  Notification,
  type User,
} from "@server/models";
import {
  buildCollection,
  buildDatabaseDocument,
  buildDocument,
  buildUser,
} from "@server/test/factories";
import { sequelize } from "@server/storage/database";
import { withContext } from "@server/test/support";
import propertyValuesWriter from "../commands/propertyValuesWriter";
import rowCreator from "../commands/rowCreator";
import CleanupDatabaseAutomationRunsTask from "../tasks/CleanupDatabaseAutomationRunsTask";
import DatabaseAutomationProcessor from "./DatabaseAutomationProcessor";

type EventName =
  | "documents.create"
  | "documents.publish"
  | "documents.properties_update";

/**
 * Creates a database with three text properties in a new collection of a new
 * member, who owns the automations.
 *
 * @returns the owner, the collection, the database and its properties.
 */
async function buildSetup() {
  const owner = await buildUser();
  const collection = await buildCollection({
    teamId: owner.teamId,
    userId: owner.id,
  });
  const database = await buildDatabaseDocument({
    teamId: owner.teamId,
    userId: owner.id,
    collectionId: collection.id,
  });
  const property = (name: string, index: string) =>
    DatabaseProperty.create({
      name,
      type: DatabasePropertyType.Text,
      options: {},
      index,
      databaseId: database.id,
      teamId: owner.teamId,
      createdById: owner.id,
    });
  const status = await property("Status", "a0");
  const note = await property("Note", "a1");
  const other = await property("Other", "a2");
  const row = await buildDocument({
    teamId: owner.teamId,
    userId: owner.id,
    collectionId: collection.id,
    parentDocumentId: database.id,
  });
  return { owner, collection, database, status, note, other, row };
}

/**
 * Creates an automation of a database directly, without the checks of the API.
 *
 * @param owner the owner of the automation.
 * @param databaseId the database.
 * @param trigger what starts the automation.
 * @param actions the actions of the automation.
 * @returns the automation.
 */
function buildAutomation(
  owner: User,
  databaseId: string,
  trigger: DatabaseAutomationTrigger,
  actions: DatabaseAction[]
) {
  return DatabaseAutomation.create({
    name: "Automation",
    trigger,
    actions,
    index: null,
    databaseId,
    teamId: owner.teamId,
    createdById: owner.id,
  });
}

/**
 * Runs the processor for the latest recorded event of a document.
 *
 * @param name the name of the event.
 * @param documentId the document of the event.
 * @returns the id of the event.
 */
async function performLatest(name: EventName, documentId: string) {
  const record = await EventModel.findOne({
    where: { name, documentId },
    order: [["createdAt", "DESC"]],
    rejectOnEmpty: true,
  });
  await performRecord(record, name);
  return record.id;
}

/**
 * Runs the processor for a recorded event.
 *
 * @param record the event.
 * @param name the name of the event.
 */
async function performRecord(record: EventModel, name: EventName) {
  const base = {
    id: record.id,
    documentId: record.documentId ?? "",
    collectionId: record.collectionId ?? "",
    modelId: record.modelId ?? "",
    teamId: record.teamId,
    actorId: record.actorId ?? "",
    ip: null,
  };
  const processor = new DatabaseAutomationProcessor();
  if (name === "documents.properties_update") {
    const propertiesEvent = {
      ...base,
      name,
      data: {
        propertyIds: record.data?.propertyIds ?? [],
        automationId: record.data?.automationId,
      },
    };
    await processor.perform(propertiesEvent);
    return;
  }
  const documentEvent = {
    ...base,
    name,
    data: { automationId: record.data?.automationId },
  };
  await processor.perform(documentEvent);
}

/**
 * Writes values on a row as a user, which records an event.
 *
 * @param user the user writing.
 * @param row the row.
 * @param values the values by property id.
 */
function writeValues(
  user: User,
  row: Document,
  values: Record<string, unknown>
) {
  return withContext(user, (ctx) =>
    propertyValuesWriter(ctx, { document: row, values })
  );
}

/**
 * Reads the stored value of a text property of a row.
 *
 * @param row the row.
 * @param property the property.
 * @returns the value, undefined when there is none.
 */
async function valueOf(row: Document, property: DatabaseProperty) {
  const stored = await DocumentPropertyValue.findOne({
    where: { documentId: row.id, propertyId: property.id },
  });
  return stored?.value;
}

describe("DatabaseAutomationProcessor", () => {
  it("should run a values_changed automation once per event", async () => {
    const { owner, database, status, note, row } = await buildSetup();
    const automation = await buildAutomation(
      owner,
      database.id,
      { type: "values_changed", propertyId: status.id },
      [{ type: "set_values", values: { [note.id]: "Changed" } }]
    );

    await writeValues(owner, row, { [status.id]: "Done" });
    const record = await EventModel.findOne({
      where: { name: "documents.properties_update", documentId: row.id },
      order: [["createdAt", "DESC"]],
      rejectOnEmpty: true,
    });
    await performRecord(record, "documents.properties_update");
    await performRecord(record, "documents.properties_update");

    expect(await valueOf(row, note)).toEqual("Changed");
    const runs = await DatabaseAutomationRun.findAll({
      where: { automationId: automation.id },
    });
    expect(runs.length).toEqual(1);
    expect(runs[0].status).toEqual("success");
    const written = await EventModel.count({
      where: { name: "documents.properties_update", documentId: row.id },
    });
    expect(written).toEqual(2);
  });

  it("should not run when the watched property did not change", async () => {
    const { owner, database, status, note, other, row } = await buildSetup();
    const automation = await buildAutomation(
      owner,
      database.id,
      { type: "values_changed", propertyId: status.id },
      [{ type: "set_values", values: { [note.id]: "Changed" } }]
    );

    await writeValues(owner, row, { [other.id]: "Value" });
    await performLatest("documents.properties_update", row.id);

    expect(await valueOf(row, note)).toBeUndefined();
    expect(
      await DatabaseAutomationRun.count({
        where: { automationId: automation.id },
      })
    ).toEqual(0);
  });

  it("should only run when the row matches the condition", async () => {
    const { owner, database, status, note, row } = await buildSetup();
    await buildAutomation(
      owner,
      database.id,
      {
        type: "values_changed",
        propertyId: status.id,
        filter: {
          propertyId: status.id,
          operator: DatabaseFilterOperator.Is,
          value: "Done",
        },
      },
      [{ type: "set_values", values: { [note.id]: "Finished" } }]
    );

    await writeValues(owner, row, { [status.id]: "Todo" });
    await performLatest("documents.properties_update", row.id);
    expect(await valueOf(row, note)).toBeUndefined();

    await writeValues(owner, row, { [status.id]: "Done" });
    await performLatest("documents.properties_update", row.id);
    expect(await valueOf(row, note)).toEqual("Finished");
  });

  it("should not start automations from changes made by an automation", async () => {
    const { owner, database, status, note, other, row } = await buildSetup();
    const first = await buildAutomation(
      owner,
      database.id,
      { type: "values_changed", propertyId: status.id },
      [{ type: "set_values", values: { [note.id]: "From first" } }]
    );
    const second = await buildAutomation(
      owner,
      database.id,
      { type: "values_changed", propertyId: note.id },
      [{ type: "set_values", values: { [other.id]: "From second" } }]
    );
    const itself = await buildAutomation(
      owner,
      database.id,
      { type: "values_changed", propertyId: note.id },
      [{ type: "set_values", values: { [note.id]: "Again" } }]
    );

    await writeValues(owner, row, { [status.id]: "Done" });
    await performLatest("documents.properties_update", row.id);
    expect(await valueOf(row, note)).toEqual("From first");

    // The event of the change made by the first automation.
    const record = await EventModel.findOne({
      where: { name: "documents.properties_update", documentId: row.id },
      order: [["createdAt", "DESC"]],
      rejectOnEmpty: true,
    });
    expect(record.data?.automationId).toEqual(first.id);
    await performRecord(record, "documents.properties_update");

    expect(await valueOf(row, other)).toBeUndefined();
    expect(await valueOf(row, note)).toEqual("From first");
    expect(
      await DatabaseAutomationRun.count({
        where: { automationId: [second.id, itself.id] },
      })
    ).toEqual(0);
  });

  it("should run row_created automations once for a new row", async () => {
    const { owner, collection, database, note } = await buildSetup();
    const automation = await buildAutomation(
      owner,
      database.id,
      { type: "row_created" },
      [{ type: "set_values", values: { [note.id]: "New" } }]
    );

    const { document } = await withContext(owner, (ctx) =>
      rowCreator(ctx, {
        databaseId: database.id,
        collection,
        parentDocumentId: database.id,
        title: "A row",
      })
    );
    await performLatest("documents.create", document.id);
    await performLatest("documents.publish", document.id);

    expect(await valueOf(document, note)).toEqual("New");
    expect(
      await DatabaseAutomationRun.count({
        where: { automationId: automation.id },
      })
    ).toEqual(1);
  });

  it("should run row_created automations for a row without a title", async () => {
    const { owner, collection, database, note } = await buildSetup();
    await buildAutomation(owner, database.id, { type: "row_created" }, [
      { type: "set_values", values: { [note.id]: "New" } },
    ]);

    const { document } = await withContext(owner, (ctx) =>
      rowCreator(ctx, {
        databaseId: database.id,
        collection,
        parentDocumentId: database.id,
      })
    );
    await performLatest("documents.create", document.id);

    expect(await valueOf(document, note)).toEqual("New");
  });

  it("should not create a row where the owner cannot create documents", async () => {
    const { owner, database, status, note, row } = await buildSetup();
    const outsider = await buildUser({ teamId: owner.teamId });
    const privateCollection = await buildCollection({
      teamId: owner.teamId,
      userId: outsider.id,
      permission: null,
    });
    const target = await buildDatabaseDocument({
      teamId: owner.teamId,
      userId: outsider.id,
      collectionId: privateCollection.id,
    });
    const failing = await buildAutomation(
      owner,
      database.id,
      { type: "values_changed", propertyId: status.id },
      [
        { type: "set_values", values: { [note.id]: "Rolled back" } },
        { type: "create_row", databaseId: target.id, title: "Created" },
      ]
    );
    const succeeding = await buildAutomation(
      owner,
      database.id,
      { type: "values_changed", propertyId: status.id },
      [{ type: "set_values", values: { [status.id]: "Seen" } }]
    );

    await writeValues(owner, row, { [status.id]: "Done" });
    await performLatest("documents.properties_update", row.id);

    expect(
      await Document.unsafeCount({ where: { parentDocumentId: target.id } })
    ).toEqual(0);
    expect(await valueOf(row, note)).toBeUndefined();
    const failed = await DatabaseAutomationRun.findOne({
      where: { automationId: failing.id },
      rejectOnEmpty: true,
    });
    expect(failed.status).toEqual("failed");
    expect(failed.error).toEqual("failed: authorization_error");

    // The failure does not stop the other automation.
    expect(await valueOf(row, status)).toEqual("Seen");
    const succeeded = await DatabaseAutomationRun.findOne({
      where: { automationId: succeeding.id },
      rejectOnEmpty: true,
    });
    expect(succeeded.status).toEqual("success");
  });

  it("should turn off an automation whose owner can no longer update the database", async () => {
    const { owner, database, status, note, row } = await buildSetup();
    const editor = await buildUser({ teamId: owner.teamId });
    const automation = await buildAutomation(
      owner,
      database.id,
      { type: "values_changed", propertyId: status.id },
      [{ type: "set_values", values: { [note.id]: "Changed" } }]
    );
    await owner.update({ role: UserRole.Viewer });

    await writeValues(editor, row, { [status.id]: "Done" });
    await performLatest("documents.properties_update", row.id);

    expect(await valueOf(row, note)).toBeUndefined();
    await automation.reload();
    expect(automation.enabled).toEqual(false);
    const run = await DatabaseAutomationRun.findOne({
      where: { automationId: automation.id },
      rejectOnEmpty: true,
    });
    expect(run.status).toEqual("skipped");
  });

  it("should turn off an automation whose owner is suspended", async () => {
    const { owner, database, status, note, row } = await buildSetup();
    const editor = await buildUser({ teamId: owner.teamId });
    const automation = await buildAutomation(
      owner,
      database.id,
      { type: "values_changed", propertyId: status.id },
      [{ type: "set_values", values: { [note.id]: "Changed" } }]
    );
    await owner.update({ suspendedAt: new Date() });

    await writeValues(editor, row, { [status.id]: "Done" });
    await performLatest("documents.properties_update", row.id);

    expect(await valueOf(row, note)).toBeUndefined();
    await automation.reload();
    expect(automation.enabled).toEqual(false);
  });

  it("should skip values of deleted properties without an error", async () => {
    const { owner, database, status, note, other, row } = await buildSetup();
    const automation = await buildAutomation(
      owner,
      database.id,
      { type: "values_changed", propertyId: status.id },
      [
        {
          type: "set_values",
          values: { [other.id]: "Lost", [note.id]: "Kept" },
        },
      ]
    );
    await other.destroy();

    await writeValues(owner, row, { [status.id]: "Done" });
    await performLatest("documents.properties_update", row.id);

    expect(await valueOf(row, note)).toEqual("Kept");
    const run = await DatabaseAutomationRun.findOne({
      where: { automationId: automation.id },
      rejectOnEmpty: true,
    });
    expect(run.status).toEqual("success");
    expect(run.error).toEqual("skipped property");
  });

  it("should not run in an archived database", async () => {
    const { owner, database, status, note, row } = await buildSetup();
    await buildAutomation(
      owner,
      database.id,
      { type: "values_changed", propertyId: status.id },
      [{ type: "set_values", values: { [note.id]: "Changed" } }]
    );

    await writeValues(owner, row, { [status.id]: "Done" });
    await database.update({ archivedAt: new Date() });
    await performLatest("documents.properties_update", row.id);

    expect(await valueOf(row, note)).toBeUndefined();
  });

  it("should notify the users of a person property who can read the row", async () => {
    const { owner, database, status, row } = await buildSetup();
    const editor = await buildUser({ teamId: owner.teamId });
    const assignee = await buildUser({ teamId: owner.teamId });
    const people = await DatabaseProperty.create({
      name: "Assignee",
      type: DatabasePropertyType.Person,
      options: {},
      index: "a3",
      databaseId: database.id,
      teamId: owner.teamId,
      createdById: owner.id,
    });
    await buildAutomation(
      owner,
      database.id,
      { type: "values_changed", propertyId: status.id },
      [
        {
          type: "notify",
          personPropertyId: people.id,
          userIds: [editor.id],
          message: "<b>Status</b> changed",
        },
      ]
    );

    await writeValues(editor, row, {
      [people.id]: [assignee.id],
      [status.id]: "Done",
    });
    await performLatest("documents.properties_update", row.id);

    const notifications = await Notification.findAll({
      where: {
        event: NotificationEventType.DatabaseAutomation,
        documentId: row.id,
      },
    });
    // The editor made the change, so only the assignee is notified.
    expect(notifications.map((n) => n.userId)).toEqual([assignee.id]);
    expect(notifications[0].actorId).toEqual(editor.id);
    expect(notifications[0].data?.message).toEqual("<b>Status</b> changed");
  });
});

/**
 * Changes when a run was recorded.
 *
 * @param id the run.
 * @param createdAt the moment the run was recorded.
 */
async function setCreatedAt(id: string, createdAt: Date) {
  await sequelize.query(
    `UPDATE "database_automation_runs" SET "createdAt" = :createdAt WHERE "id" = :id`,
    { replacements: { id, createdAt } }
  );
}

describe("CleanupDatabaseAutomationRunsTask", () => {
  it("should delete only the runs older than 30 days", async () => {
    const { owner, database } = await buildSetup();
    const automation = await buildAutomation(
      owner,
      database.id,
      { type: "row_created" },
      []
    );
    const old = await DatabaseAutomationRun.create({
      automationId: automation.id,
      eventId: randomUUID(),
      status: "success",
      error: null,
    });
    await setCreatedAt(old.id, subDays(new Date(), 31));
    const recent = await DatabaseAutomationRun.create({
      automationId: automation.id,
      eventId: randomUUID(),
      status: "success",
      error: null,
    });
    await setCreatedAt(recent.id, subDays(new Date(), 29));

    await new CleanupDatabaseAutomationRunsTask().perform({
      limit: 10000,
      partition: { partitionIndex: 0, partitionCount: 1 },
    });

    expect(await DatabaseAutomationRun.findByPk(old.id)).toBeNull();
    expect(await DatabaseAutomationRun.findByPk(recent.id)).not.toBeNull();
  });
});
