import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import AuthenticationHelper from "@shared/helpers/AuthenticationHelper";
import {
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseRowField,
  type DatabaseFilterItem,
  type DatabaseSort,
} from "@shared/types";
import {
  formatCsvValue,
  parseCsvValue,
  type DatabaseCsvLookups,
} from "@shared/utils/DatabaseCsvHelper";
import {
  DatabasePropertyHelper,
  DatabaseValidation,
} from "@shared/utils/DatabasePropertyHelper";
import { DatabaseRollupHelper } from "@shared/utils/DatabaseRollupHelper";
import { formatFormulaValue } from "@shared/utils/formula";
import { authorizeDocumentCreate } from "@server/commands/documentCreator";
import { ValidationError } from "@server/errors";
import {
  buildAPIContext,
  error,
  getActorFromContext,
  optionalString,
  pathToUrl,
  success,
  withTracing,
} from "@server/mcp/util";
import {
  Collection,
  Document,
  DatabaseView,
  DocumentPropertyValue,
  User,
  type DatabaseProperty,
} from "@server/models";
import { authorize } from "@server/policies";
import { sequelize } from "@server/storage/database";
import type { Context } from "@server/types";
import {
  buildRowsWhere,
  loadCsvLookups,
  loadRowsContext,
  relatedDocumentIds,
} from "../api/database";
import propertyValuesWriter from "../commands/propertyValuesWriter";
import rowCreator from "../commands/rowCreator";
import { loadFormulaValues } from "../helpers/formulaValues";
import { loadRelatedDocuments } from "../helpers/relatedDocuments";
import { loadRollupValues } from "../helpers/rollupValues";
import { buildOrder } from "../helpers/rowQuery";

/** The most users that names of people in written values are matched with. */
const maxUsersForNames = 1000;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const rowFields = new Set<string>(Object.values(DatabaseRowField));

/** A value as a tool receives it, null to clear the value. */
const inputValue = z.union([
  z.string().max(DatabaseValidation.maxTextLength),
  z.number(),
  z.boolean(),
  z.array(z.string().max(DatabaseValidation.maxTextLength)).max(100),
  z.null(),
]);

const valuesSchema = z
  .record(z.string().max(200), inputValue)
  .describe(
    'The values to set, keyed by property name or id. Text, URL, email and phone take a string. Number takes a number. Checkbox takes true or false. Select and status take the name of a choice, multi-select a list of names. Date takes "YYYY-MM-DD", or "YYYY-MM-DD → YYYY-MM-DD" for a period. Person takes a list of user names or emails. Relation takes a list of document ids of the related rows. null clears the value. Files, rollups, formulas, ids and created or updated properties cannot be set.'
  );

/** A row as a tool returns it. */
type PresentedRow = {
  id: string;
  title: string;
  url: string;
  createdAt: Date;
  updatedAt: Date;
  properties: Record<string, unknown>;
};

/**
 * Finds a property by its id or by its name, ignoring case.
 *
 * @param properties the properties of the collection.
 * @param key the id or the name of the property.
 * @returns the property.
 * @throws ValidationError if no property matches.
 */
function findProperty(
  properties: DatabaseProperty[],
  key: string
): DatabaseProperty {
  const name = key.trim().toLowerCase();
  const property =
    properties.find((item) => item.id === key) ??
    properties.find((item) => item.name.trim().toLowerCase() === name);
  if (!property) {
    throw ValidationError(
      `Property "${key}" does not exist. Properties: ${properties
        .map((item) => item.name)
        .join(", ")}`
    );
  }
  return property;
}

/**
 * Describes a property for a tool response.
 *
 * @param property the property to present.
 * @returns the id, name and type, with the names of choices and whether
 * values can be set.
 */
function presentProperty(property: DatabaseProperty) {
  const choices = property.options?.choices;
  return {
    id: property.id,
    name: property.name,
    type: property.type,
    ...(choices && { choices: choices.map((choice) => choice.name) }),
    ...(property.type === DatabasePropertyType.Relation && {
      relatedCollectionId: DatabasePropertyHelper.relationTarget(property),
    }),
    canSet:
      !DatabasePropertyHelper.isComputed(property.type) &&
      property.type !== DatabasePropertyType.File,
  };
}

/**
 * Reads the values of rows and presents them by property name, in the text
 * they are shown as: names of choices and people instead of ids. Related rows
 * are given with their id and title. Only documents the user can read are
 * named.
 *
 * @param ctx the context with the user the rows are read for.
 * @param properties the properties of the collection of the rows.
 * @param documents the rows to present.
 * @returns the rows in the order they were given.
 */
async function presentRows(
  ctx: Context,
  properties: DatabaseProperty[],
  documents: Document[]
): Promise<PresentedRow[]> {
  if (!documents.length) {
    return [];
  }
  const { user } = ctx.auth;
  const propertiesById = new Map(properties.map((item) => [item.id, item]));

  const stored = await DocumentPropertyValue.findAll({
    where: {
      documentId: documents.map((document) => document.id),
      propertyId: properties.map((property) => property.id),
      teamId: user.teamId,
    },
  });
  const related = await loadRelatedDocuments(
    ctx,
    relatedDocumentIds(stored, propertiesById)
  );
  const rollups = await loadRollupValues(ctx, properties, documents, stored);
  const formulas = await loadFormulaValues(
    ctx,
    properties,
    documents,
    [...stored, ...rollups],
    related
  );

  const userIds = new Set<string>();
  for (const item of stored) {
    if (
      propertiesById.get(item.propertyId)?.type === DatabasePropertyType.Person
    ) {
      (item.valueIds ?? []).forEach((id) => userIds.add(id));
    }
  }
  for (const document of documents) {
    userIds.add(document.createdById);
    if (document.lastModifiedById) {
      userIds.add(document.lastModifiedById);
    }
  }
  // Relations are named from the documents loaded above, which the user can
  // read, so no documents are looked up here.
  const { users } = await loadCsvLookups(ctx, userIds, new Set(), new Set());
  const titles = new Map(related.map((item) => [item.id, item.title]));
  const lookups: DatabaseCsvLookups = {
    users,
    documents: Object.fromEntries(titles),
  };

  const key = (documentId: string, propertyId: string) =>
    `${documentId}:${propertyId}`;
  const storedByKey = new Map(
    stored.map((item) => [key(item.documentId, item.propertyId), item])
  );
  const rollupByKey = new Map(
    rollups.map((item) => [key(item.documentId, item.propertyId), item.value])
  );
  const formulaByKey = new Map(
    formulas.map((item) => [key(item.documentId, item.propertyId), item.value])
  );

  return documents.map((document) => {
    const values: Record<string, unknown> = {};
    for (const property of properties) {
      const item = storedByKey.get(key(document.id, property.id));
      const value = item?.value;

      switch (property.type) {
        case DatabasePropertyType.Rollup:
          values[property.name] =
            DatabaseRollupHelper.formatText(
              rollupByKey.get(key(document.id, property.id)) ?? null
            ) || null;
          break;
        case DatabasePropertyType.Formula:
          values[property.name] =
            formatFormulaValue(
              formulaByKey.get(key(document.id, property.id)),
              property
            ) || null;
          break;
        case DatabasePropertyType.CreatedTime:
          values[property.name] = document.createdAt;
          break;
        case DatabasePropertyType.UpdatedTime:
          values[property.name] = document.updatedAt;
          break;
        case DatabasePropertyType.CreatedBy:
          values[property.name] = users?.[document.createdById]?.name ?? null;
          break;
        case DatabasePropertyType.UpdatedBy:
          values[property.name] =
            users?.[document.lastModifiedById]?.name ?? null;
          break;
        case DatabasePropertyType.Relation:
          values[property.name] = (item?.valueIds ?? [])
            .filter((id) => titles.has(id))
            .map((id) => ({ id, title: titles.get(id) }));
          break;
        case DatabasePropertyType.Checkbox:
          values[property.name] = value === true;
          break;
        case DatabasePropertyType.Number:
          values[property.name] = typeof value === "number" ? value : null;
          break;
        default:
          values[property.name] =
            formatCsvValue(property, value, lookups) || null;
      }
    }

    return pathToUrl(user.team, {
      id: document.id,
      title: document.title,
      url: document.path,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
      properties: values,
    }) as PresentedRow;
  });
}

/**
 * Converts values as a tool receives them, by property name and in text, to
 * the values that are stored, by property id.
 *
 * @param ctx the context with the user who writes.
 * @param properties the properties of the collection.
 * @param input the values by property name or id.
 * @returns the values by property id, null for a value to clear.
 * @throws ValidationError if a property does not exist, cannot be set, or a
 * value cannot be read as its type.
 */
async function parseValues(
  ctx: Context,
  properties: DatabaseProperty[],
  input: Record<string, z.infer<typeof inputValue>>
): Promise<Record<string, unknown>> {
  const entries = Object.entries(input).map(
    ([key, raw]) => [findProperty(properties, key), raw] as const
  );

  let lookups: DatabaseCsvLookups = {};
  if (
    entries.some(([property]) => property.type === DatabasePropertyType.Person)
  ) {
    const users = await User.findAll({
      attributes: ["id", "name", "email"],
      where: { teamId: ctx.auth.user.teamId },
      limit: maxUsersForNames,
    });
    lookups = {
      users: Object.fromEntries(
        users.map((item) => [item.id, { name: item.name, email: item.email }])
      ),
    };
  }

  const values: Record<string, unknown> = {};
  for (const [property, raw] of entries) {
    if (
      DatabasePropertyHelper.isComputed(property.type) ||
      property.type === DatabasePropertyType.File
    ) {
      throw ValidationError(
        `Property "${property.name}" (${property.type}) cannot be set`
      );
    }
    if (raw === null || raw === "" || (Array.isArray(raw) && !raw.length)) {
      values[property.id] = null;
      continue;
    }

    if (property.type === DatabasePropertyType.Relation) {
      const ids = (Array.isArray(raw) ? raw : String(raw).split(","))
        .map((id) => id.trim())
        .filter(Boolean);
      const invalid = ids.find((id) => !uuidPattern.test(id));
      if (invalid) {
        throw ValidationError(
          `Property "${property.name}" takes document ids, "${invalid}" is not one`
        );
      }
      values[property.id] = ids;
      continue;
    }
    if (property.type === DatabasePropertyType.Checkbox && raw === true) {
      values[property.id] = true;
      continue;
    }
    if (property.type === DatabasePropertyType.Checkbox && raw === false) {
      values[property.id] = false;
      continue;
    }

    // People that are given by id are stored as they are.
    if (
      property.type === DatabasePropertyType.Person &&
      Array.isArray(raw) &&
      raw.every((id) => uuidPattern.test(id))
    ) {
      values[property.id] = raw;
      continue;
    }

    const text = Array.isArray(raw) ? raw.join(", ") : String(raw);
    const parsed = parseCsvValue(property, text, lookups);
    if (parsed.newChoices?.length) {
      throw ValidationError(
        `Property "${property.name}" has no choice ${parsed.newChoices
          .map((name) => `"${name}"`)
          .join(", ")}. Choices: ${(property.options?.choices ?? [])
          .map((choice) => choice.name)
          .join(", ")}`
      );
    }
    if (parsed.value === undefined) {
      throw ValidationError(
        `"${text}" is not a valid value for the ${property.type} property "${property.name}"`
      );
    }
    values[property.id] = parsed.value;
  }
  return values;
}

type FilterInput = {
  property: string;
  operator: DatabaseFilterOperator;
  value?: string | number | boolean;
  valueEnd?: string;
};

/**
 * Converts the filters of a tool call, which name properties and choices, to
 * the filters rows are queried with.
 *
 * @param properties the properties of the collection.
 * @param filters the filters as the tool received them.
 * @returns the filters by property id or document field.
 */
function toFilters(
  properties: DatabaseProperty[],
  filters: FilterInput[]
): DatabaseFilterItem[] {
  return filters.map((filter) => {
    const value =
      filter.operator === DatabaseFilterOperator.Within
        ? { start: String(filter.value ?? ""), end: filter.valueEnd ?? "" }
        : filter.value;

    if (rowFields.has(filter.property)) {
      return {
        field: filter.property as DatabaseRowField,
        operator: filter.operator,
        value,
      };
    }

    const property = findProperty(properties, filter.property);
    const isChoice =
      property.type === DatabasePropertyType.Select ||
      property.type === DatabasePropertyType.Status ||
      property.type === DatabasePropertyType.MultiSelect;
    if (isChoice && typeof value === "string" && value) {
      const name = value.trim().toLowerCase();
      const choice = (property.options?.choices ?? []).find(
        (item) => item.id === value || item.name.trim().toLowerCase() === name
      );
      if (!choice) {
        throw ValidationError(
          `Property "${property.name}" has no choice "${value}"`
        );
      }
      return {
        propertyId: property.id,
        operator: filter.operator,
        value: choice.id,
      };
    }
    return { propertyId: property.id, operator: filter.operator, value };
  });
}

/**
 * Converts the sorts of a tool call, which name properties, to the sorts rows
 * are queried with.
 *
 * @param properties the properties of the collection.
 * @param sorts the sorts as the tool received them.
 * @returns the sorts by property id or document field.
 */
function toSorts(
  properties: DatabaseProperty[],
  sorts: { property: string; direction: "asc" | "desc" }[]
): DatabaseSort[] {
  return sorts.map((sort) =>
    rowFields.has(sort.property)
      ? {
          field: sort.property as DatabaseRowField,
          direction: sort.direction,
        }
      : {
          propertyId: findProperty(properties, sort.property).id,
          direction: sort.direction,
        }
  );
}

/**
 * Registers the MCP tools of databases on the given server, filtered by the
 * OAuth scopes granted to the current token. Rows are documents, so reading
 * rows needs the scope to read documents and writing them the scope to
 * create or update documents.
 *
 * @param server the MCP server instance to register on.
 * @param scopes the OAuth scopes granted to the access token.
 */
export function databaseTools(server: McpServer, scopes: string[]) {
  if (AuthenticationHelper.canAccess("documents.list", scopes)) {
    server.registerTool(
      "list_database_properties",
      {
        title: "List database properties",
        description:
          "Lists the properties (columns) and the views of the database of a collection. Every collection can be used as a database, where each document is a row. Call this before reading or writing rows to learn the property names, their types and the choices of select properties.",
        annotations: {
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          readOnlyHint: true,
        },
        inputSchema: z.object({
          collectionId: z.string().describe("The id of the collection."),
        }),
      },
      withTracing(
        "list_database_properties",
        async ({ collectionId }, extra) => {
          try {
            const user = getActorFromContext(extra);
            const collection = await Collection.findByPk(collectionId, {
              userId: user.id,
            });
            authorize(user, "read", collection);

            const [{ properties }, views] = await Promise.all([
              loadRowsContext(collection),
              DatabaseView.findAll({
                where: { collectionId: collection.id },
                order: [["createdAt", "ASC"]],
              }),
            ]);

            return success({
              collectionId: collection.id,
              name: collection.name,
              properties: properties.map(presentProperty),
              views: views.map((view) => ({
                id: view.id,
                name: view.name,
                type: view.type,
              })),
            });
          } catch (message) {
            return error(message);
          }
        }
      )
    );

    server.registerTool(
      "query_database_rows",
      {
        title: "Query database rows",
        description:
          'Lists the rows of the database of a collection with their property values, optionally filtered and sorted. Values are returned by property name, as they are shown: names of choices and people, and related rows with their id and title. Pass viewId to use the filters and sorts saved on a view. Filters given here replace those of the view. Properties are named by name or id; the document fields "title", "createdAt", "updatedAt" and "createdById" can be used as well.',
        annotations: {
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          readOnlyHint: true,
        },
        inputSchema: z.object({
          collectionId: z.string().describe("The id of the collection."),
          viewId: optionalString().describe(
            "The id of a view whose saved filters and sorts are applied."
          ),
          filters: z
            .array(
              z.object({
                property: z
                  .string()
                  .max(200)
                  .describe("The name or id of the property, or a field."),
                operator: z
                  .enum(DatabaseFilterOperator)
                  .describe(
                    "is, is_not, contains, is_empty, is_not_empty, gt, lt (numbers), before, after, within (dates)."
                  ),
                value: z
                  .union([
                    z.string().max(DatabaseValidation.maxTextLength),
                    z.number(),
                    z.boolean(),
                  ])
                  .optional()
                  .describe(
                    'The value to compare with: the name of a choice for select properties, "YYYY-MM-DD" for dates, a user id for people, a document id for relations. Not used by is_empty and is_not_empty.'
                  ),
                valueEnd: optionalString().describe(
                  'The last day "YYYY-MM-DD" of the period, for the within operator, where value is the first day.'
                ),
              })
            )
            .max(DatabaseValidation.maxConditions)
            .optional()
            .describe("The conditions rows must match."),
          filterOperator: z
            .enum(["and", "or"])
            .optional()
            .describe(
              "Whether rows must match all filters (and, the default) or any (or)."
            ),
          sorts: z
            .array(
              z.object({
                property: z
                  .string()
                  .max(200)
                  .describe("The name or id of the property, or a field."),
                direction: z.enum(["asc", "desc"]),
              })
            )
            .max(DatabaseValidation.maxConditions)
            .optional()
            .describe("The order of the rows."),
          offset: z.coerce
            .number()
            .int()
            .min(0)
            .optional()
            .describe("The pagination offset. Defaults to 0."),
          limit: z.coerce
            .number()
            .int()
            .min(1)
            .max(100)
            .optional()
            .describe(
              "The maximum number of rows to return. Defaults to 25, max 100."
            ),
        }),
      },
      withTracing("query_database_rows", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const ctx = buildAPIContext(extra);
          const collection = await Collection.findByPk(input.collectionId, {
            userId: user.id,
          });
          authorize(user, "readDocument", collection);

          const context = await loadRowsContext(collection, input.viewId);
          const { properties, propertiesById, view } = context;

          const where = buildRowsWhere(
            collection,
            {
              filters: input.filters
                ? toFilters(properties, input.filters)
                : undefined,
              filterOperator: input.filterOperator,
            },
            context
          );
          const sorts = input.sorts
            ? toSorts(properties, input.sorts)
            : (view?.config.sorts ?? []).filter(
                (item) =>
                  !item.propertyId || propertiesById.has(item.propertyId)
              );
          const offset = input.offset ?? 0;
          const limit = input.limit ?? 25;

          const [documents, total] = await Promise.all([
            Document.findAllWithCtx(ctx, {
              includeDrafts: true,
              where,
              order: buildOrder(sorts, propertiesById),
              offset,
              limit,
            }),
            Document.countWithCtx(ctx, { includeDrafts: true, where }),
          ]);

          return success({
            total,
            offset,
            limit,
            rows: await presentRows(ctx, properties, documents),
          });
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (AuthenticationHelper.canAccess("documents.info", scopes)) {
    server.registerTool(
      "get_database_row",
      {
        title: "Get database row",
        description:
          'Reads the property values of one row of a database, which is a document in a collection. Values are returned by property name, as they are shown. Use the "fetch" tool to read the content of the document.',
        annotations: {
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          readOnlyHint: true,
        },
        inputSchema: z.object({
          documentId: z
            .string()
            .describe("The id of the document that is the row."),
        }),
      },
      withTracing("get_database_row", async ({ documentId }, extra) => {
        try {
          const user = getActorFromContext(extra);
          const ctx = buildAPIContext(extra);
          const document = await Document.findByPk(documentId, {
            userId: user.id,
          });
          authorize(user, "read", document);

          const collection = document.collectionId
            ? await Collection.findByPk(document.collectionId, {
                userId: user.id,
              })
            : null;
          if (!collection) {
            throw ValidationError("The document is not in a collection");
          }

          const { properties } = await loadRowsContext(collection);
          const [row] = await presentRows(ctx, properties, [document]);
          return success({ collectionId: collection.id, ...row });
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (AuthenticationHelper.canAccess("documents.create", scopes)) {
    server.registerTool(
      "create_database_row",
      {
        title: "Create database row",
        description:
          'Creates a row in the database of a collection: a published document with property values. Use "list_database_properties" first to learn the property names and choices. Use "update_document" afterwards to write content into the row.',
        annotations: {
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
          readOnlyHint: false,
        },
        inputSchema: z.object({
          collectionId: z.string().describe("The id of the collection."),
          title: z
            .string()
            .max(DatabaseValidation.maxTextLength)
            .optional()
            .describe("The title of the row."),
          values: valuesSchema.optional(),
          parentDocumentId: optionalString().describe(
            "The id of a row of the same collection to create this row under, as a sub-item."
          ),
        }),
      },
      withTracing("create_database_row", async (input, extra) => {
        try {
          const ctx = buildAPIContext(extra);
          const created = await sequelize.transaction(async (transaction) => {
            ctx.transaction = transaction;

            const { collection } = await authorizeDocumentCreate(ctx, {
              collectionId: input.collectionId,
              parentDocumentId: input.parentDocumentId,
            });
            if (!collection || collection.id !== input.collectionId) {
              throw ValidationError(
                "parentDocumentId must be in the collection"
              );
            }

            const { properties } = await loadRowsContext(collection);
            const { document } = await rowCreator(ctx, {
              collection,
              title: input.title,
              parentDocumentId: input.parentDocumentId,
              values: await parseValues(ctx, properties, input.values ?? {}),
            });
            return { collection, document };
          });

          // Read with a context that is not bound to the finished transaction.
          const { properties } = await loadRowsContext(created.collection);
          const [row] = await presentRows(buildAPIContext(extra), properties, [
            created.document,
          ]);
          return success({ collectionId: created.collection.id, ...row });
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (AuthenticationHelper.canAccess("documents.update", scopes)) {
    server.registerTool(
      "update_database_row",
      {
        title: "Update database row",
        description:
          'Sets property values of a row of a database, which is a document in a collection. Only the properties given are changed, null clears a value. Use "update_document" to change the title or the content.',
        annotations: {
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
          readOnlyHint: false,
        },
        inputSchema: z.object({
          documentId: z
            .string()
            .describe("The id of the document that is the row."),
          values: valuesSchema,
        }),
      },
      withTracing("update_database_row", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const ctx = buildAPIContext(extra);
          const document = await Document.findByPk(input.documentId, {
            userId: user.id,
          });
          authorize(user, "update", document);

          const collection = document.collectionId
            ? await Collection.findByPk(document.collectionId, {
                userId: user.id,
              })
            : null;
          if (!collection) {
            throw ValidationError("The document is not in a collection");
          }

          const { properties } = await loadRowsContext(collection);
          const values = await parseValues(ctx, properties, input.values);
          await sequelize.transaction(async (transaction) => {
            ctx.transaction = transaction;
            await propertyValuesWriter(ctx, { document, values });
          });

          // Read with a context that is not bound to the finished transaction.
          const [row] = await presentRows(buildAPIContext(extra), properties, [
            document,
          ]);
          return success({ collectionId: collection.id, ...row });
        } catch (message) {
          return error(message);
        }
      })
    );
  }
}
