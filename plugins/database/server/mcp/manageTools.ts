import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import AuthenticationHelper from "@shared/helpers/AuthenticationHelper";
import {
  DatabaseCalculation,
  DatabasePropertyType,
  DatabaseViewType,
} from "@shared/types";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import { DocumentValidation } from "@shared/validations";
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
  DatabaseRowTemplate,
  DatabaseView,
  type Document,
  type DatabaseProperty,
} from "@server/models";
import { runDatabaseRoute } from "../api/database";
import * as T from "../api/schema";
import { skipMissingProperties } from "../helpers/rowQuery";
import {
  columnKey,
  describeProperty,
  indexAfter,
  loadDatabaseWithProperties,
  optionFields,
  presentTemplates,
  presentView,
  propertyRef,
  toOptions,
  toTemplateValues,
  toViewConfig,
  viewConfigFields,
  type PresentedTemplate,
  type PresentedView,
  type Properties,
} from "./convert";
import {
  filterOperatorSchema,
  filtersSchema,
  findProperty,
  searchQuerySchema,
  sortsSchema,
  toFilters,
  toSorts,
  valuesSchema,
} from "./tools";

const readOnly = {
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
  readOnlyHint: true,
};
const creates = {
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
  readOnlyHint: false,
};
const changes = {
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
  readOnlyHint: false,
};
const deletes = { ...changes, idempotentHint: false };

const databaseId = z
  .string()
  .describe("The id of the database, which is the id of its document.");

const nameSchema = z
  .string()
  .trim()
  .min(1)
  .max(DatabaseValidation.maxNameLength);

const templateFields = {
  title: z
    .string()
    .max(DatabaseValidation.maxTextLength)
    .nullable()
    .optional()
    .describe("The title new rows start with."),
  icon: z
    .string()
    .nullable()
    .optional()
    .describe("The icon of new rows, an emoji or a named icon."),
  values: valuesSchema
    .optional()
    .describe(
      "The property values new rows start with, by property name or id, in the same formats as the values of a row. Relation and file values cannot be preset. When updating, this replaces all values of the template."
    ),
  templateId: z
    .string()
    .nullable()
    .optional()
    .describe(
      'The id of a document template whose content new rows start with, see "list_templates". null removes it.'
    ),
  isDefault: z
    .boolean()
    .optional()
    .describe(
      "Whether the template is used when a row is created without choosing one. A database has at most one default."
    ),
};

/**
 * Tells the filters and sorts to send to a route: those of the tool call, or
 * those saved on the view it names.
 *
 * @param input the filters, sorts and view of the tool call.
 * @param database the document of the database.
 * @param properties the properties of the database.
 * @param propertiesById the same properties, by id.
 * @returns the filters and sorts by property id.
 */
async function rowsQuery(
  input: {
    viewId?: string;
    filters?: z.infer<typeof filtersSchema>;
    filterOperator?: "and" | "or";
    sorts?: z.infer<typeof sortsSchema>;
    query?: string;
  },
  database: Document,
  properties: DatabaseProperty[],
  propertiesById: Properties
) {
  const view = input.viewId
    ? await DatabaseView.findOne({
        where: { id: input.viewId, databaseId: database.id },
        rejectOnEmpty: true,
      })
    : undefined;

  return {
    filters: input.filters
      ? toFilters(properties, input.filters)
      : view?.config.filters
        ? skipMissingProperties(view.config.filters, propertiesById)
        : undefined,
    filterOperator: input.filterOperator ?? view?.config.filterOperator,
    query: input.query,
    sorts: input.sorts
      ? toSorts(properties, input.sorts)
      : view?.config.sorts?.filter(
          (sort) => !sort.propertyId || propertiesById.has(sort.propertyId)
        ),
  };
}

/**
 * Registers the MCP tools that find and create databases. A database is a
 * document in a collection, its rows are the documents nested under it.
 *
 * @param server the MCP server instance to register on.
 * @param can tells whether the token may call a route.
 */
function databaseTools(server: McpServer, can: (route: string) => boolean) {
  if (can("databases.list")) {
    server.registerTool(
      "list_databases",
      {
        title: "List databases",
        description:
          'Lists the databases the user can read: documents that hold rows as their sub-documents, with the properties and views managed by the database tools. The id of a database is the id of its document. Pass collectionId to list only the databases of one collection. Use "list_database_properties" to learn the properties of a database.',
        annotations: readOnly,
        inputSchema: z.object({
          collectionId: optionalString().describe(
            "The id of a collection to list the databases of."
          ),
        }),
      },
      withTracing("list_databases", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const res = await runDatabaseRoute<{
            data: Record<string, unknown>[];
          }>(buildAPIContext(extra), "databases.list", T.DatabasesListSchema, {
            collectionId: input.collectionId,
          });
          return success(res.data.map((item) => pathToUrl(user.team, item)));
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (can("databases.create")) {
    server.registerTool(
      "create_database",
      {
        title: "Create database",
        description:
          'Creates a database: a published document in a collection, which has no content of its own and shows its rows in views. Rows are created under it with "create_database_row". Nest it under another document with parentDocumentId, which must be in the same collection. The first view is a table unless viewType is given; a calendar or a timeline also gets a date property, and a board a status property.',
        annotations: creates,
        inputSchema: z.object({
          collectionId: z
            .string()
            .describe("The id of the collection to create the database in."),
          parentDocumentId: optionalString().describe(
            "The id of a document of the collection to nest the database under."
          ),
          title: z
            .string()
            .max(DocumentValidation.maxTitleLength)
            .optional()
            .describe("The title of the database."),
          viewType: z
            .enum(DatabaseViewType)
            .optional()
            .describe("The layout of the first view. Defaults to table."),
        }),
      },
      withTracing("create_database", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const res = await runDatabaseRoute<{
            data: { id: string; views: PresentedView[] };
          }>(
            buildAPIContext(extra),
            "databases.create",
            T.DatabasesCreateSchema,
            {
              collectionId: input.collectionId,
              parentDocumentId: input.parentDocumentId,
              title: input.title,
              viewType: input.viewType,
            }
          );

          const { database, properties, propertiesById } =
            await loadDatabaseWithProperties(
              buildAPIContext(extra),
              res.data.id
            );
          return success({
            ...pathToUrl(user.team, {
              id: database.id,
              collectionId: database.collectionId,
              parentDocumentId: database.parentDocumentId,
              title: database.title,
              url: database.path,
            }),
            properties: properties.map((property) =>
              describeProperty(property, properties)
            ),
            views: res.data.views.map((view) =>
              presentView(user, database, view, propertiesById)
            ),
          });
        } catch (message) {
          return error(message);
        }
      })
    );
  }
}

/**
 * Registers the MCP tools that manage the properties of databases. Each tool
 * runs the handler of the API route it stands for, so the same permissions
 * and validation apply.
 *
 * @param server the MCP server instance to register on.
 * @param can tells whether the token may call a route.
 */
function propertyTools(server: McpServer, can: (route: string) => boolean) {
  if (can("databaseProperties.list")) {
    server.registerTool(
      "list_database_properties",
      {
        title: "List database properties",
        description:
          "Lists the properties (columns) and the views of a database. A database is a document whose sub-documents are its rows. Call this before reading or writing rows to learn the property names, their types, the choices of select properties and the settings of relations, rollups and formulas.",
        annotations: readOnly,
        inputSchema: z.object({ databaseId }),
      },
      withTracing("list_database_properties", async (input, extra) => {
        try {
          const { database, properties } = await loadDatabaseWithProperties(
            buildAPIContext(extra),
            input.databaseId
          );
          const views = await DatabaseView.findAll({
            where: { databaseId: database.id },
            order: [["createdAt", "ASC"]],
          });

          return success({
            databaseId: database.id,
            name: database.title,
            properties: properties.map((property) =>
              describeProperty(property, properties)
            ),
            views: views.map((view) => ({
              id: view.id,
              name: view.name,
              type: view.type,
            })),
          });
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (can("databaseProperties.create")) {
    server.registerTool(
      "create_database_property",
      {
        title: "Create database property",
        description:
          "Adds a property (column) to a database. Types: text, number, select, multi_select, status, date, person, checkbox, url, email, phone, file, relation, rollup, formula, button, unique_id, created_time, created_by, updated_time, updated_by. A relation refers to rows of the same database unless relationDatabaseId names another. A rollup reads a property of the rows a relation refers to. A formula calculates from other properties. A button holds no value, it runs its actions on the row it is clicked on.",
        annotations: creates,
        inputSchema: z.object({
          databaseId,
          name: nameSchema.describe(
            "The name of the property, unique in the database."
          ),
          type: z.enum(DatabasePropertyType),
          ...optionFields,
          relationDatabaseId: optionalString().describe(
            "For a relation: the id of the database whose rows are related. Defaults to this database."
          ),
          twoWayName: optionalString().describe(
            "For a relation to another database: also creates the paired relation property with this name in that database, kept in step with this one."
          ),
        }),
      },
      withTracing("create_database_property", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const { database, properties } = await loadDatabaseWithProperties(
            buildAPIContext(extra),
            input.databaseId
          );
          const options = await toOptions(user, properties, input);

          const res = await runDatabaseRoute<{
            data: { id: string };
            relatedProperty?: { id: string };
          }>(
            buildAPIContext(extra),
            "databaseProperties.create",
            T.DatabasePropertiesCreateSchema,
            {
              databaseId: database.id,
              name: input.name,
              type: input.type,
              options:
                options || input.relationDatabaseId
                  ? {
                      ...options,
                      relationDatabaseId: input.relationDatabaseId,
                    }
                  : undefined,
              twoWay: input.twoWayName ? { name: input.twoWayName } : undefined,
            }
          );

          const after = await loadDatabaseWithProperties(
            buildAPIContext(extra),
            database.id
          );
          return success({
            databaseId: database.id,
            ...describeProperty(
              findProperty(after.properties, res.data.id),
              after.properties
            ),
            ...(res.relatedProperty && {
              pairedPropertyId: res.relatedProperty.id,
            }),
          });
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (can("databaseProperties.update")) {
    server.registerTool(
      "update_database_property",
      {
        title: "Update database property",
        description:
          "Renames a property of a database or changes the settings of its type. Only the settings given are changed. The type of a property and the database of a relation cannot be changed.",
        annotations: changes,
        inputSchema: z.object({
          databaseId,
          property: propertyRef.describe("The name or id of the property."),
          name: nameSchema.optional().describe("The new name of the property."),
          after: propertyRef
            .nullable()
            .optional()
            .describe(
              "Moves the property right after this property, by name or id, in the order of the columns. null moves it first."
            ),
          ...optionFields,
        }),
      },
      withTracing("update_database_property", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const { database, properties } = await loadDatabaseWithProperties(
            buildAPIContext(extra),
            input.databaseId
          );
          const property = findProperty(properties, input.property);

          await runDatabaseRoute(
            buildAPIContext(extra),
            "databaseProperties.update",
            T.DatabasePropertiesUpdateSchema,
            {
              id: property.id,
              name: input.name,
              index:
                input.after === undefined
                  ? undefined
                  : indexAfter(
                      properties,
                      property.id,
                      input.after === null
                        ? null
                        : findProperty(properties, input.after).id
                    ),
              options: await toOptions(
                user,
                properties,
                input,
                property.options ?? {}
              ),
            }
          );

          const after = await loadDatabaseWithProperties(
            buildAPIContext(extra),
            database.id
          );
          return success({
            databaseId: database.id,
            ...describeProperty(
              findProperty(after.properties, property.id),
              after.properties
            ),
          });
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (can("databaseProperties.delete")) {
    server.registerTool(
      "delete_database_property",
      {
        title: "Delete database property",
        description:
          "Deletes a property of a database together with the values every row holds for it. The paired property of a two-way relation is deleted as well. This cannot be undone.",
        annotations: deletes,
        inputSchema: z.object({
          databaseId,
          property: propertyRef.describe("The name or id of the property."),
        }),
      },
      withTracing("delete_database_property", async (input, extra) => {
        try {
          const { properties } = await loadDatabaseWithProperties(
            buildAPIContext(extra),
            input.databaseId
          );
          const property = findProperty(properties, input.property);
          await runDatabaseRoute(
            buildAPIContext(extra),
            "databaseProperties.delete",
            T.DatabasePropertiesDeleteSchema,
            { id: property.id }
          );
          return success({ success: true, id: property.id });
        } catch (message) {
          return error(message);
        }
      })
    );
  }
}

/**
 * Registers the MCP tools that manage the views of databases.
 *
 * @param server the MCP server instance to register on.
 * @param can tells whether the token may call a route.
 */
function viewTools(server: McpServer, can: (route: string) => boolean) {
  if (can("databaseViews.list")) {
    server.registerTool(
      "list_database_views",
      {
        title: "List database views",
        description:
          "Lists the views of a database with their settings: the layout (table, board, calendar, timeline, list or gallery), saved filters and sorts, grouping and shown properties. The url of a view opens it. To show a view inside a document, write its url alone in a paragraph of the document content: it is stored as an embed of the view. A view marked linked belongs to such an embed and is not shown among the tabs of the database.",
        annotations: readOnly,
        inputSchema: z.object({ databaseId }),
      },
      withTracing("list_database_views", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const { database, propertiesById } = await loadDatabaseWithProperties(
            buildAPIContext(extra),
            input.databaseId
          );
          const res = await runDatabaseRoute<{ data: PresentedView[] }>(
            buildAPIContext(extra),
            "databaseViews.list",
            T.DatabaseViewsListSchema,
            { databaseId: database.id }
          );
          return success(
            res.data.map((view) =>
              presentView(user, database, view, propertiesById)
            )
          );
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (can("databaseViews.create")) {
    server.registerTool(
      "create_database_view",
      {
        title: "Create database view",
        description:
          "Adds a view to a database. A board needs groupBy with a select, status or person property. A calendar and a timeline need dateProperty. A chart groups and counts rows by the chart settings, a form creates rows from the answers to its questions.",
        annotations: creates,
        inputSchema: z.object({
          databaseId,
          name: nameSchema.describe("The name of the view."),
          type: z.enum(DatabaseViewType),
          ...viewConfigFields,
        }),
      },
      withTracing("create_database_view", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const { database, properties, propertiesById } =
            await loadDatabaseWithProperties(
              buildAPIContext(extra),
              input.databaseId
            );
          const res = await runDatabaseRoute<{ data: PresentedView }>(
            buildAPIContext(extra),
            "databaseViews.create",
            T.DatabaseViewsCreateSchema,
            {
              databaseId: database.id,
              name: input.name,
              type: input.type,
              config: toViewConfig(properties, input),
            }
          );
          return success(presentView(user, database, res.data, propertiesById));
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (can("databaseViews.update")) {
    server.registerTool(
      "update_database_view",
      {
        title: "Update database view",
        description:
          "Renames a view of a database or changes its settings. Only the settings given are changed; filters, sorts, visibleProperties, calculations and colorRules each replace the current list when given.",
        annotations: changes,
        inputSchema: z.object({
          databaseId,
          viewId: z.string().describe("The id of the view."),
          name: nameSchema.optional().describe("The new name of the view."),
          afterViewId: z
            .string()
            .nullable()
            .optional()
            .describe(
              "Moves the view right after the view with this id in the order of the tabs. null moves it first."
            ),
          ...viewConfigFields,
        }),
      },
      withTracing("update_database_view", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const { database, properties, propertiesById } =
            await loadDatabaseWithProperties(
              buildAPIContext(extra),
              input.databaseId
            );
          const view = await DatabaseView.findOne({
            where: { id: input.viewId, databaseId: database.id },
            rejectOnEmpty: true,
          });
          const res = await runDatabaseRoute<{ data: PresentedView }>(
            buildAPIContext(extra),
            "databaseViews.update",
            T.DatabaseViewsUpdateSchema,
            {
              id: view.id,
              name: input.name,
              index:
                input.afterViewId === undefined
                  ? undefined
                  : indexAfter(
                      (
                        await runDatabaseRoute<{ data: PresentedView[] }>(
                          buildAPIContext(extra),
                          "databaseViews.list",
                          T.DatabaseViewsListSchema,
                          { databaseId: database.id }
                        )
                      ).data,
                      view.id,
                      input.afterViewId
                    ),
              config: toViewConfig(properties, input, view.config ?? {}),
            }
          );
          return success(presentView(user, database, res.data, propertiesById));
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (can("databaseViews.delete")) {
    server.registerTool(
      "delete_database_view",
      {
        title: "Delete database view",
        description:
          "Deletes a view of a database. The rows and properties are not affected. This cannot be undone.",
        annotations: deletes,
        inputSchema: z.object({
          databaseId,
          viewId: z.string().describe("The id of the view."),
        }),
      },
      withTracing("delete_database_view", async (input, extra) => {
        try {
          const { database } = await loadDatabaseWithProperties(
            buildAPIContext(extra),
            input.databaseId
          );
          const view = await DatabaseView.findOne({
            where: { id: input.viewId, databaseId: database.id },
            rejectOnEmpty: true,
          });
          await runDatabaseRoute(
            buildAPIContext(extra),
            "databaseViews.delete",
            T.DatabaseViewsDeleteSchema,
            { id: view.id }
          );
          return success({ success: true, id: view.id });
        } catch (message) {
          return error(message);
        }
      })
    );
  }
}

/**
 * Registers the MCP tools that manage the row templates of databases.
 *
 * @param server the MCP server instance to register on.
 * @param can tells whether the token may call a route.
 */
function rowTemplateTools(server: McpServer, can: (route: string) => boolean) {
  if (can("databaseRowTemplates.list")) {
    server.registerTool(
      "list_database_row_templates",
      {
        title: "List database row templates",
        description:
          'Lists the row templates of a database. A row template presets the title, icon, property values and content of new rows; pass its id as rowTemplateId to "create_database_row".',
        annotations: readOnly,
        inputSchema: z.object({ databaseId }),
      },
      withTracing("list_database_row_templates", async (input, extra) => {
        try {
          const ctx = buildAPIContext(extra);
          const { database, properties } = await loadDatabaseWithProperties(
            buildAPIContext(extra),
            input.databaseId
          );
          const res = await runDatabaseRoute<{ data: PresentedTemplate[] }>(
            ctx,
            "databaseRowTemplates.list",
            T.DatabaseRowTemplatesListSchema,
            { databaseId: database.id }
          );
          return success(await presentTemplates(ctx, res.data, properties));
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (can("databaseRowTemplates.create")) {
    server.registerTool(
      "create_database_row_template",
      {
        title: "Create database row template",
        description: "Adds a row template to a database.",
        annotations: creates,
        inputSchema: z.object({
          databaseId,
          name: nameSchema.describe("The name of the template."),
          ...templateFields,
        }),
      },
      withTracing("create_database_row_template", async (input, extra) => {
        try {
          const ctx = buildAPIContext(extra);
          const { database, properties } = await loadDatabaseWithProperties(
            buildAPIContext(extra),
            input.databaseId
          );
          const res = await runDatabaseRoute<{ data: PresentedTemplate }>(
            ctx,
            "databaseRowTemplates.create",
            T.DatabaseRowTemplatesCreateSchema,
            {
              databaseId: database.id,
              name: input.name,
              title: input.title,
              icon: input.icon,
              values: input.values
                ? await toTemplateValues(ctx, properties, input.values)
                : undefined,
              templateId: input.templateId || undefined,
              isDefault: input.isDefault,
            }
          );
          const [template] = await presentTemplates(
            ctx,
            [res.data],
            properties
          );
          return success(template);
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (can("databaseRowTemplates.update")) {
    server.registerTool(
      "update_database_row_template",
      {
        title: "Update database row template",
        description:
          "Changes a row template of a database. Only the fields given are changed. Rows that were created from the template are not affected.",
        annotations: changes,
        inputSchema: z.object({
          databaseId,
          rowTemplateId: z.string().describe("The id of the row template."),
          name: nameSchema.optional().describe("The new name of the template."),
          afterRowTemplateId: z
            .string()
            .nullable()
            .optional()
            .describe(
              "Moves the template right after the template with this id in the list. null moves it first."
            ),
          ...templateFields,
        }),
      },
      withTracing("update_database_row_template", async (input, extra) => {
        try {
          const ctx = buildAPIContext(extra);
          const { database, properties } = await loadDatabaseWithProperties(
            buildAPIContext(extra),
            input.databaseId
          );
          const existing = await DatabaseRowTemplate.findOne({
            where: { id: input.rowTemplateId, databaseId: database.id },
            rejectOnEmpty: true,
          });
          const res = await runDatabaseRoute<{ data: PresentedTemplate }>(
            ctx,
            "databaseRowTemplates.update",
            T.DatabaseRowTemplatesUpdateSchema,
            {
              id: existing.id,
              name: input.name,
              index:
                input.afterRowTemplateId === undefined
                  ? undefined
                  : indexAfter(
                      (
                        await runDatabaseRoute<{ data: PresentedTemplate[] }>(
                          buildAPIContext(extra),
                          "databaseRowTemplates.list",
                          T.DatabaseRowTemplatesListSchema,
                          { databaseId: database.id }
                        )
                      ).data,
                      existing.id,
                      input.afterRowTemplateId
                    ),
              title: input.title,
              icon: input.icon,
              values: input.values
                ? await toTemplateValues(ctx, properties, input.values)
                : undefined,
              templateId: input.templateId === "" ? null : input.templateId,
              isDefault: input.isDefault,
            }
          );
          const [template] = await presentTemplates(
            ctx,
            [res.data],
            properties
          );
          return success(template);
        } catch (message) {
          return error(message);
        }
      })
    );
  }

  if (can("databaseRowTemplates.delete")) {
    server.registerTool(
      "delete_database_row_template",
      {
        title: "Delete database row template",
        description:
          "Deletes a row template of a database. Rows that were created from it are not affected. This cannot be undone.",
        annotations: deletes,
        inputSchema: z.object({
          databaseId,
          rowTemplateId: z.string().describe("The id of the row template."),
        }),
      },
      withTracing("delete_database_row_template", async (input, extra) => {
        try {
          const { database } = await loadDatabaseWithProperties(
            buildAPIContext(extra),
            input.databaseId
          );
          const existing = await DatabaseRowTemplate.findOne({
            where: { id: input.rowTemplateId, databaseId: database.id },
            rejectOnEmpty: true,
          });
          await runDatabaseRoute(
            buildAPIContext(extra),
            "databaseRowTemplates.delete",
            T.DatabaseRowTemplatesDeleteSchema,
            { id: existing.id }
          );
          return success({ success: true, id: existing.id });
        } catch (message) {
          return error(message);
        }
      })
    );
  }
}

/**
 * Registers the MCP tools that calculate over and export the rows of
 * databases.
 *
 * @param server the MCP server instance to register on.
 */
function reportTools(server: McpServer) {
  server.registerTool(
    "calculate_database_rows",
    {
      title: "Calculate over database rows",
      description:
        'Calculates over the rows of a database, like the footer of a table: a count, sum, average, median, minimum, maximum, range, or a share of empty or checked values, per property. Rows can be narrowed with filters or a view. Which calculations apply depends on the property type; "count_all" with "title" counts the rows.',
      annotations: readOnly,
      inputSchema: z.object({
        databaseId,
        viewId: optionalString().describe(
          "The id of a view whose saved filters are applied."
        ),
        filters: filtersSchema.optional(),
        filterOperator: filterOperatorSchema.optional(),
        query: searchQuerySchema.optional(),
        calculations: z
          .record(z.string().max(200), z.enum(DatabaseCalculation))
          .describe(
            'The calculation to run for each property, by property name or id, or "title". For example { "Points": "sum", "title": "count_all" }.'
          ),
      }),
    },
    withTracing("calculate_database_rows", async (input, extra) => {
      try {
        const { database, properties, propertiesById } =
          await loadDatabaseWithProperties(
            buildAPIContext(extra),
            input.databaseId
          );
        const query = await rowsQuery(
          input,
          database,
          properties,
          propertiesById
        );
        const columns = Object.keys(input.calculations).map((name) => ({
          name,
          key: columnKey(properties, name),
        }));

        const res = await runDatabaseRoute<{
          data: Record<string, number | string | null>;
          truncated?: boolean;
        }>(
          buildAPIContext(extra),
          "databaseRows.calculate",
          T.DatabaseRowsCalculateSchema,
          {
            databaseId: database.id,
            filters: query.filters,
            filterOperator: query.filterOperator,
            query: query.query,
            calculations: Object.fromEntries(
              columns.map(({ name, key }) => [key, input.calculations[name]])
            ),
          }
        );
        return success({
          results: Object.fromEntries(
            columns.map(({ name, key }) => [
              name,
              {
                calculation: input.calculations[name],
                value: res.data[key] ?? null,
              },
            ])
          ),
          truncated: res.truncated ?? false,
        });
      } catch (message) {
        return error(message);
      }
    })
  );

  server.registerTool(
    "export_database_rows",
    {
      title: "Export database rows as CSV",
      description:
        "Returns the rows of a database as CSV text, with the title in the first column and one column per property, values written as they are shown. Rows can be narrowed and ordered with filters and sorts or a view. For large databases the export is cut off, which truncated reports.",
      annotations: readOnly,
      inputSchema: z.object({
        databaseId,
        viewId: optionalString().describe(
          "The id of a view whose saved filters and sorts are applied."
        ),
        filters: filtersSchema.optional(),
        filterOperator: filterOperatorSchema.optional(),
        query: searchQuerySchema.optional(),
        sorts: sortsSchema.optional(),
        properties: z
          .array(propertyRef)
          .max(DatabaseValidation.maxProperties)
          .optional()
          .describe(
            "The properties to write as columns, in order. Defaults to all."
          ),
      }),
    },
    withTracing("export_database_rows", async (input, extra) => {
      try {
        const { database, properties, propertiesById } =
          await loadDatabaseWithProperties(
            buildAPIContext(extra),
            input.databaseId
          );
        const query = await rowsQuery(
          input,
          database,
          properties,
          propertiesById
        );
        const res = await runDatabaseRoute<{ data: unknown }>(
          buildAPIContext(extra),
          "databaseRows.export",
          T.DatabaseRowsExportSchema,
          {
            databaseId: database.id,
            ...query,
            propertyIds: input.properties?.map(
              (name) => findProperty(properties, name).id
            ),
          }
        );
        return success(res.data);
      } catch (message) {
        return error(message);
      }
    })
  );
}

/**
 * Registers the MCP tools that manage the structure of databases: properties,
 * views and row templates, and that calculate over and export rows, filtered
 * by the OAuth scopes granted to the current token.
 *
 * @param server the MCP server instance to register on.
 * @param scopes the OAuth scopes granted to the access token.
 */
export function databaseManageTools(server: McpServer, scopes: string[]) {
  const can = (route: string) => AuthenticationHelper.canAccess(route, scopes);

  databaseTools(server, can);
  propertyTools(server, can);
  viewTools(server, can);
  rowTemplateTools(server, can);
  if (can("documents.list")) {
    reportTools(server);
  }
}
