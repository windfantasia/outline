import { randomUUID } from "node:crypto";
import Router from "@koa/router";
import fractionalIndex from "fractional-index";
import type { Transaction, WhereOptions } from "sequelize";
import { Op, QueryTypes, Sequelize } from "sequelize";
import type { z } from "zod";
import type { Fn, Literal } from "sequelize/types/utils";
import {
  DatabaseCalculation,
  DatabasePropertyType,
  DatabaseViewType,
  type DatabaseFilterItem,
  type DatabasePropertyOptions,
} from "@shared/types";
import { escapeFormula, toCsv } from "@shared/utils/csv";
import {
  formatCsvValue,
  type DatabaseCsvLookups,
} from "@shared/utils/DatabaseCsvHelper";
import {
  DatabasePropertyHelper,
  DatabaseValidation,
} from "@shared/utils/DatabasePropertyHelper";
import { DatabaseRollupHelper } from "@shared/utils/DatabaseRollupHelper";
import { formatFormulaValue } from "@shared/utils/formula";
import documentCreator, {
  authorizeDocumentCreate,
} from "@server/commands/documentCreator";
import { NotFoundError, ValidationError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { rateLimiter } from "@server/middlewares/rateLimiter";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import {
  Database,
  DatabaseProperty,
  DatabaseRowTemplate,
  DatabaseView,
  Document,
  DocumentPropertyValue,
  Template,
  User,
} from "@server/models";
import { authorize, can } from "@server/policies";
import { presentDocument, presentPolicies } from "@server/presenters";
import {
  presentDatabaseProperty,
  presentDatabaseView,
  presentDocumentPropertyValue,
} from "@server/presenters/database";
import { presentDatabaseRowTemplate } from "@server/presenters/databaseRowTemplate";
import { presentDocuments } from "@server/presenters/document";
import pagination, {
  paginateQuery,
} from "@server/routes/api/middlewares/pagination";
import { sequelize } from "@server/storage/database";
import { LockHelper } from "@server/storage/LockHelper";
import type { Context } from "@server/types";
import { RateLimiterStrategy } from "@server/utils/RateLimiter";
import propertyValuesWriter from "../commands/propertyValuesWriter";
import rowCreator, { assignRowNumbers } from "../commands/rowCreator";
import {
  applicableTemplateValues,
  validateTemplateValues,
} from "../commands/rowTemplateValues";
import { assignUniqueIds } from "../commands/uniqueIdAssigner";
import { loadDatabase } from "../helpers/databaseAccess";
import {
  databaseIdOf,
  databaseIdsOf,
  rowsCondition,
} from "../helpers/databaseScope";
import { assertFormulaOptions } from "../helpers/formulaOptions";
import {
  applyFormulaValues,
  loadFormulaValues,
  planFormulas,
} from "../helpers/formulaValues";
import { loadRelatedDocuments } from "../helpers/relatedDocuments";
import { assertRollupOptions } from "../helpers/rollupOptions";
import { loadRollupValues } from "../helpers/rollupValues";
import {
  buildDateCondition,
  buildFilterConditions,
  buildOrder,
  buildSearchCondition,
  parseRange,
  skipMissingProperties,
} from "../helpers/rowQuery";
import * as T from "./schema";

const router = new Router();

/** Orders rows by their fractional index, in byte order, then by age. */
const indexOrder = (alias: string) => [
  Sequelize.literal(`"${alias}"."index" collate "C"`),
  ["createdAt", "ASC"] as [string, string],
];

/**
 * Returns the fractional index that places a new record after the existing
 * records of a database.
 *
 * @param model the model of the records.
 * @param alias the alias of the model's table in queries.
 * @param databaseId the database the records belong to.
 * @param transaction the transaction to read in.
 * @returns the index for the new row.
 */
async function nextIndex(
  model:
    | typeof DatabaseProperty
    | typeof DatabaseView
    | typeof DatabaseRowTemplate,
  alias: string,
  databaseId: string,
  transaction: Transaction
): Promise<string> {
  const rows = await (model as typeof DatabaseProperty).findAll({
    attributes: ["id", "index"],
    where: { databaseId },
    order: [
      Sequelize.literal(`"${alias}"."index" collate "C" DESC NULLS LAST`),
    ],
    limit: 1,
    transaction,
  });
  return fractionalIndex(rows[0]?.index ?? null, null);
}

/**
 * Holds a lock on a database until the transaction ends.
 *
 * @param databaseId the database to lock.
 * @param transaction the transaction that holds the lock.
 */
function lockDatabase(databaseId: string, transaction: Transaction) {
  return LockHelper.acquire(sequelize, `database:${databaseId}`, transaction);
}

/**
 * Holds the locks on several databases until the transaction ends. The locks
 * are taken in the order of the ids, so that two requests that touch the same
 * databases cannot wait on each other.
 *
 * @param databaseIds the databases to lock.
 * @param transaction the transaction that holds the locks.
 */
async function lockDatabases(databaseIds: string[], transaction: Transaction) {
  for (const id of [...new Set(databaseIds)].sort()) {
    await lockDatabase(id, transaction);
  }
}

/**
 * Gives a database a table view when it gets its first property and has no
 * view, so that its rows can be displayed.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param database the document of the database that got a property.
 * @param hadProperties whether the database had properties before.
 */
async function ensureTableView(
  ctx: Context,
  database: Document,
  hadProperties: boolean
) {
  const { user } = ctx.auth;
  const { transaction } = ctx;

  const views = await DatabaseView.count({
    where: { databaseId: database.id, teamId: database.teamId },
    transaction,
  });
  if (!hadProperties && views === 0) {
    await DatabaseView.createWithCtx(ctx, {
      name: "Table",
      type: DatabaseViewType.Table,
      config: {},
      index: fractionalIndex(null, null),
      databaseId: database.id,
      teamId: database.teamId,
      createdById: user.id,
    });
  }
}

/**
 * Normalizes property options, converting failures to a validation error.
 *
 * @param type the type of the property.
 * @param options the options sent by the client.
 * @returns the options to store.
 * @throws ValidationError if the options are not valid.
 */
function normalizeOptions(
  type: DatabasePropertyType,
  options: DatabasePropertyOptions | undefined
) {
  try {
    return DatabasePropertyHelper.normalizeOptions(type, options);
  } catch (err) {
    throw ValidationError(
      err instanceof Error ? err.message : "Invalid options"
    );
  }
}

/**
 * Ensures that no other property of the database has the given name.
 *
 * @param databaseId the database of the property.
 * @param name the name to check.
 * @param transaction the transaction to read in.
 * @param excludeId the id of the property being renamed, if any.
 * @throws ValidationError if the name is taken.
 */
async function assertNameAvailable(
  databaseId: string,
  name: string,
  transaction: Transaction,
  excludeId?: string
) {
  const where: WhereOptions<DatabaseProperty> = {
    databaseId,
    [Op.and]: [
      Sequelize.where(
        Sequelize.fn("lower", Sequelize.col("name")),
        name.toLowerCase()
      ),
    ],
  };
  if (excludeId) {
    Object.assign(where, { id: { [Op.ne]: excludeId } });
  }

  if (await DatabaseProperty.count({ where, transaction })) {
    throw ValidationError(`A property named "${name}" already exists`);
  }
}

/**
 * Presents a database: its document, description, views and properties.
 *
 * @param document the document of the database.
 * @param description the description of the database.
 * @param views the views of the database.
 * @param properties the properties of the database.
 * @returns the public representation of the database.
 */
function presentDatabase(
  document: Document,
  description: string | null,
  views: DatabaseView[],
  properties: DatabaseProperty[]
) {
  return {
    id: document.id,
    documentId: document.id,
    collectionId: document.collectionId,
    parentDocumentId: document.parentDocumentId,
    title: document.title,
    icon: document.icon,
    url: document.path,
    description,
    views: views.map(presentDatabaseView),
    properties: properties.map(presentDatabaseProperty),
  };
}

/**
 * The name given to a view of a type when none is chosen, such as "Table".
 *
 * @param type the type of the view.
 * @returns the name of the view.
 */
function defaultViewName(type: DatabaseViewType): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

/**
 * Loads the views and properties of a database, in their order.
 *
 * @param databaseId the database to load.
 * @param transaction the transaction to read in, if any.
 * @returns the views and the properties.
 */
async function loadViewsAndProperties(
  databaseId: string,
  transaction?: Transaction | null
) {
  const [views, properties] = await Promise.all([
    DatabaseView.findAll({
      where: { databaseId },
      order: indexOrder("database_view"),
      transaction,
    }),
    DatabaseProperty.findAll({
      where: { databaseId },
      order: indexOrder("database_property"),
      transaction,
    }),
  ]);
  return { views, properties };
}

router.post(
  "databases.create",
  auth(),
  validate(T.DatabasesCreateSchema),
  transaction(),
  async (ctx: Context<T.DatabasesCreateReq>) => {
    const {
      collectionId,
      parentDocumentId,
      title,
      icon,
      viewName,
      datePropertyName,
      statusPropertyName,
      statusChoiceNames,
    } = ctx.input.body;
    const viewType = ctx.input.body.viewType ?? DatabaseViewType.Table;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const { collection, parentDocument } = await authorizeDocumentCreate(ctx, {
      collectionId,
      parentDocumentId,
    });
    if (!collection || collection.id !== collectionId) {
      throw ValidationError("parentDocumentId must be in the collection");
    }
    if (parentDocument?.template) {
      throw ValidationError("A database cannot be nested under a template");
    }

    // The database document has no body, it displays the views of its rows.
    const document = await documentCreator(ctx, {
      title: title ?? "",
      icon,
      text: "",
      publish: true,
      fullWidth: true,
      collectionId: collection.id,
      parentDocumentId,
    });
    await Database.create(
      {
        documentId: document.id,
        teamId: document.teamId,
        createdById: user.id,
      },
      { transaction }
    );

    // A calendar and a timeline are laid out by a date, which a new database
    // does not have yet.
    let dateProperty: DatabaseProperty | undefined;
    if (
      viewType === DatabaseViewType.Calendar ||
      viewType === DatabaseViewType.Timeline
    ) {
      dateProperty = await DatabaseProperty.createWithCtx(ctx, {
        name: datePropertyName ?? "Date",
        type: DatabasePropertyType.Date,
        options: normalizeOptions(DatabasePropertyType.Date, {}),
        index: fractionalIndex(null, null),
        databaseId: document.id,
        teamId: document.teamId,
        createdById: user.id,
      });
    }

    // The columns of a board are the choices of a property.
    let statusProperty: DatabaseProperty | undefined;
    if (viewType === DatabaseViewType.Board) {
      const [todo, inProgress, done] = statusChoiceNames ?? [
        "Not started",
        "In progress",
        "Done",
      ];
      statusProperty = await DatabaseProperty.createWithCtx(ctx, {
        name: statusPropertyName ?? "Status",
        type: DatabasePropertyType.Status,
        options: normalizeOptions(DatabasePropertyType.Status, {
          choices: [
            { id: randomUUID(), name: todo, color: "#4e5ba6", group: "todo" },
            {
              id: randomUUID(),
              name: inProgress,
              color: "#2f9e6f",
              group: "in_progress",
            },
            { id: randomUUID(), name: done, color: "#d98a1f", group: "done" },
          ],
        }),
        index: fractionalIndex(null, null),
        databaseId: document.id,
        teamId: document.teamId,
        createdById: user.id,
      });
    }

    await DatabaseView.createWithCtx(ctx, {
      name: viewName ?? defaultViewName(viewType),
      type: viewType,
      config: {
        ...(dateProperty ? { datePropertyId: dateProperty.id } : {}),
        ...(statusProperty ? { groupByPropertyId: statusProperty.id } : {}),
      },
      index: fractionalIndex(null, null),
      databaseId: document.id,
      teamId: document.teamId,
      createdById: user.id,
    });

    const { views, properties } = await loadViewsAndProperties(
      document.id,
      transaction
    );
    ctx.body = {
      data: presentDatabase(document, null, views, properties),
      policies: presentPolicies(user, [document]),
    };
  }
);

router.post(
  "databases.info",
  auth(),
  validate(T.DatabasesInfoSchema),
  async (ctx: Context<T.DatabasesInfoReq>) => {
    const { id } = ctx.input.body;
    const { user } = ctx.auth;

    const document = await loadDatabase(ctx, id, "read");
    const [database, { views, properties }] = await Promise.all([
      Database.findOne({
        attributes: ["documentId", "description"],
        where: { documentId: document.id, teamId: user.teamId },
        rejectOnEmpty: true,
      }),
      loadViewsAndProperties(document.id),
    ]);

    ctx.body = {
      data: presentDatabase(document, database.description, views, properties),
      policies: presentPolicies(user, [document]),
    };
  }
);

router.post(
  "databases.update",
  auth(),
  validate(T.DatabasesUpdateSchema),
  transaction(),
  async (ctx: Context<T.DatabasesUpdateReq>) => {
    const { id, description } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const document = await loadDatabase(ctx, id, "update");
    const database = await Database.findOne({
      where: { documentId: document.id, teamId: user.teamId },
      lock: { level: transaction.LOCK.UPDATE, of: Database },
      rejectOnEmpty: true,
      transaction,
    });
    await database.updateWithCtx(ctx, { description });

    const { views, properties } = await loadViewsAndProperties(
      document.id,
      transaction
    );
    ctx.body = {
      data: presentDatabase(document, database.description, views, properties),
      policies: presentPolicies(user, [document]),
    };
  }
);

router.post(
  "databases.list",
  auth(),
  validate(T.DatabasesListSchema),
  // The collections a user can access are cached for a while, except in a
  // transaction. A database in a collection that was just created would be
  // missing from the list, and the app would show it as an empty document.
  transaction(),
  async (ctx: Context<T.DatabasesListReq>) => {
    const { collectionId } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    // Only the documents the user can read are found, in the collections
    // they can access.
    const documents = await Document.findAllWithCtx(ctx, {
      attributes: [
        "id",
        "urlId",
        "title",
        "icon",
        "collectionId",
        "parentDocumentId",
      ],
      where: {
        id: {
          [Op.in]: Sequelize.literal(
            `(SELECT "documentId" FROM "databases" WHERE "teamId" = ${sequelize.escape(user.teamId)})`
          ),
        },
        teamId: user.teamId,
        archivedAt: { [Op.eq]: null },
        template: false,
        ...(collectionId ? { collectionId } : {}),
      },
      includeViews: false,
      order: [
        ["title", "ASC"],
        ["id", "ASC"],
      ],
    });

    // The descriptions and views of all databases are loaded at once rather
    // than for each database.
    const ids = documents.map((document) => document.id);
    const [databases, views] = ids.length
      ? await Promise.all([
          Database.findAll({
            attributes: ["documentId", "description"],
            where: { documentId: ids, teamId: user.teamId },
            transaction,
          }),
          DatabaseView.findAll({
            where: { databaseId: ids },
            order: indexOrder("database_view"),
            transaction,
          }),
        ])
      : [[], []];
    const descriptions = new Map(
      databases.map((database) => [database.documentId, database.description])
    );
    const viewsByDatabase = new Map<string, DatabaseView[]>();
    for (const view of views) {
      const list = viewsByDatabase.get(view.databaseId);
      if (list) {
        list.push(view);
      } else {
        viewsByDatabase.set(view.databaseId, [view]);
      }
    }

    ctx.body = {
      data: documents.map((document) => ({
        id: document.id,
        collectionId: document.collectionId,
        parentDocumentId: document.parentDocumentId,
        title: document.title,
        icon: document.icon,
        url: document.path,
        description: descriptions.get(document.id) ?? null,
        views: (viewsByDatabase.get(document.id) ?? []).map(
          presentDatabaseView
        ),
      })),
    };
  }
);

router.post(
  "databaseProperties.list",
  auth(),
  validate(T.DatabasePropertiesListSchema),
  async (ctx: Context<T.DatabasePropertiesListReq>) => {
    const { databaseId } = ctx.input.body;

    const database = await loadDatabase(ctx, databaseId, "read");

    const properties = await DatabaseProperty.findAll({
      where: { databaseId: database.id },
      order: indexOrder("database_property"),
    });

    ctx.body = {
      data: properties.map(presentDatabaseProperty),
    };
  }
);

router.post(
  "databaseProperties.create",
  auth(),
  validate(T.DatabasePropertiesCreateSchema),
  transaction(),
  async (ctx: Context<T.DatabasePropertiesCreateReq>) => {
    const { databaseId, name, type, options, index, twoWay } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const database = await loadDatabase(ctx, databaseId, "update");

    // A relation to its own database is the default and is not stored.
    const relationDatabaseId =
      type === DatabasePropertyType.Relation &&
      options?.relationDatabaseId !== database.id
        ? options?.relationDatabaseId
        : undefined;
    if (twoWay && !relationDatabaseId) {
      throw ValidationError(
        "A two-way relation needs a relation to another database"
      );
    }

    // The rows of the other database are related to, so the user must be
    // able to read them, and to change its properties for a two-way relation.
    const target = relationDatabaseId
      ? await loadDatabase(ctx, relationDatabaseId, twoWay ? "update" : "read")
      : undefined;

    // Serializes concurrent creation, otherwise requests can read the same
    // count, name and last index.
    await lockDatabases(
      target ? [database.id, target.id] : [database.id],
      transaction
    );

    const count = await DatabaseProperty.count({
      where: { databaseId: database.id },
      transaction,
    });
    if (count >= DatabaseValidation.maxProperties) {
      throw ValidationError(
        `A database cannot have more than ${DatabaseValidation.maxProperties} properties`
      );
    }
    await assertNameAvailable(database.id, name, transaction);

    let targetCount = 0;
    if (target && twoWay) {
      targetCount = await DatabaseProperty.count({
        where: { databaseId: target.id, teamId: target.teamId },
        transaction,
      });
      if (targetCount >= DatabaseValidation.maxProperties) {
        throw ValidationError(
          `A database cannot have more than ${DatabaseValidation.maxProperties} properties`
        );
      }
      await assertNameAvailable(target.id, twoWay.name, transaction);
    }

    if (type === DatabasePropertyType.UniqueId) {
      const idProperties = await DatabaseProperty.count({
        where: { databaseId: database.id, type },
        transaction,
      });
      if (idProperties > 0) {
        throw ValidationError("A database can have only one ID property");
      }
    }

    // The ids are chosen up front so that each property can refer to the
    // other when it is created.
    const propertyId = randomUUID();
    const pairId = target && twoWay ? randomUUID() : undefined;

    // The pair of a relation is set by the server, not by the client.
    const normalizedOptions = normalizeOptions(type, {
      ...options,
      relationDatabaseId,
      relatedPropertyId: pairId,
    });
    if (type === DatabasePropertyType.Rollup) {
      await assertRollupOptions(ctx, database, normalizedOptions, transaction);
    }

    if (type === DatabasePropertyType.Formula) {
      await assertFormulaOptions(
        database.id,
        database.teamId,
        { id: propertyId, name, options: normalizedOptions },
        transaction
      );
    }

    const property = await DatabaseProperty.createWithCtx(ctx, {
      id: propertyId,
      name,
      type,
      options: normalizedOptions,
      index:
        index ??
        (await nextIndex(
          DatabaseProperty,
          "database_property",
          database.id,
          transaction
        )),
      databaseId: database.id,
      teamId: database.teamId,
      createdById: user.id,
    });

    let pair: DatabaseProperty | undefined;
    if (target && twoWay && pairId) {
      pair = await DatabaseProperty.createWithCtx(ctx, {
        id: pairId,
        name: twoWay.name,
        type: DatabasePropertyType.Relation,
        options: {
          relationDatabaseId: database.id,
          relatedPropertyId: property.id,
        },
        index: await nextIndex(
          DatabaseProperty,
          "database_property",
          target.id,
          transaction
        ),
        databaseId: target.id,
        teamId: target.teamId,
        createdById: user.id,
      });
    }

    // Existing rows are numbered when the property is created.
    if (type === DatabasePropertyType.UniqueId) {
      await assignUniqueIds(database.id, [property], transaction);
    }

    await ensureTableView(ctx, database, count > 0);
    if (target && pair) {
      await ensureTableView(ctx, target, targetCount > 0);
    }

    ctx.body = {
      data: presentDatabaseProperty(property),
      ...(pair ? { relatedProperty: presentDatabaseProperty(pair) } : {}),
    };
  }
);

router.post(
  "databaseProperties.update",
  auth(),
  validate(T.DatabasePropertiesUpdateSchema),
  transaction(),
  async (ctx: Context<T.DatabasePropertiesUpdateReq>) => {
    const { id, name, options, index } = ctx.input.body;
    const { transaction } = ctx;

    const property = await DatabaseProperty.findByPk(id, {
      rejectOnEmpty: true,
      lock: { level: transaction.LOCK.UPDATE, of: DatabaseProperty },
      transaction,
    });
    const database = await loadDatabase(ctx, property.databaseId, "update");

    if (
      name !== undefined &&
      name.toLowerCase() !== property.name.toLowerCase()
    ) {
      await assertNameAvailable(database.id, name, transaction, property.id);
    }

    let removedChoiceIds: string[] = [];
    let normalizedOptions: DatabasePropertyOptions | undefined;

    if (options !== undefined) {
      // The database a relation refers to and its pair cannot be changed.
      normalizedOptions = normalizeOptions(property.type, {
        ...options,
        relationDatabaseId: property.options?.relationDatabaseId,
        relatedPropertyId: property.options?.relatedPropertyId,
      });
      if (property.type === DatabasePropertyType.Rollup) {
        await assertRollupOptions(
          ctx,
          database,
          normalizedOptions,
          transaction
        );
      }
      if (property.type === DatabasePropertyType.Formula) {
        await assertFormulaOptions(
          database.id,
          database.teamId,
          {
            id: property.id,
            name: name ?? property.name,
            options: normalizedOptions,
          },
          transaction
        );
      }
      const kept = new Set(
        (normalizedOptions.choices ?? []).map((choice) => choice.id)
      );
      removedChoiceIds = (property.options?.choices ?? [])
        .map((choice) => choice.id)
        .filter((choiceId) => !kept.has(choiceId));
    }

    await property.updateWithCtx(ctx, {
      name,
      options: normalizedOptions,
      index,
    });

    // Values must not keep referring to choices that no longer exist.
    if (removedChoiceIds.length) {
      await removeChoicesFromValues(property, removedChoiceIds, transaction);
    }

    ctx.body = {
      data: presentDatabaseProperty(property),
    };
  }
);

router.post(
  "databaseProperties.delete",
  auth(),
  validate(T.DatabasePropertiesDeleteSchema),
  transaction(),
  async (ctx: Context<T.DatabasePropertiesDeleteReq>) => {
    const { id } = ctx.input.body;
    const { transaction } = ctx;

    // The databases of a pair are locked before the properties are, whichever
    // of the two is deleted, so that deleting both cannot wait on each other.
    const found = await DatabaseProperty.findByPk(id, {
      rejectOnEmpty: true,
      transaction,
    });
    const pairId = found.options?.relatedPropertyId;
    const pairDatabaseId = pairId
      ? (
          await DatabaseProperty.findOne({
            attributes: ["id", "databaseId"],
            where: { id: pairId, teamId: found.teamId },
            transaction,
          })
        )?.databaseId
      : undefined;
    await lockDatabases(
      pairDatabaseId ? [found.databaseId, pairDatabaseId] : [found.databaseId],
      transaction
    );

    const property = await DatabaseProperty.findByPk(id, {
      rejectOnEmpty: true,
      lock: { level: transaction.LOCK.UPDATE, of: DatabaseProperty },
      transaction,
    });
    await loadDatabase(ctx, property.databaseId, "update");

    // The values are kept until the cleanup task removes them, so that the
    // property can be restored from the database within the retention period.
    await property.destroyWithCtx(ctx, {
      data: { name: property.name, databaseId: property.databaseId },
    });

    // The pair stays, with its values, and becomes a one way relation.
    const pair = pairId
      ? await DatabaseProperty.findOne({
          where: { id: pairId, teamId: property.teamId },
          lock: { level: transaction.LOCK.UPDATE, of: DatabaseProperty },
          transaction,
        })
      : null;
    if (pair && pair.options?.relatedPropertyId === property.id) {
      const pairOptions = { ...pair.options };
      delete pairOptions.relatedPropertyId;
      await pair.updateWithCtx(ctx, { options: pairOptions });
    }

    ctx.body = {
      success: true,
    };
  }
);

router.post(
  "databaseViews.list",
  auth(),
  validate(T.DatabaseViewsListSchema),
  async (ctx: Context<T.DatabaseViewsListReq>) => {
    const { databaseId } = ctx.input.body;

    const database = await loadDatabase(ctx, databaseId, "read");

    const views = await DatabaseView.findAll({
      where: { databaseId: database.id },
      order: indexOrder("database_view"),
    });

    ctx.body = {
      data: views.map(presentDatabaseView),
    };
  }
);

router.post(
  "databaseViews.create",
  auth(),
  validate(T.DatabaseViewsCreateSchema),
  transaction(),
  async (ctx: Context<T.DatabaseViewsCreateReq>) => {
    const { databaseId, name, type, config, index } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const database = await loadDatabase(ctx, databaseId, "update");
    await lockDatabase(database.id, transaction);

    const count = await DatabaseView.count({
      where: { databaseId: database.id },
      transaction,
    });
    if (count >= DatabaseValidation.maxViews) {
      throw ValidationError(
        `A database cannot have more than ${DatabaseValidation.maxViews} views`
      );
    }

    const view = await DatabaseView.createWithCtx(ctx, {
      name,
      type,
      config: config ?? {},
      index:
        index ??
        (await nextIndex(
          DatabaseView,
          "database_view",
          database.id,
          transaction
        )),
      databaseId: database.id,
      teamId: database.teamId,
      createdById: user.id,
    });

    ctx.body = {
      data: presentDatabaseView(view),
    };
  }
);

router.post(
  "databaseViews.update",
  auth(),
  validate(T.DatabaseViewsUpdateSchema),
  transaction(),
  async (ctx: Context<T.DatabaseViewsUpdateReq>) => {
    const { id, name, config, index } = ctx.input.body;
    const { transaction } = ctx;

    const view = await DatabaseView.findByPk(id, {
      rejectOnEmpty: true,
      lock: { level: transaction.LOCK.UPDATE, of: DatabaseView },
      transaction,
    });
    await loadDatabase(ctx, view.databaseId, "update");

    await view.updateWithCtx(ctx, { name, config, index });

    ctx.body = {
      data: presentDatabaseView(view),
    };
  }
);

router.post(
  "databaseViews.delete",
  auth(),
  validate(T.DatabaseViewsDeleteSchema),
  transaction(),
  async (ctx: Context<T.DatabaseViewsDeleteReq>) => {
    const { id } = ctx.input.body;
    const { transaction } = ctx;

    const view = await DatabaseView.findByPk(id, {
      rejectOnEmpty: true,
      lock: { level: transaction.LOCK.UPDATE, of: DatabaseView },
      transaction,
    });
    await loadDatabase(ctx, view.databaseId, "update");

    await view.destroyWithCtx(ctx, {
      data: { name: view.name, databaseId: view.databaseId },
    });

    ctx.body = {
      success: true,
    };
  }
);

/**
 * Loads an Outline document template that a row template links to, checking
 * that the user can read it.
 *
 * @param ctx the context with the acting user and the transaction.
 * @param templateId the id of the document template.
 * @returns the template.
 * @throws NotFoundError if the template does not exist in the team.
 * @throws AuthorizationError if the user cannot read the template.
 */
async function findLinkedTemplate(ctx: Context, templateId: string) {
  const { user } = ctx.auth;
  const template = await Template.findByPkWithCtx(ctx, templateId, {
    where: { teamId: user.teamId },
    rejectOnEmpty: true,
  });
  authorize(user, "read", template);
  return template;
}

router.post(
  "databaseRowTemplates.list",
  auth(),
  validate(T.DatabaseRowTemplatesListSchema),
  async (ctx: Context<T.DatabaseRowTemplatesListReq>) => {
    const { databaseId } = ctx.input.body;

    const database = await loadDatabase(ctx, databaseId, "read");

    const templates = await DatabaseRowTemplate.findAll({
      where: { databaseId: database.id, teamId: database.teamId },
      order: indexOrder("database_row_template"),
    });

    ctx.body = {
      data: templates.map(presentDatabaseRowTemplate),
    };
  }
);

router.post(
  "databaseRowTemplates.create",
  auth(),
  validate(T.DatabaseRowTemplatesCreateSchema),
  transaction(),
  async (ctx: Context<T.DatabaseRowTemplatesCreateReq>) => {
    const { databaseId, name, title, icon, values, templateId, index } =
      ctx.input.body;
    const isDefault = ctx.input.body.isDefault ?? false;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const database = await loadDatabase(ctx, databaseId, "update");
    await lockDatabase(database.id, transaction);

    const count = await DatabaseRowTemplate.count({
      where: { databaseId: database.id },
      transaction,
    });
    if (count >= DatabaseValidation.maxRowTemplates) {
      throw ValidationError(
        `A database cannot have more than ${DatabaseValidation.maxRowTemplates} row templates`
      );
    }

    await validateTemplateValues(ctx, database.id, values ?? {});
    if (templateId) {
      await findLinkedTemplate(ctx, templateId);
    }

    if (isDefault) {
      await DatabaseRowTemplate.update(
        { isDefault: false },
        { where: { databaseId: database.id }, transaction }
      );
    }

    const template = await DatabaseRowTemplate.createWithCtx(ctx, {
      name,
      title: title ?? null,
      icon: icon ?? null,
      values: values ?? {},
      templateId: templateId ?? null,
      isDefault,
      index:
        index ??
        (await nextIndex(
          DatabaseRowTemplate,
          "database_row_template",
          database.id,
          transaction
        )),
      databaseId: database.id,
      teamId: database.teamId,
      createdById: user.id,
    });

    ctx.body = {
      data: presentDatabaseRowTemplate(template),
    };
  }
);

router.post(
  "databaseRowTemplates.update",
  auth(),
  validate(T.DatabaseRowTemplatesUpdateSchema),
  transaction(),
  async (ctx: Context<T.DatabaseRowTemplatesUpdateReq>) => {
    const { id, name, title, icon, values, templateId, isDefault, index } =
      ctx.input.body;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const template = await DatabaseRowTemplate.findOne({
      where: { id, teamId: user.teamId },
      rejectOnEmpty: true,
      lock: { level: transaction.LOCK.UPDATE, of: DatabaseRowTemplate },
      transaction,
    });
    const database = await loadDatabase(ctx, template.databaseId, "update");
    await lockDatabase(database.id, transaction);

    if (values) {
      await validateTemplateValues(ctx, database.id, values);
    }
    if (templateId && templateId !== template.templateId) {
      await findLinkedTemplate(ctx, templateId);
    }

    if (isDefault) {
      await DatabaseRowTemplate.update(
        { isDefault: false },
        {
          where: {
            databaseId: database.id,
            id: { [Op.ne]: template.id },
          },
          transaction,
        }
      );
    }

    await template.updateWithCtx(ctx, {
      name,
      title,
      icon,
      values,
      templateId,
      isDefault,
      index,
    });

    ctx.body = {
      data: presentDatabaseRowTemplate(template),
    };
  }
);

router.post(
  "databaseRowTemplates.delete",
  auth(),
  validate(T.DatabaseRowTemplatesDeleteSchema),
  transaction(),
  async (ctx: Context<T.DatabaseRowTemplatesDeleteReq>) => {
    const { id } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const template = await DatabaseRowTemplate.findOne({
      where: { id, teamId: user.teamId },
      rejectOnEmpty: true,
      lock: { level: transaction.LOCK.UPDATE, of: DatabaseRowTemplate },
      transaction,
    });
    await loadDatabase(ctx, template.databaseId, "update");

    await template.destroyWithCtx(ctx, {
      data: { name: template.name, databaseId: template.databaseId },
    });

    ctx.body = {
      success: true,
    };
  }
);

/**
 * Computes one calculation over the values of a property for documents.
 *
 * @param documentIds the documents to calculate over.
 * @param property the property to read values of, none for the title.
 * @param calculation the calculation to compute.
 * @returns the result, or null if there is nothing to calculate.
 */
async function calculateColumn(
  documentIds: string[],
  property: DatabaseProperty | undefined,
  calculation: DatabaseCalculation
): Promise<number | string | null> {
  const total = documentIds.length;
  if (calculation === DatabaseCalculation.CountAll || !property) {
    return total;
  }

  const { type } = property;
  const isTime =
    type === DatabasePropertyType.CreatedTime ||
    type === DatabasePropertyType.UpdatedTime;
  const isDate = type === DatabasePropertyType.Date;
  // Types whose value is a list of ids, a count of values counts each id.
  const holdsIds =
    type === DatabasePropertyType.MultiSelect ||
    type === DatabasePropertyType.Person ||
    type === DatabasePropertyType.Relation ||
    type === DatabasePropertyType.File;
  // Types whose distinct values are compared by the ids they hold.
  const comparesIds =
    holdsIds ||
    type === DatabasePropertyType.Select ||
    type === DatabasePropertyType.Status;

  const where = { documentId: documentIds, propertyId: property.id };
  const percent = (part: number) =>
    total ? Math.round((part / total) * 1000) / 10 : null;
  const aggregate = async (expression: Literal | Fn) => {
    if (!total) {
      return null;
    }
    const row = await DocumentPropertyValue.findOne({
      attributes: [[expression, "result"]],
      where,
      raw: true,
    });
    const result = (row as { result?: unknown } | null)?.result;
    return result === null || result === undefined ? null : result;
  };
  const fnOf = (fn: "SUM" | "AVG" | "MIN" | "MAX", column: string) =>
    Sequelize.fn(fn, Sequelize.col(column));
  // The earliest and latest moments of the documents, for computed times.
  const documentTimes = async () => {
    const column =
      type === DatabasePropertyType.CreatedTime ? "createdAt" : "updatedAt";
    // The ids were already filtered by the rows query, so the default scope
    // and its joins are not needed and would make the column ambiguous.
    const qualified = `document.${column}`;
    const row = await Document.unscoped().findOne({
      attributes: [
        [Sequelize.fn("MIN", Sequelize.col(qualified)), "min"],
        [Sequelize.fn("MAX", Sequelize.col(qualified)), "max"],
      ],
      where: { id: documentIds },
      raw: true,
    });
    const { min, max } = (row ?? {}) as {
      min?: Date | null;
      max?: Date | null;
    };
    return {
      min: min ? new Date(min) : null,
      max: max ? new Date(max) : null,
    };
  };
  const daysBetween = (start: Date | null, end: Date | null) =>
    start && end
      ? Math.round((end.getTime() - start.getTime()) / 86_400_000)
      : null;
  const countWithValue = async () =>
    total
      ? DocumentPropertyValue.count({
          where,
          distinct: true,
          col: "documentId",
        })
      : 0;
  const countChecked = async () =>
    total
      ? DocumentPropertyValue.count({
          where: { ...where, valueBoolean: true },
          distinct: true,
          col: "documentId",
        })
      : 0;

  switch (calculation) {
    case DatabaseCalculation.CountValues: {
      if (!holdsIds) {
        return countWithValue();
      }
      const sum = await aggregate(
        Sequelize.literal('SUM(COALESCE(cardinality("valueIds"), 0))')
      );
      return sum === null ? 0 : Number(sum);
    }
    case DatabaseCalculation.CountUnique: {
      if (!total) {
        return 0;
      }
      if (comparesIds) {
        const [row] = await sequelize.query<{ count: string }>(
          `SELECT COUNT(DISTINCT "id") AS "count" FROM (
            SELECT unnest("valueIds") AS "id" FROM "${DocumentPropertyValue.tableName}"
            WHERE "propertyId" = :propertyId AND "documentId" IN (:documentIds)
          ) AS "ids"`,
          {
            replacements: { propertyId: property.id, documentIds },
            type: QueryTypes.SELECT,
          }
        );
        return Number(row?.count ?? 0);
      }
      if (isDate) {
        const result = await aggregate(
          Sequelize.literal(
            'COUNT(DISTINCT ("valueDateStart", "valueDateEnd"))'
          )
        );
        return Number(result ?? 0);
      }
      const column =
        type === DatabasePropertyType.Number ||
        type === DatabasePropertyType.UniqueId
          ? "valueNumber"
          : "valueText";
      return DocumentPropertyValue.count({
        where,
        distinct: true,
        col: column,
      });
    }
    case DatabaseCalculation.CountEmpty:
      return total - (await countWithValue());
    case DatabaseCalculation.CountNotEmpty:
      return countWithValue();
    case DatabaseCalculation.PercentEmpty:
      return percent(total - (await countWithValue()));
    case DatabaseCalculation.PercentNotEmpty:
      return percent(await countWithValue());
    case DatabaseCalculation.Sum:
    case DatabaseCalculation.Average: {
      const result = await aggregate(
        fnOf(
          calculation === DatabaseCalculation.Sum ? "SUM" : "AVG",
          "valueNumber"
        )
      );
      return result === null ? null : Number(result);
    }
    case DatabaseCalculation.Median: {
      const result = await aggregate(
        Sequelize.literal(
          'percentile_cont(0.5) WITHIN GROUP (ORDER BY "valueNumber")'
        )
      );
      return result === null ? null : Number(result);
    }
    case DatabaseCalculation.Min:
    case DatabaseCalculation.Max: {
      const isMin = calculation === DatabaseCalculation.Min;
      if (isTime) {
        const times = await documentTimes();
        const time = isMin ? times.min : times.max;
        return time ? time.toISOString() : null;
      }
      if (isDate) {
        const result = await aggregate(
          fnOf(isMin ? "MIN" : "MAX", isMin ? "valueDateStart" : "valueDateEnd")
        );
        return result === null ? null : new Date(result as Date).toISOString();
      }
      const result = await aggregate(
        fnOf(isMin ? "MIN" : "MAX", "valueNumber")
      );
      return result === null ? null : Number(result);
    }
    case DatabaseCalculation.Range: {
      if (isTime) {
        const times = await documentTimes();
        return daysBetween(times.min, times.max);
      }
      if (isDate) {
        const [start, end] = await Promise.all([
          aggregate(fnOf("MIN", "valueDateStart")),
          aggregate(fnOf("MAX", "valueDateEnd")),
        ]);
        return daysBetween(
          start === null ? null : new Date(start as Date),
          end === null ? null : new Date(end as Date)
        );
      }
      const result = await aggregate(
        Sequelize.literal('MAX("valueNumber") - MIN("valueNumber")')
      );
      return result === null ? null : Number(result);
    }
    case DatabaseCalculation.Checked:
      return countChecked();
    case DatabaseCalculation.Unchecked:
      return total - (await countChecked());
    case DatabaseCalculation.PercentChecked:
      return percent(await countChecked());
    case DatabaseCalculation.PercentUnchecked:
      return percent(total - (await countChecked()));
    default:
      return null;
  }
}

/** The maximum number of documents a calculation is computed over. */
const maxCalculatedRows = 10_000;

type RowsWhere = WhereOptions<Document> & {
  [Op.and]: WhereOptions<Document>[];
};

/**
 * Loads what a query of rows needs: the properties of the database and the
 * saved view, if any. The caller must have authorized the user to read the
 * database.
 *
 * @param databaseId the database that holds the rows.
 * @param viewId the saved view to take settings from.
 * @returns the properties, the properties by id and the view.
 */
export async function loadRowsContext(databaseId: string, viewId?: string) {
  const [properties, view] = await Promise.all([
    DatabaseProperty.findAll({
      where: { databaseId },
      order: indexOrder("database_property"),
    }),
    viewId
      ? DatabaseView.findOne({
          where: { id: viewId, databaseId },
          rejectOnEmpty: true,
        })
      : undefined,
  ]);
  const propertiesById = new Map(properties.map((p) => [p.id, p]));

  await assignUniqueIds(databaseId, properties);

  return { properties, propertiesById, view };
}

/**
 * Builds the condition on documents for the filters of a request. Filters
 * sent with the request replace those saved on the view, which lets a client
 * preview changes before they are saved. A saved condition may refer to a
 * property that was deleted since, those are skipped.
 *
 * A search query narrows the rows further, in addition to the filters.
 *
 * @param databaseId the database that holds the rows.
 * @param body the filters and the search query sent with the request.
 * @param context the properties and the saved view of the request.
 * @returns the condition to find the documents with.
 */
export function buildRowsWhere(
  databaseId: string,
  body: {
    filters?: DatabaseFilterItem[];
    filterOperator?: "and" | "or";
    query?: string;
  },
  context: Awaited<ReturnType<typeof loadRowsContext>>
): RowsWhere {
  const { properties, propertiesById, view } = context;
  const filters =
    body.filters ??
    skipMissingProperties(view?.config.filters ?? [], propertiesById);
  const operator = body.filterOperator ?? view?.config.filterOperator ?? "and";
  const search = buildSearchCondition(body.query, properties);

  return {
    [Op.and]: [
      rowsCondition(databaseId),
      {
        archivedAt: { [Op.eq]: null },
        // Drafts are included for their author, the scope that includes
        // them does not exclude templates and trial imports.
        template: false,
        sourceMetadata: { trial: { [Op.is]: null } },
      },
      ...buildFilterConditions(filters, propertiesById, operator),
      ...(search ? [search] : []),
    ],
  };
}

/**
 * Collects the documents that relation values refer to.
 *
 * @param values the values to collect from.
 * @param propertiesById the properties the values belong to, by id.
 * @returns the ids of the documents the relation values refer to.
 */
export function relatedDocumentIds(
  values: DocumentPropertyValue[],
  propertiesById: Map<string, DatabaseProperty>
): Set<string> {
  const ids = new Set<string>();
  for (const value of values) {
    if (
      propertiesById.get(value.propertyId)?.type ===
      DatabasePropertyType.Relation
    ) {
      value.valueIds?.forEach((id) => ids.add(id));
    }
  }
  return ids;
}

router.post(
  "databaseRows.query",
  auth(),
  pagination(),
  validate(T.DatabaseRowsQuerySchema),
  async (ctx: Context<T.DatabaseRowsQueryReq>) => {
    const { databaseId, viewId, range, withoutDate } = ctx.input.body;
    const { user } = ctx.auth;

    const database = await loadDatabase(ctx, databaseId, "read");

    const context = await loadRowsContext(database.id, viewId);
    const { properties, propertiesById, view } = context;

    // A saved sort may refer to a property that was deleted since, those are
    // skipped.
    const sorts =
      ctx.input.body.sorts ??
      (view?.config.sorts ?? []).filter(
        (item) => !item.propertyId || propertiesById.has(item.propertyId)
      );
    const datePropertyId =
      ctx.input.body.datePropertyId ?? view?.config.datePropertyId;

    const where = buildRowsWhere(database.id, ctx.input.body, context);

    if (range || withoutDate) {
      const dateProperty = datePropertyId
        ? propertiesById.get(datePropertyId)
        : undefined;
      if (!dateProperty) {
        throw ValidationError(
          "datePropertyId is required to query by range or withoutDate"
        );
      }
      where[Op.and].push(
        buildDateCondition(dateProperty, {
          range: range ? parseRange(range) : undefined,
          withoutDate,
        })
      );
    }

    const order = buildOrder(sorts, propertiesById);

    const { results: documents, pagination } = await paginateQuery(
      ctx,
      ({ offset, limit }) =>
        Document.findAllWithCtx(ctx, {
          includeDrafts: true,
          where,
          order,
          offset,
          limit,
        }),
      () => Document.countWithCtx(ctx, { includeDrafts: true, where })
    );

    const values = documents.length
      ? await DocumentPropertyValue.findAll({
          where: {
            documentId: documents.map((document) => document.id),
            propertyId: properties.map((property) => property.id),
            teamId: user.teamId,
          },
        })
      : [];
    const related = await loadRelatedDocuments(
      ctx,
      relatedDocumentIds(values, propertiesById)
    );
    // Rollups are not stored, they are computed from the related rows.
    const rollups = await loadRollupValues(ctx, properties, documents, values);
    // Formulas are calculated from the stored values and the rollups.
    const formulas = await loadFormulaValues(
      ctx,
      properties,
      documents,
      [...values, ...rollups],
      related
    );

    ctx.body = {
      pagination,
      data: {
        documents: await presentDocuments(ctx, documents),
        values: [
          ...values.map(presentDocumentPropertyValue),
          ...rollups,
          ...formulas,
        ],
        related,
      },
      policies: presentPolicies(user, documents),
    };
  }
);

router.post(
  "databaseRows.calculate",
  auth(),
  validate(T.DatabaseRowsCalculateSchema),
  async (ctx: Context<T.DatabaseRowsCalculateReq>) => {
    const { databaseId, viewId, calculations } = ctx.input.body;

    const database = await loadDatabase(ctx, databaseId, "read");

    const context = await loadRowsContext(database.id, viewId);
    const { propertiesById } = context;

    for (const [key, calculation] of Object.entries(calculations)) {
      const type =
        key === "title"
          ? "title"
          : (propertiesById.get(key)?.type ?? undefined);
      if (!type) {
        throw ValidationError(`Property ${key} does not exist`);
      }
      if (!DatabasePropertyHelper.calculationsFor(type).includes(calculation)) {
        throw ValidationError(`${calculation} cannot be used with ${type}`);
      }
    }

    const where = buildRowsWhere(database.id, ctx.input.body, context);
    const found = await Document.findAllWithCtx(ctx, {
      includeDrafts: true,
      includeViews: false,
      where,
      attributes: ["id"],
      order: [["id", "ASC"]],
      limit: maxCalculatedRows + 1,
    });
    const truncated = found.length > maxCalculatedRows;
    const documentIds = [
      ...new Set(found.slice(0, maxCalculatedRows).map((doc) => doc.id)),
    ];

    const data: Record<string, number | string | null> = {};
    for (const [key, calculation] of Object.entries(calculations)) {
      data[key] = await calculateColumn(
        documentIds,
        key === "title" ? undefined : propertiesById.get(key),
        calculation
      );
    }

    ctx.body = truncated ? { data, truncated } : { data };
  }
);

router.post(
  "databaseRows.create",
  auth(),
  validate(T.DatabaseRowsCreateSchema),
  transaction(),
  async (ctx: Context<T.DatabaseRowsCreateReq>) => {
    const { databaseId, rowTemplateId } = ctx.input.body;
    const { user } = ctx.auth;

    const database = await loadDatabase(ctx, databaseId, "read");

    // A row is nested under the database document, or under one of its rows
    // to be a sub item.
    const parentDocumentId = ctx.input.body.parentDocumentId ?? database.id;
    if (
      parentDocumentId !== database.id &&
      (await databaseIdOf(parentDocumentId, ctx.transaction)) !== database.id
    ) {
      throw ValidationError("parentDocumentId must be a row of the database");
    }
    const { collection } = await authorizeDocumentCreate(ctx, {
      collectionId: database.collectionId,
      parentDocumentId,
    });
    if (!collection || collection.id !== database.collectionId) {
      throw ValidationError("The database must be in a collection");
    }

    let title = ctx.input.body.title;
    let values = ctx.input.body.values;
    let icon: string | null | undefined;
    let template: Template | null = null;

    if (rowTemplateId) {
      const rowTemplate = await DatabaseRowTemplate.findOne({
        where: {
          id: rowTemplateId,
          databaseId: database.id,
          teamId: user.teamId,
        },
        transaction: ctx.transaction,
      });
      if (!rowTemplate) {
        throw NotFoundError("Row template not found");
      }

      // Values of properties that were deleted or cannot be templated are
      // skipped, and the values of the request win over the template.
      values = {
        ...(await applicableTemplateValues(
          ctx,
          database.id,
          rowTemplate.values ?? {}
        )),
        ...values,
      };
      title = title?.trim() ? title : (rowTemplate.title ?? undefined);
      icon = rowTemplate.icon;

      // The body is left empty when the document template was deleted or can
      // no longer be read by the user.
      if (rowTemplate.templateId) {
        const linked = await Template.findByPkWithCtx(
          ctx,
          rowTemplate.templateId,
          { where: { teamId: user.teamId } }
        );
        template = linked && can(user, "read", linked) ? linked : null;
      }
    }

    const { document, values: stored } = await rowCreator(ctx, {
      databaseId: database.id,
      collection,
      title,
      icon,
      parentDocumentId,
      values,
      template,
    });

    ctx.body = {
      data: {
        document: await presentDocument(ctx, document),
        values: stored.map(presentDocumentPropertyValue),
      },
      policies: presentPolicies(user, [document]),
    };
  }
);

/**
 * Makes a database title safe to use as the name of a file.
 *
 * @param name the title of the database.
 * @returns the file name, with unsafe characters replaced by an underscore.
 */
function csvFileName(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, "_").trim();
  return `${safe || "database"}.csv`;
}

/**
 * Loads the names that ids in the exported values stand for.
 *
 * @param ctx the context of the user who exports, whose access limits the documents.
 * @param userIds the ids of the users to look up.
 * @param documentIds the ids of the documents to look up.
 * @param databaseIds the databases that relations refer to, documents that are
 * not rows of these databases are not named.
 * @returns the lookups to write the values with.
 */
export async function loadCsvLookups(
  ctx: Context,
  userIds: Set<string>,
  documentIds: Set<string>,
  databaseIds: Set<string>
): Promise<DatabaseCsvLookups> {
  const [users, documents] = await Promise.all([
    userIds.size
      ? User.findAll({
          attributes: ["id", "name", "email"],
          where: { id: [...userIds], teamId: ctx.auth.user.teamId },
        })
      : [],
    // Only documents the user can read are named, other relations are left
    // empty as they are in the table.
    loadRelatedDocuments(ctx, documentIds),
  ]);
  const databases = await databaseIdsOf(documents.map((d) => d.id));
  const named = documents.filter((d) => {
    const databaseId = databases.get(d.id);
    return !!databaseId && databaseIds.has(databaseId);
  });
  return {
    users: Object.fromEntries(
      users.map((u) => [u.id, { name: u.name, email: u.email }])
    ),
    documents: Object.fromEntries(named.map((d) => [d.id, d.title])),
  };
}

router.post(
  "databaseRows.export",
  rateLimiter(RateLimiterStrategy.TwentyFivePerMinute),
  auth(),
  validate(T.DatabaseRowsExportSchema),
  async (ctx: Context<T.DatabaseRowsExportReq>) => {
    const { databaseId, propertyIds } = ctx.input.body;
    const { user } = ctx.auth;

    const database = await loadDatabase(ctx, databaseId, "read");

    const context = await loadRowsContext(database.id);
    const { properties, propertiesById } = context;

    const columns = propertyIds
      ? propertyIds.map((id) => {
          const property = propertiesById.get(id);
          if (!property) {
            throw ValidationError(`Property ${id} does not exist`);
          }
          return property;
        })
      : properties;

    const where = buildRowsWhere(database.id, ctx.input.body, context);
    const order = buildOrder(ctx.input.body.sorts ?? [], propertiesById);
    const found = await Document.findAllWithCtx(ctx, {
      includeDrafts: true,
      includeViews: false,
      where,
      order,
      limit: DatabaseValidation.maxExportRows + 1,
    });
    const truncated = found.length > DatabaseValidation.maxExportRows;
    const documents = found.slice(0, DatabaseValidation.maxExportRows);

    // A formula can read any property, and so any rollup and its relation.
    const hasFormulas = columns.some(
      (property) => property.type === DatabasePropertyType.Formula
    );
    const stored = documents.length
      ? await DocumentPropertyValue.findAll({
          where: {
            documentId: documents.map((document) => document.id),
            propertyId: [
              ...new Set([
                ...(hasFormulas ? properties : columns).map(
                  (property) => property.id
                ),
                // Rollups are computed from the values of their relations.
                ...columns.flatMap((property) =>
                  property.type === DatabasePropertyType.Rollup &&
                  property.options?.rollupRelationPropertyId
                    ? [property.options.rollupRelationPropertyId]
                    : []
                ),
              ]),
            ],
            teamId: user.teamId,
          },
        })
      : [];
    const rollups =
      hasFormulas ||
      columns.some((property) => property.type === DatabasePropertyType.Rollup)
        ? await loadRollupValues(ctx, properties, documents, stored)
        : [];
    const rollupTexts = new Map(
      rollups.map((rollup) => [
        `${rollup.documentId}:${rollup.propertyId}`,
        DatabaseRollupHelper.formatText(rollup.value),
      ])
    );
    const valuesByDocument = new Map<string, Map<string, unknown>>();
    const userIds = new Set<string>();
    const documentIds = new Set<string>();
    for (const item of stored) {
      const type = propertiesById.get(item.propertyId)?.type;
      if (type === DatabasePropertyType.Person) {
        (item.valueIds ?? []).forEach((id) => userIds.add(id));
      } else if (type === DatabasePropertyType.Relation) {
        (item.valueIds ?? []).forEach((id) => documentIds.add(id));
      }
      const values = valuesByDocument.get(item.documentId) ?? new Map();
      values.set(item.propertyId, item.value);
      valuesByDocument.set(item.documentId, values);
    }
    for (const document of documents) {
      userIds.add(document.createdById);
      if (document.lastModifiedById) {
        userIds.add(document.lastModifiedById);
      }
    }
    const lookups = await loadCsvLookups(
      ctx,
      userIds,
      documentIds,
      new Set(
        (hasFormulas ? properties : columns)
          .filter((property) => property.type === DatabasePropertyType.Relation)
          .map((property) => DatabasePropertyHelper.relationTarget(property))
      )
    );

    // Formulas are written as the text they are shown as.
    const formulaTexts = new Map<string, { text: string; numeric: boolean }>();
    if (hasFormulas) {
      const formulaProperties = new Map(
        columns.map((property) => [property.id, property])
      );
      const plan = planFormulas(properties);
      const formulas = applyFormulaValues(
        plan,
        documents,
        [...stored, ...rollups],
        lookups,
        { date: new Date(), timeZone: user.timezone ?? undefined }
      );
      for (const formula of formulas) {
        formulaTexts.set(`${formula.documentId}:${formula.propertyId}`, {
          text: formatFormulaValue(
            formula.value,
            formulaProperties.get(formula.propertyId)
          ),
          numeric: formula.value?.kind === "number",
        });
      }
    }

    // The value of a computed property comes from the document itself.
    const computedValue = (document: Document, type: DatabasePropertyType) => {
      switch (type) {
        case DatabasePropertyType.CreatedTime:
          return document.createdAt.toISOString();
        case DatabasePropertyType.UpdatedTime:
          return document.updatedAt.toISOString();
        case DatabasePropertyType.CreatedBy:
          return document.createdById;
        case DatabasePropertyType.UpdatedBy:
          return document.lastModifiedById;
        default:
          return undefined;
      }
    };
    // Numbers are left as they are, a leading minus is not a formula there.
    const isNumeric = (type: DatabasePropertyType) =>
      type === DatabasePropertyType.Number ||
      type === DatabasePropertyType.UniqueId;

    const rows: string[][] = [
      ["Name", ...columns.map((property) => escapeFormula(property.name))],
    ];
    for (const document of documents) {
      rows.push([
        escapeFormula(document.title),
        ...columns.map((property) => {
          if (property.type === DatabasePropertyType.Rollup) {
            return escapeFormula(
              rollupTexts.get(`${document.id}:${property.id}`) ?? ""
            );
          }
          if (property.type === DatabasePropertyType.Formula) {
            const formula = formulaTexts.get(`${document.id}:${property.id}`);
            return formula?.numeric
              ? formula.text
              : escapeFormula(formula?.text ?? "");
          }
          const value =
            computedValue(document, property.type) ??
            valuesByDocument.get(document.id)?.get(property.id);
          const text = formatCsvValue(property, value, lookups);
          return isNumeric(property.type) ? text : escapeFormula(text);
        }),
      ]);
    }

    ctx.body = {
      data: {
        fileName: csvFileName(database.title),
        csv: toCsv(rows),
        rowCount: documents.length,
        truncated,
      },
    };
  }
);

router.post(
  "databaseRows.import",
  rateLimiter(RateLimiterStrategy.TwentyFivePerMinute),
  auth(),
  validate(T.DatabaseRowsImportSchema),
  transaction(),
  async (ctx: Context<T.DatabaseRowsImportReq>) => {
    const { databaseId, rows } = ctx.input.body;
    const { transaction } = ctx;
    const { user } = ctx.auth;

    const database = await loadDatabase(ctx, databaseId, "read");
    const { collection } = await authorizeDocumentCreate(ctx, {
      collectionId: database.collectionId,
      parentDocumentId: database.id,
    });
    if (!collection || collection.id !== database.collectionId) {
      throw ValidationError("The database must be in a collection");
    }

    const properties = await DatabaseProperty.findAll({
      where: { databaseId: database.id },
      transaction,
    });
    const propertiesById = new Map(properties.map((p) => [p.id, p]));

    // Values of relation, file and computed properties are not imported.
    const isImportable = (type: DatabasePropertyType) =>
      !DatabasePropertyHelper.isComputed(type) &&
      type !== DatabasePropertyType.Relation &&
      type !== DatabasePropertyType.File;

    // A client sends a request again when the connection was lost before the
    // response arrived. Rows that the first attempt created are skipped, the
    // lock makes the second attempt wait for the first one to finish.
    const ids = rows.flatMap((row) => row.id ?? []);
    const imported = new Set<string>();
    if (ids.length) {
      await LockHelper.acquire(
        sequelize,
        `databaseRows.import:${database.id}`,
        transaction
      );
      const existing = await Document.unscoped().unsafeFindAll({
        attributes: ["id", "teamId", "parentDocumentId", "createdById"],
        where: { id: ids },
        paranoid: false,
        transaction,
      });
      for (const document of existing) {
        if (
          document.parentDocumentId !== database.id ||
          document.createdById !== user.id
        ) {
          throw ValidationError("The id of a row is already in use");
        }
        imported.add(document.id);
      }
    }

    for (const [position, row] of rows.entries()) {
      if (row.id && imported.has(row.id)) {
        continue;
      }
      const number = position + 1;
      const values: Record<string, unknown> = {};

      for (const [propertyId, value] of Object.entries(row.values)) {
        const property = propertiesById.get(propertyId);
        if (!property) {
          throw ValidationError(
            `Row ${number}: Property ${propertyId} does not exist`
          );
        }
        if (isImportable(property.type)) {
          values[propertyId] = value;
        }
      }

      try {
        await rowCreator(ctx, {
          id: row.id,
          databaseId: database.id,
          collection,
          parentDocumentId: database.id,
          title: row.title,
          values,
          assignNumbers: false,
        });
      } catch (err) {
        if ((err as { status?: number }).status === 400) {
          throw ValidationError(
            `Row ${number}: ${err instanceof Error ? err.message : "Invalid value"}`
          );
        }
        throw err;
      }
    }

    await assignRowNumbers(ctx, database.id);

    ctx.body = {
      data: { created: rows.length },
    };
  }
);

router.post(
  "documentProperties.list",
  auth(),
  validate(T.DocumentPropertiesListSchema),
  async (ctx: Context<T.DocumentPropertiesListReq>) => {
    const { documentId } = ctx.input.body;
    const { user } = ctx.auth;

    const document = await Document.findByPkWithCtx(ctx, documentId);
    authorize(user, "read", document);

    // A document that is not a row of a database has no properties.
    const databaseId = await databaseIdOf(document.id);
    const properties = databaseId
      ? await DatabaseProperty.findAll({
          where: { databaseId, teamId: user.teamId },
        })
      : [];
    const idProperties = properties.filter(
      (property) => property.type === DatabasePropertyType.UniqueId
    );
    if (databaseId && idProperties.length) {
      await assignUniqueIds(databaseId, idProperties);
    }

    // Values of deleted properties are kept until cleanup, the join on the
    // property leaves them out.
    const values = databaseId
      ? await DocumentPropertyValue.findAll({
          where: {
            documentId: document.id,
            databaseId,
            teamId: user.teamId,
          },
          include: [
            {
              model: DatabaseProperty,
              as: "property",
              attributes: ["id", "type"],
              required: true,
            },
          ],
        })
      : [];
    const related = await loadRelatedDocuments(
      ctx,
      relatedDocumentIds(
        values,
        new Map(values.map((value) => [value.propertyId, value.property]))
      )
    );

    // Rollups are not stored, they are computed from the related rows.
    const rollups = await loadRollupValues(ctx, properties, [document], values);
    // Formulas are calculated from the stored values and the rollups.
    const formulas = await loadFormulaValues(
      ctx,
      properties,
      [document],
      [...values, ...rollups],
      related
    );

    ctx.body = {
      data: [
        ...values.map(presentDocumentPropertyValue),
        ...rollups,
        ...formulas,
      ],
      related,
      databaseId,
    };
  }
);

router.post(
  "documentProperties.update",
  auth(),
  validate(T.DocumentPropertiesUpdateSchema),
  transaction(),
  async (ctx: Context<T.DocumentPropertiesUpdateReq>) => {
    const { documentId, values } = ctx.input.body;
    const { user } = ctx.auth;

    const document = await Document.findByPkWithCtx(ctx, documentId);
    authorize(user, "update", document);

    const stored = await propertyValuesWriter(ctx, { document, values });
    const storedIds = new Set(stored.map((value) => value.propertyId));

    ctx.body = {
      data: {
        documentId: document.id,
        values: stored.map(presentDocumentPropertyValue),
        // The properties whose value was removed by this request.
        clearedPropertyIds: Object.keys(values).filter(
          (propertyId) => !storedIds.has(propertyId)
        ),
      },
    };
  }
);

/**
 * Removes choices from every value of a select property, deleting the values
 * that are left without a choice.
 *
 * @param property the select or multi-select property.
 * @param choiceIds the ids of the removed choices.
 * @param transaction the transaction to write in.
 */
async function removeChoicesFromValues(
  property: DatabaseProperty,
  choiceIds: string[],
  transaction: Transaction
) {
  const values = await DocumentPropertyValue.findAll({
    where: {
      propertyId: property.id,
      valueIds: { [Op.overlap]: choiceIds },
    },
    lock: transaction.LOCK.UPDATE,
    transaction,
  });
  const removed = new Set(choiceIds);

  for (const value of values) {
    const valueIds = (value.valueIds ?? []).filter((id) => !removed.has(id));

    if (!valueIds.length) {
      await value.destroy({ transaction });
    } else {
      await value.update(
        {
          valueIds,
          value: DatabasePropertyHelper.isSingleChoice(property.type)
            ? valueIds[0]
            : valueIds,
        },
        { transaction }
      );
    }
  }
}

/**
 * Runs the handler of a route of this router outside of an HTTP request, for
 * callers such as the MCP tools that have already authenticated the user. The
 * body is validated with the schema of the route, and the handler runs in a
 * transaction when the route does. Rate limits of the route do not apply.
 *
 * @param ctx a context with the acting user, it is not changed.
 * @param name the name of the route, such as "databaseProperties.create".
 * @param schema the schema of the route.
 * @param body the body of the request.
 * @returns the body of the response.
 * @throws ValidationError if the body is not valid.
 */
export async function runDatabaseRoute<T = unknown>(
  ctx: Context,
  name: string,
  schema: z.ZodType<{ body?: unknown }>,
  body: unknown
): Promise<T> {
  const layer = router.stack.find(
    (item) => item.path === name || item.path === `/${name}`
  );
  if (!layer) {
    throw new Error(`Route ${name} does not exist`);
  }
  const handler = layer.stack[layer.stack.length - 1] as unknown as (
    ctx: Context,
    next: () => Promise<void>
  ) => Promise<void>;

  const parsed = schema.safeParse({ body, query: {} });
  if (!parsed.success) {
    const { path, message } = parsed.error.issues[0];
    throw ValidationError(
      path.length > 0 ? `${String(path[path.length - 1])}: ${message}` : message
    );
  }

  // Presenters read the API version from the headers of the request.
  const inner = {
    ...ctx,
    headers: ctx.headers ?? {},
    input: parsed.data,
  } as Context;
  const run = () => handler(inner, async () => {});

  if (layer.stack.some((item) => item.name === "transactionMiddleware")) {
    await sequelize.transaction(async (transaction) => {
      inner.transaction = transaction;
      await run();
    });
  } else {
    await run();
  }
  return inner.body as T;
}

export default router;
