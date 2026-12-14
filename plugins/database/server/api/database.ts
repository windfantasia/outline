import Router from "@koa/router";
import fractionalIndex from "fractional-index";
import type { Transaction, WhereOptions } from "sequelize";
import { Op, QueryTypes, Sequelize } from "sequelize";
import type { Fn, Literal } from "sequelize/types/utils";
import {
  DatabaseCalculation,
  DatabasePropertyType,
  DatabaseViewType,
  type DatabaseFilterItem,
  type DatabasePropertyOptions,
} from "@shared/types";
import {
  DatabasePropertyHelper,
  DatabaseValidation,
} from "@shared/utils/DatabasePropertyHelper";
import documentCreator, {
  authorizeDocumentCreate,
} from "@server/commands/documentCreator";
import { ValidationError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import {
  Collection,
  DatabaseProperty,
  DatabaseView,
  Document,
  DocumentPropertyValue,
} from "@server/models";
import { authorize } from "@server/policies";
import { presentDocument, presentPolicies } from "@server/presenters";
import {
  presentDatabaseProperty,
  presentDatabaseView,
  presentDocumentPropertyValue,
} from "@server/presenters/database";
import { presentDocuments } from "@server/presenters/document";
import pagination, {
  paginateQuery,
} from "@server/routes/api/middlewares/pagination";
import { sequelize } from "@server/storage/database";
import { LockHelper } from "@server/storage/LockHelper";
import type { Context } from "@server/types";
import propertyValuesWriter from "../commands/propertyValuesWriter";
import { assignUniqueIds } from "../commands/uniqueIdAssigner";
import {
  buildDateCondition,
  buildFilterConditions,
  buildOrder,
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
 * Returns the fractional index that places a new row after the existing rows
 * of a collection.
 *
 * @param model the model of the rows.
 * @param alias the alias of the model's table in queries.
 * @param collectionId the collection the rows belong to.
 * @param transaction the transaction to read in.
 * @returns the index for the new row.
 */
async function nextIndex(
  model: typeof DatabaseProperty | typeof DatabaseView,
  alias: string,
  collectionId: string,
  transaction: Transaction
): Promise<string> {
  const rows = await (model as typeof DatabaseProperty).findAll({
    attributes: ["id", "index"],
    where: { collectionId },
    order: [
      Sequelize.literal(`"${alias}"."index" collate "C" DESC NULLS LAST`),
    ],
    limit: 1,
    transaction,
  });
  return fractionalIndex(rows[0]?.index ?? null, null);
}

/**
 * Holds a lock on the database of a collection until the transaction ends.
 *
 * @param collectionId the collection to lock the database of.
 * @param transaction the transaction that holds the lock.
 */
function lockDatabase(collectionId: string, transaction: Transaction) {
  return LockHelper.acquire(sequelize, `database:${collectionId}`, transaction);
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
 * Ensures that no other property of the collection has the given name.
 *
 * @param collectionId the collection of the property.
 * @param name the name to check.
 * @param transaction the transaction to read in.
 * @param excludeId the id of the property being renamed, if any.
 * @throws ValidationError if the name is taken.
 */
async function assertNameAvailable(
  collectionId: string,
  name: string,
  transaction: Transaction,
  excludeId?: string
) {
  const where: WhereOptions<DatabaseProperty> = {
    collectionId,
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

router.post(
  "databaseProperties.list",
  auth(),
  validate(T.DatabasePropertiesListSchema),
  async (ctx: Context<T.DatabasePropertiesListReq>) => {
    const { collectionId } = ctx.input.body;
    const { user } = ctx.auth;

    const collection = await Collection.findByPkWithCtx(ctx, collectionId);
    authorize(user, "read", collection);

    const properties = await DatabaseProperty.findAll({
      where: { collectionId: collection.id },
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
    const { collectionId, name, type, options, index } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const collection = await Collection.findByPkWithCtx(ctx, collectionId);
    authorize(user, "update", collection);

    // Serializes concurrent creation, otherwise requests can read the same
    // count, name and last index.
    await lockDatabase(collection.id, transaction);

    const count = await DatabaseProperty.count({
      where: { collectionId: collection.id },
      transaction,
    });
    if (count >= DatabaseValidation.maxProperties) {
      throw ValidationError(
        `A collection cannot have more than ${DatabaseValidation.maxProperties} properties`
      );
    }
    await assertNameAvailable(collection.id, name, transaction);

    if (type === DatabasePropertyType.UniqueId) {
      const idProperties = await DatabaseProperty.count({
        where: { collectionId: collection.id, type },
        transaction,
      });
      if (idProperties > 0) {
        throw ValidationError("A collection can have only one ID property");
      }
    }

    const property = await DatabaseProperty.createWithCtx(ctx, {
      name,
      type,
      options: normalizeOptions(type, options),
      index:
        index ??
        (await nextIndex(
          DatabaseProperty,
          "database_property",
          collection.id,
          transaction
        )),
      collectionId: collection.id,
      teamId: collection.teamId,
      createdById: user.id,
    });

    // Existing rows are numbered when the property is created.
    if (type === DatabasePropertyType.UniqueId) {
      await assignUniqueIds(collection.id, [property], transaction);
    }

    // The first property turns the collection into a database, which needs a
    // view to be displayed in.
    const views = await DatabaseView.count({
      where: { collectionId: collection.id },
      transaction,
    });
    if (count === 0 && views === 0) {
      await DatabaseView.createWithCtx(ctx, {
        name: "Table",
        type: DatabaseViewType.Table,
        config: {},
        index: fractionalIndex(null, null),
        collectionId: collection.id,
        teamId: collection.teamId,
        createdById: user.id,
      });
    }

    ctx.body = {
      data: presentDatabaseProperty(property),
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
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const property = await DatabaseProperty.findByPk(id, {
      rejectOnEmpty: true,
      lock: { level: transaction.LOCK.UPDATE, of: DatabaseProperty },
      transaction,
    });
    const collection = await Collection.findByPkWithCtx(
      ctx,
      property.collectionId
    );
    authorize(user, "update", collection);

    if (
      name !== undefined &&
      name.toLowerCase() !== property.name.toLowerCase()
    ) {
      await assertNameAvailable(collection.id, name, transaction, property.id);
    }

    let removedChoiceIds: string[] = [];
    let normalizedOptions: DatabasePropertyOptions | undefined;

    if (options !== undefined) {
      normalizedOptions = normalizeOptions(property.type, options);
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
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const property = await DatabaseProperty.findByPk(id, {
      rejectOnEmpty: true,
      lock: { level: transaction.LOCK.UPDATE, of: DatabaseProperty },
      transaction,
    });
    const collection = await Collection.findByPkWithCtx(
      ctx,
      property.collectionId
    );
    authorize(user, "update", collection);

    // The values are kept until the cleanup task removes them, so that the
    // property can be restored from the database within the retention period.
    await property.destroyWithCtx(ctx, { data: { name: property.name } });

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
    const { collectionId } = ctx.input.body;
    const { user } = ctx.auth;

    const collection = await Collection.findByPkWithCtx(ctx, collectionId);
    authorize(user, "read", collection);

    const views = await DatabaseView.findAll({
      where: { collectionId: collection.id },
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
    const { collectionId, name, type, config, index } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const collection = await Collection.findByPkWithCtx(ctx, collectionId);
    authorize(user, "update", collection);
    await lockDatabase(collection.id, transaction);

    const count = await DatabaseView.count({
      where: { collectionId: collection.id },
      transaction,
    });
    if (count >= DatabaseValidation.maxViews) {
      throw ValidationError(
        `A collection cannot have more than ${DatabaseValidation.maxViews} views`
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
          collection.id,
          transaction
        )),
      collectionId: collection.id,
      teamId: collection.teamId,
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
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const view = await DatabaseView.findByPk(id, {
      rejectOnEmpty: true,
      lock: { level: transaction.LOCK.UPDATE, of: DatabaseView },
      transaction,
    });
    const collection = await Collection.findByPkWithCtx(ctx, view.collectionId);
    authorize(user, "update", collection);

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
    const { user } = ctx.auth;
    const { transaction } = ctx;

    const view = await DatabaseView.findByPk(id, {
      rejectOnEmpty: true,
      lock: { level: transaction.LOCK.UPDATE, of: DatabaseView },
      transaction,
    });
    const collection = await Collection.findByPkWithCtx(ctx, view.collectionId);
    authorize(user, "update", collection);

    await view.destroyWithCtx(ctx, { data: { name: view.name } });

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
    type === DatabasePropertyType.Relation;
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
 * Loads what a query of rows needs: the properties of the collection and the
 * saved view, if any.
 *
 * @param collection the collection that holds the rows.
 * @param viewId the saved view to take settings from.
 * @returns the properties, the properties by id and the view.
 */
async function loadRowsContext(collection: Collection, viewId?: string) {
  const [properties, view] = await Promise.all([
    DatabaseProperty.findAll({
      where: { collectionId: collection.id },
      order: indexOrder("database_property"),
    }),
    viewId
      ? DatabaseView.findOne({
          where: { id: viewId, collectionId: collection.id },
          rejectOnEmpty: true,
        })
      : undefined,
  ]);
  const propertiesById = new Map(properties.map((p) => [p.id, p]));

  await assignUniqueIds(collection.id, properties);

  return { properties, propertiesById, view };
}

/**
 * Builds the condition on documents for the filters of a request. Filters
 * sent with the request replace those saved on the view, which lets a client
 * preview changes before they are saved. A saved condition may refer to a
 * property that was deleted since, those are skipped.
 *
 * @param collection the collection that holds the rows.
 * @param body the filters sent with the request.
 * @param context the properties and the saved view of the request.
 * @returns the condition to find the documents with.
 */
function buildRowsWhere(
  collection: Collection,
  body: { filters?: DatabaseFilterItem[]; filterOperator?: "and" | "or" },
  context: Awaited<ReturnType<typeof loadRowsContext>>
): RowsWhere {
  const { propertiesById, view } = context;
  const filters =
    body.filters ??
    skipMissingProperties(view?.config.filters ?? [], propertiesById);
  const operator = body.filterOperator ?? view?.config.filterOperator ?? "and";

  return {
    [Op.and]: [
      {
        collectionId: collection.id,
        archivedAt: { [Op.eq]: null },
        // Drafts are included for their author, the scope that includes
        // them does not exclude templates and trial imports.
        template: false,
        sourceMetadata: { trial: { [Op.is]: null } },
      },
      ...buildFilterConditions(filters, propertiesById, operator),
    ],
  };
}

router.post(
  "databaseRows.query",
  auth(),
  pagination(),
  validate(T.DatabaseRowsQuerySchema),
  async (ctx: Context<T.DatabaseRowsQueryReq>) => {
    const { collectionId, viewId, range, withoutDate } = ctx.input.body;
    const { user } = ctx.auth;

    const collection = await Collection.findByPkWithCtx(ctx, collectionId);
    authorize(user, "readDocument", collection);

    const context = await loadRowsContext(collection, viewId);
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

    const where = buildRowsWhere(collection, ctx.input.body, context);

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
          },
        })
      : [];

    ctx.body = {
      pagination,
      data: {
        documents: await presentDocuments(ctx, documents),
        values: values.map(presentDocumentPropertyValue),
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
    const { collectionId, viewId, calculations } = ctx.input.body;
    const { user } = ctx.auth;

    const collection = await Collection.findByPkWithCtx(ctx, collectionId);
    authorize(user, "readDocument", collection);

    const context = await loadRowsContext(collection, viewId);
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

    const where = buildRowsWhere(collection, ctx.input.body, context);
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
    const { collectionId, title, parentDocumentId, values } = ctx.input.body;
    const { user } = ctx.auth;

    const { collection } = await authorizeDocumentCreate(ctx, {
      collectionId,
      parentDocumentId,
    });
    if (!collection || collection.id !== collectionId) {
      throw ValidationError("parentDocumentId must be in the collection");
    }

    // Rows are published immediately so that they are visible to everyone
    // viewing the database, a draft would only be visible to its author.
    const document = await documentCreator(ctx, {
      title: title ?? "",
      text: "",
      publish: true,
      collectionId: collection.id,
      parentDocumentId,
    });
    document.collection = collection;

    const stored = await propertyValuesWriter(ctx, {
      document,
      values: values ?? {},
    });

    // The new row gets the next number of the unique id property.
    const idProperties = await DatabaseProperty.findAll({
      where: {
        collectionId: collection.id,
        type: DatabasePropertyType.UniqueId,
      },
      transaction: ctx.transaction,
    });
    if (idProperties.length) {
      await assignUniqueIds(collection.id, idProperties, ctx.transaction);
      stored.push(
        ...(await DocumentPropertyValue.findAll({
          where: {
            documentId: document.id,
            propertyId: idProperties.map((property) => property.id),
          },
          transaction: ctx.transaction,
        }))
      );
    }

    ctx.body = {
      data: {
        document: await presentDocument(ctx, document),
        values: stored.map(presentDocumentPropertyValue),
      },
      policies: presentPolicies(user, [document]),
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

    if (document.collectionId) {
      const idProperties = await DatabaseProperty.findAll({
        where: {
          collectionId: document.collectionId,
          type: DatabasePropertyType.UniqueId,
        },
      });
      if (idProperties.length) {
        await assignUniqueIds(document.collectionId, idProperties);
      }
    }

    // Values of deleted properties are kept until cleanup, the join on the
    // property leaves them out.
    const values = document.collectionId
      ? await DocumentPropertyValue.findAll({
          where: {
            documentId: document.id,
            collectionId: document.collectionId,
          },
          include: [
            {
              model: DatabaseProperty,
              as: "property",
              attributes: ["id"],
              required: true,
            },
          ],
        })
      : [];

    ctx.body = {
      data: values.map(presentDocumentPropertyValue),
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

export default router;
