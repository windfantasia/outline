import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import AuthenticationHelper from "@shared/helpers/AuthenticationHelper";
import {
  DatabaseCalculation,
  DatabasePropertyType,
  DatabaseViewType,
} from "@shared/types";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import {
  buildAPIContext,
  error,
  getActorFromContext,
  optionalString,
  success,
  withTracing,
} from "@server/mcp/util";
import {
  DatabaseRowTemplate,
  DatabaseView,
  type Collection,
  type DatabaseProperty,
} from "@server/models";
import { runDatabaseRoute } from "../api/database";
import * as T from "../api/schema";
import { skipMissingProperties } from "../helpers/rowQuery";
import {
  columnKey,
  describeProperty,
  indexAfter,
  loadDatabase,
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

const collectionId = z.string().describe("The id of the collection.");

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
      "Whether the template is used when a row is created without choosing one. A collection has at most one default."
    ),
};

/**
 * Tells the filters and sorts to send to a route: those of the tool call, or
 * those saved on the view it names.
 *
 * @param input the filters, sorts and view of the tool call.
 * @param collection the collection.
 * @param properties the properties of the collection.
 * @param propertiesById the same properties, by id.
 * @returns the filters and sorts by property id.
 */
async function rowsQuery(
  input: {
    viewId?: string;
    filters?: z.infer<typeof filtersSchema>;
    filterOperator?: "and" | "or";
    sorts?: z.infer<typeof sortsSchema>;
  },
  collection: Collection,
  properties: DatabaseProperty[],
  propertiesById: Properties
) {
  const view = input.viewId
    ? await DatabaseView.findOne({
        where: { id: input.viewId, collectionId: collection.id },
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
    sorts: input.sorts
      ? toSorts(properties, input.sorts)
      : view?.config.sorts?.filter(
          (sort) => !sort.propertyId || propertiesById.has(sort.propertyId)
        ),
  };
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
          "Lists the properties (columns) and the views of the database of a collection. Every collection can be used as a database, where each document is a row. Call this before reading or writing rows to learn the property names, their types, the choices of select properties and the settings of relations, rollups and formulas.",
        annotations: readOnly,
        inputSchema: z.object({ collectionId }),
      },
      withTracing("list_database_properties", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const { collection, properties } = await loadDatabase(
            user,
            input.collectionId
          );
          const views = await DatabaseView.findAll({
            where: { collectionId: collection.id },
            order: [["createdAt", "ASC"]],
          });

          return success({
            collectionId: collection.id,
            name: collection.name,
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
          "Adds a property (column) to the database of a collection. Types: text, number, select, multi_select, status, date, person, checkbox, url, email, phone, file, relation, rollup, formula, unique_id, created_time, created_by, updated_time, updated_by. A relation refers to rows of the same collection unless relationCollectionId names another. A rollup reads a property of the rows a relation refers to. A formula calculates from other properties.",
        annotations: creates,
        inputSchema: z.object({
          collectionId,
          name: nameSchema.describe(
            "The name of the property, unique in the collection."
          ),
          type: z.enum(DatabasePropertyType),
          ...optionFields,
          relationCollectionId: optionalString().describe(
            "For a relation: the id of the collection whose rows are related. Defaults to this collection."
          ),
          twoWayName: optionalString().describe(
            "For a relation to another collection: also creates the paired relation property with this name in that collection, kept in step with this one."
          ),
        }),
      },
      withTracing("create_database_property", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const { collection, properties } = await loadDatabase(
            user,
            input.collectionId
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
              collectionId: collection.id,
              name: input.name,
              type: input.type,
              options:
                options || input.relationCollectionId
                  ? {
                      ...options,
                      relationCollectionId: input.relationCollectionId,
                    }
                  : undefined,
              twoWay: input.twoWayName ? { name: input.twoWayName } : undefined,
            }
          );

          const after = await loadDatabase(user, collection.id);
          return success({
            collectionId: collection.id,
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
          "Renames a property of a database or changes the settings of its type. Only the settings given are changed. The type of a property and the collection of a relation cannot be changed.",
        annotations: changes,
        inputSchema: z.object({
          collectionId,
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
          const { collection, properties } = await loadDatabase(
            user,
            input.collectionId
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

          const after = await loadDatabase(user, collection.id);
          return success({
            collectionId: collection.id,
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
          collectionId,
          property: propertyRef.describe("The name or id of the property."),
        }),
      },
      withTracing("delete_database_property", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const { properties } = await loadDatabase(user, input.collectionId);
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
          "Lists the views of the database of a collection with their settings: the layout (table, board, calendar, timeline, list or gallery), saved filters and sorts, grouping and shown properties. The url of a view opens it. To show a view inside a document, write its url alone in a paragraph of the document content: it is stored as an embed of the view.",
        annotations: readOnly,
        inputSchema: z.object({ collectionId }),
      },
      withTracing("list_database_views", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const { collection, propertiesById } = await loadDatabase(
            user,
            input.collectionId
          );
          const res = await runDatabaseRoute<{ data: PresentedView[] }>(
            buildAPIContext(extra),
            "databaseViews.list",
            T.DatabaseViewsListSchema,
            { collectionId: collection.id }
          );
          return success(
            res.data.map((view) =>
              presentView(user, collection, view, propertiesById)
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
          "Adds a view to the database of a collection. A board needs groupBy with a select, status or person property. A calendar and a timeline need dateProperty.",
        annotations: creates,
        inputSchema: z.object({
          collectionId,
          name: nameSchema.describe("The name of the view."),
          type: z.enum(DatabaseViewType),
          ...viewConfigFields,
        }),
      },
      withTracing("create_database_view", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const { collection, properties, propertiesById } = await loadDatabase(
            user,
            input.collectionId
          );
          const res = await runDatabaseRoute<{ data: PresentedView }>(
            buildAPIContext(extra),
            "databaseViews.create",
            T.DatabaseViewsCreateSchema,
            {
              collectionId: collection.id,
              name: input.name,
              type: input.type,
              config: toViewConfig(properties, input),
            }
          );
          return success(
            presentView(user, collection, res.data, propertiesById)
          );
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
          "Renames a view of a database or changes its settings. Only the settings given are changed; filters, sorts, visibleProperties and calculations each replace the current list when given.",
        annotations: changes,
        inputSchema: z.object({
          collectionId,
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
          const { collection, properties, propertiesById } = await loadDatabase(
            user,
            input.collectionId
          );
          const view = await DatabaseView.findOne({
            where: { id: input.viewId, collectionId: collection.id },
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
                          { collectionId: collection.id }
                        )
                      ).data,
                      view.id,
                      input.afterViewId
                    ),
              config: toViewConfig(properties, input, view.config ?? {}),
            }
          );
          return success(
            presentView(user, collection, res.data, propertiesById)
          );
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
          collectionId,
          viewId: z.string().describe("The id of the view."),
        }),
      },
      withTracing("delete_database_view", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const { collection } = await loadDatabase(user, input.collectionId);
          const view = await DatabaseView.findOne({
            where: { id: input.viewId, collectionId: collection.id },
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
          'Lists the row templates of the database of a collection. A row template presets the title, icon, property values and content of new rows; pass its id as rowTemplateId to "create_database_row".',
        annotations: readOnly,
        inputSchema: z.object({ collectionId }),
      },
      withTracing("list_database_row_templates", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const ctx = buildAPIContext(extra);
          const { collection, properties } = await loadDatabase(
            user,
            input.collectionId
          );
          const res = await runDatabaseRoute<{ data: PresentedTemplate[] }>(
            ctx,
            "databaseRowTemplates.list",
            T.DatabaseRowTemplatesListSchema,
            { collectionId: collection.id }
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
        description: "Adds a row template to the database of a collection.",
        annotations: creates,
        inputSchema: z.object({
          collectionId,
          name: nameSchema.describe("The name of the template."),
          ...templateFields,
        }),
      },
      withTracing("create_database_row_template", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const ctx = buildAPIContext(extra);
          const { collection, properties } = await loadDatabase(
            user,
            input.collectionId
          );
          const res = await runDatabaseRoute<{ data: PresentedTemplate }>(
            ctx,
            "databaseRowTemplates.create",
            T.DatabaseRowTemplatesCreateSchema,
            {
              collectionId: collection.id,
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
          collectionId,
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
          const user = getActorFromContext(extra);
          const ctx = buildAPIContext(extra);
          const { collection, properties } = await loadDatabase(
            user,
            input.collectionId
          );
          const existing = await DatabaseRowTemplate.findOne({
            where: { id: input.rowTemplateId, collectionId: collection.id },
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
                          { collectionId: collection.id }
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
          collectionId,
          rowTemplateId: z.string().describe("The id of the row template."),
        }),
      },
      withTracing("delete_database_row_template", async (input, extra) => {
        try {
          const user = getActorFromContext(extra);
          const { collection } = await loadDatabase(user, input.collectionId);
          const existing = await DatabaseRowTemplate.findOne({
            where: { id: input.rowTemplateId, collectionId: collection.id },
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
        collectionId,
        viewId: optionalString().describe(
          "The id of a view whose saved filters are applied."
        ),
        filters: filtersSchema.optional(),
        filterOperator: filterOperatorSchema.optional(),
        calculations: z
          .record(z.string().max(200), z.enum(DatabaseCalculation))
          .describe(
            'The calculation to run for each property, by property name or id, or "title". For example { "Points": "sum", "title": "count_all" }.'
          ),
      }),
    },
    withTracing("calculate_database_rows", async (input, extra) => {
      try {
        const user = getActorFromContext(extra);
        const { collection, properties, propertiesById } = await loadDatabase(
          user,
          input.collectionId
        );
        const query = await rowsQuery(
          input,
          collection,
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
            collectionId: collection.id,
            filters: query.filters,
            filterOperator: query.filterOperator,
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
        collectionId,
        viewId: optionalString().describe(
          "The id of a view whose saved filters and sorts are applied."
        ),
        filters: filtersSchema.optional(),
        filterOperator: filterOperatorSchema.optional(),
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
        const user = getActorFromContext(extra);
        const { collection, properties, propertiesById } = await loadDatabase(
          user,
          input.collectionId
        );
        const query = await rowsQuery(
          input,
          collection,
          properties,
          propertiesById
        );
        const res = await runDatabaseRoute<{ data: unknown }>(
          buildAPIContext(extra),
          "databaseRows.export",
          T.DatabaseRowsExportSchema,
          {
            collectionId: collection.id,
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

  propertyTools(server, can);
  viewTools(server, can);
  rowTemplateTools(server, can);
  if (can("documents.list")) {
    reportTools(server);
  }
}
