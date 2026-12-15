import { randomUUID } from "node:crypto";
import fractionalIndex from "fractional-index";
import { z } from "zod";
import {
  DatabaseCalculation,
  DatabasePropertyType,
  type DatabaseFilterItem,
  type DatabasePropertyOptions,
  type DatabaseViewConfig,
} from "@shared/types";
import { formatCsvValue } from "@shared/utils/DatabaseCsvHelper";
import {
  DatabasePropertyHelper,
  DatabaseValidation,
} from "@shared/utils/DatabasePropertyHelper";
import { toDisplayFormula, toStoredFormula } from "@shared/utils/formula";
import { ValidationError } from "@server/errors";
import { DatabaseProperty, type Document, type User } from "@server/models";
import type { Context } from "@server/types";
import { loadCsvLookups, loadRowsContext } from "../api/database";
import { loadDatabase } from "../helpers/databaseAccess";
import {
  filterOperatorSchema,
  filtersSchema,
  findProperty,
  parseValues,
  presentProperty,
  sortsSchema,
  toFilters,
  toSorts,
  type valuesSchema,
} from "./tools";

/** The name or id of a property, as tools take it. */
export const propertyRef = z.string().max(200);

/** The key that stands for the title of the row. */
export const titleKey = "title";

export type Properties = Map<string, DatabaseProperty>;

/**
 * Loads the document of a database the user can read together with its
 * properties.
 *
 * @param ctx the context with the acting user.
 * @param databaseId the id of the database, which is the id of its document.
 * @returns the document of the database and its properties, in order and by
 * id.
 * @throws NotFoundError if the document is not a database.
 */
export async function loadDatabaseWithProperties(
  ctx: Context,
  databaseId: string
) {
  const database = await loadDatabase(ctx, databaseId, "read");
  const { properties, propertiesById } = await loadRowsContext(database.id);
  return { database, properties, propertiesById };
}

/**
 * Tells the key a column is stored under: "title" for the title of the row,
 * otherwise the id of the property with the given name or id.
 *
 * @param properties the properties of the database.
 * @param key the name or id of the property, or "title".
 * @returns the key.
 */
export function columnKey(properties: DatabaseProperty[], key: string) {
  return properties.some((property) => property.id === key) ||
    key.trim().toLowerCase() !== titleKey
    ? findProperty(properties, key).id
    : titleKey;
}

/**
 * Tells the index that places an item right after another one of a list that
 * is ordered by index.
 *
 * @param items the items in order.
 * @param movingId the id of the item to place.
 * @param afterId the id of the item to place it after, null to place it first.
 * @returns the index to store on the item.
 * @throws ValidationError if the item to place it after is not in the list.
 */
export function indexAfter(
  items: { id: string; index?: string | null }[],
  movingId: string,
  afterId: string | null
): string {
  const others = items.filter((item) => item.id !== movingId);
  const position =
    afterId === null ? -1 : others.findIndex((item) => item.id === afterId);
  if (afterId !== null && position === -1) {
    throw ValidationError(`${afterId} is not in the list`);
  }
  return fractionalIndex(
    others[position]?.index ?? null,
    others[position + 1]?.index ?? null
  );
}

const nameOf = (properties: Properties, id: string | undefined) =>
  id === undefined ? undefined : (properties.get(id)?.name ?? id);

/**
 * Presents stored filters with the names of properties and choices.
 *
 * @param items the stored filters.
 * @param properties the properties of the database, by id.
 * @returns the filters in the shape tools take them in.
 */
function fromFilters(
  items: DatabaseFilterItem[],
  properties: Properties
): unknown[] {
  return items.map((item) => {
    if (DatabasePropertyHelper.isFilterGroup(item)) {
      return {
        operator: item.operator,
        filters: fromFilters(item.filters, properties),
      };
    }
    const property = item.propertyId
      ? properties.get(item.propertyId)
      : undefined;
    const target = item.field ?? property?.name ?? item.propertyId;
    if (typeof item.value === "object" && item.value !== null) {
      return {
        property: target,
        operator: item.operator,
        value: item.value.start,
        valueEnd: item.value.end,
      };
    }
    const choice =
      typeof item.value === "string"
        ? property?.options?.choices?.find((c) => c.id === item.value)
        : undefined;
    return {
      property: target,
      operator: item.operator,
      ...(item.value !== undefined && { value: choice?.name ?? item.value }),
    };
  });
}

/**
 * Presents the configuration of a view with the names of properties.
 *
 * @param config the stored configuration.
 * @param properties the properties of the database, by id.
 * @returns the configuration in the shape tools take it in.
 */
function fromViewConfig(config: DatabaseViewConfig, properties: Properties) {
  const byName = <V>(record: Record<string, V> | undefined) =>
    record
      ? Object.fromEntries(
          Object.entries(record).map(([key, value]) => [
            key === titleKey ? titleKey : nameOf(properties, key),
            value,
          ])
        )
      : undefined;

  return {
    filters: config.filters
      ? fromFilters(config.filters, properties)
      : undefined,
    filterOperator: config.filterOperator,
    sorts: config.sorts?.map((sort) => ({
      property: sort.field ?? nameOf(properties, sort.propertyId),
      direction: sort.direction,
    })),
    groupBy: nameOf(properties, config.groupByPropertyId),
    visibleProperties: config.visiblePropertyIds?.map((id) =>
      nameOf(properties, id)
    ),
    calculations: byName(config.calculations),
    columnWidths: byName(config.columnWidths),
    subItems: config.subItems,
    dateProperty: nameOf(properties, config.datePropertyId),
    openIn: config.openIn,
    timeline: config.timeline && {
      zoom: config.timeline.zoom,
      showTable: config.timeline.showTable,
      showWeekends: config.timeline.showWeekends,
      dependencyProperty: nameOf(
        properties,
        config.timeline.dependencyPropertyId
      ),
      autoShift: config.timeline.autoShift,
      sectionProperty: nameOf(properties, config.timeline.sectionPropertyId),
      tableProperties: config.timeline.tablePropertyIds?.map((id) =>
        nameOf(properties, id)
      ),
    },
    gallery: config.gallery,
    calendar: config.calendar,
  };
}

/** The settings of a view, as tools take them. */
export const viewConfigFields = {
  filters: filtersSchema
    .optional()
    .describe("The saved filters of the view. Replaces the current filters."),
  filterOperator: filterOperatorSchema.optional(),
  sorts: sortsSchema
    .optional()
    .describe("The saved sorts of the view. Replaces the current sorts."),
  groupBy: propertyRef
    .nullable()
    .optional()
    .describe(
      "The property rows are grouped by: the columns of a board, the groups of a table or list. null removes the grouping."
    ),
  visibleProperties: z
    .array(propertyRef)
    .max(DatabaseValidation.maxProperties)
    .optional()
    .describe(
      "The properties the view shows, in order. Other properties are hidden."
    ),
  calculations: z
    .record(z.string().max(200), z.enum(DatabaseCalculation))
    .optional()
    .describe(
      'The calculation shown under each column of a table, by property name or "title". Replaces the current calculations.'
    ),
  columnWidths: z
    .record(z.string().max(200), z.number().min(40).max(2000))
    .optional()
    .describe(
      'The width of table columns in pixels, by property name or "title".'
    ),
  subItems: z
    .boolean()
    .optional()
    .describe("Whether rows are nested under their parent row."),
  dateProperty: propertyRef
    .nullable()
    .optional()
    .describe(
      "The date property a calendar or timeline places rows by. Required for those views to show rows."
    ),
  openIn: z
    .enum(["side", "center", "full"])
    .optional()
    .describe("How a row opens when clicked."),
  timeline: z
    .object({
      zoom: z
        .enum(["day", "week", "biweek", "month", "quarter", "year"])
        .optional()
        .describe('The period in sight. "day" is kept for older views.'),
      showTable: z
        .boolean()
        .optional()
        .describe("Whether the table of titles is shown beside the bars."),
      showWeekends: z.boolean().optional(),
      dependencyProperty: propertyRef
        .nullable()
        .optional()
        .describe("The relation property drawn as dependency arrows."),
      autoShift: z
        .boolean()
        .optional()
        .describe("Whether dependent rows move when a row is moved."),
      sectionProperty: propertyRef
        .nullable()
        .optional()
        .describe("The property the timeline is divided into sections by."),
      tableProperties: z
        .array(propertyRef)
        .max(DatabaseValidation.maxProperties)
        .optional()
        .describe(
          "The properties shown as columns of the table beside the bars, in order. The title is always shown."
        ),
    })
    .optional()
    .describe("Settings of a timeline view."),
  gallery: z
    .object({
      preview: z.enum(["content", "none"]).optional(),
      cardSize: z.enum(["small", "medium", "large"]).optional(),
    })
    .optional()
    .describe("Settings of a gallery view."),
  calendar: z
    .object({ mode: z.enum(["month", "week"]).optional() })
    .optional()
    .describe("Settings of a calendar view."),
};

const viewConfigSchema = z.object(viewConfigFields);

type ViewConfigInput = z.infer<typeof viewConfigSchema>;

/**
 * Converts the view settings of a tool call, which name properties, to the
 * configuration that is stored. Settings that are not given are kept from
 * the current configuration.
 *
 * @param properties the properties of the database.
 * @param input the settings as the tool received them.
 * @param base the current configuration of the view.
 * @returns the configuration to store.
 */
export function toViewConfig(
  properties: DatabaseProperty[],
  input: ViewConfigInput,
  base: DatabaseViewConfig = {}
): DatabaseViewConfig {
  const config: DatabaseViewConfig = { ...base };
  const idOf = (key: string) => findProperty(properties, key).id;
  const byKey = <V>(record: Record<string, V>) =>
    Object.fromEntries(
      Object.entries(record).map(([key, value]) => [
        columnKey(properties, key),
        value,
      ])
    );
  /** Sets or, for null, removes an optional property id. */
  const optionalId = (value: string | null | undefined, current?: string) =>
    value === undefined ? current : value === null ? undefined : idOf(value);

  if (input.filters) {
    config.filters = toFilters(properties, input.filters);
  }
  if (input.filterOperator) {
    config.filterOperator = input.filterOperator;
  }
  if (input.sorts) {
    config.sorts = toSorts(properties, input.sorts);
  }
  config.groupByPropertyId = optionalId(
    input.groupBy,
    config.groupByPropertyId
  );
  if (input.visibleProperties) {
    config.visiblePropertyIds = input.visibleProperties.map(idOf);
  }
  if (input.calculations) {
    config.calculations = byKey(input.calculations);
  }
  if (input.columnWidths) {
    config.columnWidths = {
      ...config.columnWidths,
      ...byKey(input.columnWidths),
    };
  }
  if (input.subItems !== undefined) {
    config.subItems = input.subItems;
  }
  config.datePropertyId = optionalId(input.dateProperty, config.datePropertyId);
  if (input.openIn) {
    config.openIn = input.openIn;
  }
  if (input.timeline) {
    const { dependencyProperty, sectionProperty, tableProperties, ...rest } =
      input.timeline;
    config.timeline = {
      ...config.timeline,
      ...Object.fromEntries(
        Object.entries(rest).filter(([, value]) => value !== undefined)
      ),
      tablePropertyIds: tableProperties
        ? tableProperties.map(idOf)
        : config.timeline?.tablePropertyIds,
      dependencyPropertyId: optionalId(
        dependencyProperty,
        config.timeline?.dependencyPropertyId
      ),
      sectionPropertyId: optionalId(
        sectionProperty,
        config.timeline?.sectionPropertyId
      ),
    };
  }
  if (input.gallery) {
    config.gallery = { ...config.gallery, ...input.gallery };
  }
  if (input.calendar) {
    config.calendar = { ...config.calendar, ...input.calendar };
  }

  // Removed settings must not be sent as keys without a value.
  return JSON.parse(JSON.stringify(config)) as DatabaseViewConfig;
}

/** A view as the API presents it. */
export type PresentedView = {
  id: string;
  name: string;
  type: string;
  config: DatabaseViewConfig;
  index?: string | null;
};

/**
 * Presents a view with its address and readable configuration.
 *
 * @param user the acting user, whose team gives the address.
 * @param database the document of the database of the view.
 * @param view the view.
 * @param properties the properties of the database, by id.
 * @returns the view.
 */
export function presentView(
  user: User,
  database: Pick<Document, "path">,
  view: PresentedView,
  properties: Properties
) {
  return {
    id: view.id,
    name: view.name,
    type: view.type,
    url: new URL(`${database.path}?view=${view.id}`, user.team.url).href,
    config: fromViewConfig(view.config ?? {}, properties),
  };
}

/** The settings of a property that depend on its type, as tools take them. */
export const optionFields = {
  choices: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(DatabaseValidation.maxNameLength),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{3,8}$/)
          .optional()
          .describe("A hex color such as #FF5630."),
        group: z
          .enum(["todo", "in_progress", "done"])
          .optional()
          .describe("The group of a choice of a status property."),
      })
    )
    .max(DatabaseValidation.maxChoices)
    .optional()
    .describe(
      "The choices of a select, multi-select or status property, in order. When updating, this is the full list: a choice that is left out is deleted and removed from the rows that use it, and a choice with the name of a current one is kept."
    ),
  numberFormat: z
    .enum(["plain", "comma", "percent"])
    .optional()
    .describe("How a number property, or a formula with a number, is shown."),
  includeTime: z
    .boolean()
    .optional()
    .describe("Whether a date property has a time of day."),
  allowRange: z
    .boolean()
    .optional()
    .describe("Whether a date property can hold a period with an end date."),
  prefix: z
    .string()
    .max(100)
    .optional()
    .describe('The prefix of a unique_id property, such as "TASK".'),
  rollupRelation: propertyRef
    .optional()
    .describe(
      "For a rollup: the relation property of this database whose related rows are read."
    ),
  rollupTarget: propertyRef
    .optional()
    .describe(
      'For a rollup: the property of the related rows to read, by name or id, or "title".'
    ),
  rollupCalculation: z
    .union([z.literal("show_original"), z.enum(DatabaseCalculation)])
    .optional()
    .describe(
      "For a rollup: show_original lists the values, the others calculate over them, such as sum, average, count_all or percent_checked."
    ),
  formula: z
    .string()
    .max(DatabaseValidation.maxFormulaLength)
    .optional()
    .describe(
      'For a formula: the expression, which reads other properties with prop("Name"), for example prop("Price") * prop("Quantity") or if(prop("Done"), "Closed", "Open").'
    ),
};

const optionsSchema = z.object(optionFields);

type OptionsInput = z.infer<typeof optionsSchema>;

/**
 * Converts the settings of a property of a tool call to the options that are
 * stored. Settings that are not given are kept from the current options.
 *
 * @param user the acting user.
 * @param properties the properties of the database.
 * @param input the settings as the tool received them.
 * @param base the current options of the property.
 * @returns the options to store, undefined when no setting was given.
 */
export async function toOptions(
  user: User,
  properties: DatabaseProperty[],
  input: OptionsInput,
  base: DatabasePropertyOptions = {}
): Promise<DatabasePropertyOptions | undefined> {
  const given = Object.keys(optionFields).some(
    (key) => input[key as keyof OptionsInput] !== undefined
  );
  if (!given) {
    return undefined;
  }
  const options: DatabasePropertyOptions = { ...base };

  if (input.choices) {
    const current = base.choices ?? [];
    options.choices = input.choices.map((choice) => {
      const match = current.find(
        (item) =>
          item.name.trim().toLowerCase() === choice.name.trim().toLowerCase()
      );
      return {
        ...match,
        id: match?.id ?? randomUUID(),
        name: choice.name,
        ...(choice.color && { color: choice.color }),
        ...(choice.group && { group: choice.group }),
      };
    });
  }
  if (input.numberFormat !== undefined) {
    options.numberFormat = input.numberFormat;
  }
  if (input.includeTime !== undefined) {
    options.includeTime = input.includeTime;
  }
  if (input.allowRange !== undefined) {
    options.allowRange = input.allowRange;
  }
  if (input.prefix !== undefined) {
    options.prefix = input.prefix;
  }
  if (input.rollupCalculation !== undefined) {
    options.rollupCalculation = input.rollupCalculation;
  }

  if (input.rollupRelation) {
    const relation = findProperty(properties, input.rollupRelation);
    if (relation.type !== DatabasePropertyType.Relation) {
      throw ValidationError(
        `rollupRelation: "${relation.name}" is not a relation property`
      );
    }
    options.rollupRelationPropertyId = relation.id;
  }
  if (input.rollupTarget) {
    const relation = properties.find(
      (property) => property.id === options.rollupRelationPropertyId
    );
    if (!relation) {
      throw ValidationError("rollupRelation is required with rollupTarget");
    }
    if (input.rollupTarget.trim().toLowerCase() === titleKey) {
      options.rollupTargetPropertyId = titleKey;
    } else {
      // The route checks that the user can read the related database.
      const targets = await DatabaseProperty.findAll({
        where: {
          databaseId: DatabasePropertyHelper.relationTarget(relation),
          teamId: user.teamId,
        },
      });
      options.rollupTargetPropertyId = findProperty(
        targets,
        input.rollupTarget
      ).id;
    }
  }

  if (input.formula !== undefined) {
    const stored = toStoredFormula(input.formula, properties);
    if ("error" in stored) {
      throw ValidationError(`formula: ${stored.error.message}`);
    }
    options.formula = stored.formula;
  }
  return options;
}

/**
 * Presents a property with the settings of its type, by name.
 *
 * @param property the property.
 * @param properties the properties of its database.
 * @returns the property.
 */
export function describeProperty(
  property: DatabaseProperty,
  properties: DatabaseProperty[]
) {
  const options = property.options ?? {};
  const byId = new Map(properties.map((item) => [item.id, item]));
  const formula = options.formula
    ? toDisplayFormula(options.formula, properties)
    : undefined;

  return {
    ...presentProperty(property),
    ...(options.choices && {
      choices: options.choices.map((choice) => ({
        name: choice.name,
        color: choice.color,
        group: choice.group,
      })),
    }),
    numberFormat: options.numberFormat,
    includeTime: options.includeTime,
    allowRange: options.allowRange,
    prefix: options.prefix,
    relatedPropertyId: options.relatedPropertyId,
    ...(property.type === DatabasePropertyType.Rollup && {
      rollupRelation: nameOf(byId, options.rollupRelationPropertyId),
      rollupTarget: nameOf(byId, options.rollupTargetPropertyId),
      rollupCalculation: options.rollupCalculation,
    }),
    ...(formula && {
      formula: "formula" in formula ? formula.formula : options.formula,
    }),
  };
}

/** A row template as the API presents it. */
export type PresentedTemplate = {
  id: string;
  name: string;
  title?: string | null;
  icon?: string | null;
  values?: Record<string, unknown> | null;
  templateId?: string | null;
  isDefault: boolean;
  index?: string | null;
};

/**
 * Presents row templates with their values by property name, as shown.
 *
 * @param ctx the context with the acting user.
 * @param templates the templates.
 * @param properties the properties of the database.
 * @returns the templates.
 */
export async function presentTemplates(
  ctx: Context,
  templates: PresentedTemplate[],
  properties: DatabaseProperty[]
) {
  const byId = new Map(properties.map((item) => [item.id, item]));
  const userIds = new Set<string>();
  for (const template of templates) {
    for (const [id, value] of Object.entries(template.values ?? {})) {
      if (
        byId.get(id)?.type === DatabasePropertyType.Person &&
        Array.isArray(value)
      ) {
        value.forEach((userId) => userIds.add(String(userId)));
      }
    }
  }
  const lookups = await loadCsvLookups(ctx, userIds, new Set(), new Set());

  return templates.map((template) => ({
    id: template.id,
    name: template.name,
    title: template.title ?? null,
    icon: template.icon ?? null,
    isDefault: template.isDefault,
    templateId: template.templateId ?? null,
    values: Object.fromEntries(
      Object.entries(template.values ?? {}).flatMap(([id, value]) => {
        const property = byId.get(id);
        if (!property) {
          return [];
        }
        const shown =
          property.type === DatabasePropertyType.Number ||
          property.type === DatabasePropertyType.Checkbox
            ? value
            : formatCsvValue(property, value, lookups);
        return [[property.name, shown]];
      })
    ),
  }));
}

/**
 * Converts the values of a row template of a tool call to the values that
 * are stored, leaving out values that were given as empty.
 *
 * @param ctx the context with the acting user.
 * @param properties the properties of the database.
 * @param input the values by property name or id.
 * @returns the values by property id.
 */
export async function toTemplateValues(
  ctx: Context,
  properties: DatabaseProperty[],
  input: z.infer<typeof valuesSchema>
) {
  const values = await parseValues(ctx, properties, input);
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== null)
  );
}
