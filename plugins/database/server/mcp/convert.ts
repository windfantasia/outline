import { randomUUID } from "node:crypto";
import fractionalIndex from "fractional-index";
import { z } from "zod";
import {
  DatabaseCalculation,
  DatabaseFeatureValidation,
  DatabaseNoValueGroupId,
  DatabasePropertyType,
  type DatabaseFilter,
  type DatabaseFilterItem,
  type DatabasePropertyOptions,
  type DatabaseViewConfig,
} from "@shared/types";
import {
  databaseChoiceColors,
  maxDatabaseColorRules,
} from "@shared/utils/databaseColors";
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
import { DatabaseActionSchema } from "../api/schema";
import { loadDatabase } from "../helpers/databaseAccess";
import {
  conditionSchema,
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
 * Presents ids of groups of rows by the names of the choices they stand for.
 * The group of rows without a value keeps its id "none", and ids that are not
 * choices, such as those of people, are kept as they are.
 *
 * @param ids the ids of the groups.
 * @param properties the properties of the database, by id.
 * @param propertyId the property the rows are grouped by.
 * @returns the names of the groups, undefined when no ids are given.
 */
function fromGroupIds(
  ids: string[] | undefined,
  properties: Properties,
  propertyId: string | undefined
) {
  const choices = propertyId
    ? (properties.get(propertyId)?.options?.choices ?? [])
    : [];
  return ids?.map(
    (id) => choices.find((choice) => choice.id === id)?.name ?? id
  );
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
      hiddenSections: fromGroupIds(
        config.timeline.hiddenSectionIds,
        properties,
        config.timeline.sectionPropertyId
      ),
      sectionOrder: fromGroupIds(
        config.timeline.sectionOrder,
        properties,
        config.timeline.sectionPropertyId
      ),
    },
    board: config.board && {
      hiddenGroups: fromGroupIds(
        config.board.hiddenGroupIds,
        properties,
        config.groupByPropertyId
      ),
      hideEmptyGroups: config.board.hideEmptyGroups,
      collapsedGroups: fromGroupIds(
        config.board.collapsedGroupIds,
        properties,
        config.groupByPropertyId
      ),
      subGroupBy: nameOf(properties, config.board.subGroupPropertyId),
      collapsedSubGroups: fromGroupIds(
        config.board.collapsedSubGroupIds,
        properties,
        config.board.subGroupPropertyId
      ),
    },
    gallery: config.gallery && {
      preview: config.gallery.preview,
      previewProperty: nameOf(properties, config.gallery.previewPropertyId),
      cardSize: config.gallery.cardSize,
    },
    calendar: config.calendar,
    colorRules: config.colorRules?.map((rule) => ({
      filter: fromFilters([rule.filter], properties)[0],
      color: rule.color,
    })),
    linked: config.linked,
    defaultRowTemplateId: config.defaultRowTemplateId,
    chart: config.chart && {
      kind: config.chart.kind,
      groupProperty: nameOf(properties, config.chart.groupPropertyId),
      dateUnit: config.chart.dateUnit,
      calculation: config.chart.calculation,
      valueProperty: nameOf(properties, config.chart.valuePropertyId),
      showValues: config.chart.showValues,
      sort: config.chart.sort,
    },
    form: config.form && {
      ...config.form,
      questions: config.form.questions.map((question) => ({
        property:
          question.propertyId === titleKey
            ? titleKey
            : nameOf(properties, question.propertyId),
        label: question.label,
        help: question.help,
        required: question.required,
      })),
    },
  };
}

/**
 * Groups of rows of a tool call, by the names of the choices they stand for.
 * "none" stands for the rows without a value.
 */
const groupNames = z
  .array(z.string().max(200))
  .max(DatabaseValidation.maxChoices + 1)
  .optional();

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
        .enum(["hours", "day", "week", "biweek", "month", "quarter", "year"])
        .optional()
        .describe(
          'The period in sight, "hours" shows the hours of a day. "day" is kept for older views.'
        ),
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
      hiddenSections: groupNames.describe(
        "The sections that are hidden. Replaces the current list."
      ),
      sectionOrder: groupNames.describe(
        "The order of the sections. Sections that are left out follow in the order of the choices."
      ),
    })
    .optional()
    .describe("Settings of a timeline view."),
  board: z
    .object({
      hiddenGroups: groupNames.describe(
        "The columns that are hidden. Replaces the current list."
      ),
      hideEmptyGroups: z
        .boolean()
        .optional()
        .describe("Whether columns without rows are hidden."),
      collapsedGroups: groupNames.describe(
        "The columns that are collapsed. Replaces the current list."
      ),
      subGroupBy: propertyRef
        .nullable()
        .optional()
        .describe(
          "A select or status property, other than groupBy, that splits the board into rows of columns. null removes it."
        ),
      collapsedSubGroups: groupNames.describe(
        "The sub groups that are collapsed. Replaces the current list."
      ),
    })
    .optional()
    .describe("Settings of a board view."),
  gallery: z
    .object({
      preview: z
        .enum(["content", "files", "none"])
        .optional()
        .describe(
          'What a card shows: the start of the content, the first image of previewProperty with "files", or nothing.'
        ),
      previewProperty: propertyRef
        .nullable()
        .optional()
        .describe("The file property whose first image a card shows."),
      cardSize: z.enum(["small", "medium", "large"]).optional(),
    })
    .optional()
    .describe("Settings of a gallery view."),
  calendar: z
    .object({ mode: z.enum(["month", "week"]).optional() })
    .optional()
    .describe("Settings of a calendar view."),
  colorRules: z
    .array(
      z.object({
        filter: conditionSchema,
        color: z
          .string()
          .describe(
            `One of the colors of choices: ${databaseChoiceColors.join(", ")}.`
          ),
      })
    )
    .max(maxDatabaseColorRules)
    .optional()
    .describe(
      "Rules that color rows. A row takes the color of the first rule whose condition it matches. Replaces the current rules."
    ),
  linked: z
    .boolean()
    .optional()
    .describe(
      "Whether the view belongs to an embed in a document. A linked view is not shown among the tabs of the database."
    ),
  defaultRowTemplateId: z
    .string()
    .nullable()
    .optional()
    .describe(
      'The id of the row template new rows of the view start from. null starts them from an empty page, "" uses the default template of the database again.'
    ),
  chart: z
    .object({
      kind: z
        .enum(["bar", "horizontal_bar", "line", "donut"])
        .optional()
        .describe("The kind of chart. Defaults to bar."),
      groupProperty: propertyRef
        .nullable()
        .optional()
        .describe(
          "The property rows are grouped by, such as a select, status, person, checkbox, date or text property. null puts all rows in one group."
        ),
      dateUnit: z
        .enum(["day", "week", "month", "quarter", "year"])
        .optional()
        .describe("The period a date property groups rows by."),
      calculation: z
        .enum(["count", "sum", "average", "min", "max"])
        .optional()
        .describe(
          "What each group shows: the number of rows, or a calculation over valueProperty."
        ),
      valueProperty: propertyRef
        .nullable()
        .optional()
        .describe("The number property a calculation other than count reads."),
      showValues: z.boolean().optional(),
      sort: z
        .enum(["group", "asc", "desc"])
        .optional()
        .describe(
          "The order of the groups: that of the property, or by their value."
        ),
    })
    .optional()
    .describe("Settings of a chart view."),
  form: z
    .object({
      title: z
        .string()
        .max(DatabaseFeatureValidation.maxFormTitleLength)
        .optional(),
      description: z
        .string()
        .max(DatabaseFeatureValidation.maxFormTextLength)
        .optional(),
      questions: z
        .array(
          z.object({
            property: propertyRef.describe(
              'The property the answer fills, by name or id, or "title".'
            ),
            label: z
              .string()
              .max(DatabaseFeatureValidation.maxFormTitleLength)
              .optional(),
            help: z
              .string()
              .max(DatabaseFeatureValidation.maxFormTextLength)
              .optional(),
            required: z.boolean().optional(),
          })
        )
        .max(DatabaseFeatureValidation.maxFormQuestions)
        .optional()
        .describe("The questions of the form, in order. Replaces the list."),
      submitLabel: z
        .string()
        .max(DatabaseFeatureValidation.maxFormSubmitLabelLength)
        .optional(),
      successMessage: z
        .string()
        .max(DatabaseFeatureValidation.maxFormTextLength)
        .optional(),
    })
    .optional()
    .describe(
      "Settings of a form view, which creates a row from the answers. Computed and button properties cannot be asked."
    ),
};

const viewConfigSchema = z.object(viewConfigFields);

type ViewConfigInput = z.infer<typeof viewConfigSchema>;

/**
 * Converts groups of rows of a tool call, named by their choices, to the ids
 * they are stored by. "none" and ids, such as those of people, are kept.
 *
 * @param properties the properties of the database.
 * @param propertyId the property the rows are grouped by.
 * @param names the names of the choices, or ids.
 * @returns the ids of the groups.
 * @throws ValidationError if a name is not a choice of the property.
 */
function toGroupIds(
  properties: DatabaseProperty[],
  propertyId: string | undefined,
  names: string[]
): string[] {
  const property = properties.find((item) => item.id === propertyId);
  return names.map((name) => {
    const label = name.trim();
    const key = label.toLowerCase();
    if (
      name === DatabaseNoValueGroupId ||
      DatabasePropertyHelper.isUUID(name)
    ) {
      return name;
    }
    const choice = property?.options?.choices?.find(
      (item) => item.name.trim().toLowerCase() === key
    );
    if (!choice) {
      throw ValidationError(
        property
          ? `Property "${property.name}" has no choice "${label}"`
          : `"${label}" cannot be found without a property to group by`
      );
    }
    return choice.id;
  });
}

/**
 * Converts a single condition of a tool call to the condition that is stored.
 *
 * @param properties the properties of the database.
 * @param input the condition as the tool received it.
 * @returns the condition by property id or document field.
 */
function toFilter(
  properties: DatabaseProperty[],
  input: z.infer<typeof conditionSchema>
): DatabaseFilter {
  const [item] = toFilters(properties, [input]);
  if (DatabasePropertyHelper.isFilterGroup(item)) {
    throw ValidationError("A color rule takes a single condition");
  }
  return item;
}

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
    const {
      dependencyProperty,
      sectionProperty,
      tableProperties,
      hiddenSections,
      sectionOrder,
      ...rest
    } = input.timeline;
    const sectionPropertyId = optionalId(
      sectionProperty,
      config.timeline?.sectionPropertyId
    );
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
      sectionPropertyId,
      hiddenSectionIds: hiddenSections
        ? toGroupIds(properties, sectionPropertyId, hiddenSections)
        : config.timeline?.hiddenSectionIds,
      sectionOrder: sectionOrder
        ? toGroupIds(properties, sectionPropertyId, sectionOrder)
        : config.timeline?.sectionOrder,
    };
  }
  if (input.board) {
    const {
      hiddenGroups,
      collapsedGroups,
      subGroupBy,
      collapsedSubGroups,
      hideEmptyGroups,
    } = input.board;
    const groupById = config.groupByPropertyId;
    const subGroupPropertyId = optionalId(
      subGroupBy,
      config.board?.subGroupPropertyId
    );
    if (subGroupBy) {
      const subGroup = findProperty(properties, subGroupBy);
      if (!DatabasePropertyHelper.isSingleChoice(subGroup.type)) {
        throw ValidationError(
          `subGroupBy: "${subGroup.name}" is not a select or status property`
        );
      }
      if (subGroup.id === groupById) {
        throw ValidationError("subGroupBy must differ from groupBy");
      }
    }
    config.board = {
      ...config.board,
      ...(hideEmptyGroups !== undefined && { hideEmptyGroups }),
      hiddenGroupIds: hiddenGroups
        ? toGroupIds(properties, groupById, hiddenGroups)
        : config.board?.hiddenGroupIds,
      collapsedGroupIds: collapsedGroups
        ? toGroupIds(properties, groupById, collapsedGroups)
        : config.board?.collapsedGroupIds,
      subGroupPropertyId,
      collapsedSubGroupIds: collapsedSubGroups
        ? toGroupIds(properties, subGroupPropertyId, collapsedSubGroups)
        : config.board?.collapsedSubGroupIds,
    };
  }
  if (input.gallery) {
    const { previewProperty, ...rest } = input.gallery;
    const previewPropertyId = optionalId(
      previewProperty,
      config.gallery?.previewPropertyId
    );
    if (previewProperty) {
      const preview = findProperty(properties, previewProperty);
      if (preview.type !== DatabasePropertyType.File) {
        throw ValidationError(
          `previewProperty: "${preview.name}" is not a file property`
        );
      }
    }
    config.gallery = {
      ...config.gallery,
      ...Object.fromEntries(
        Object.entries(rest).filter(([, value]) => value !== undefined)
      ),
      previewPropertyId,
    };
  }
  if (input.calendar) {
    config.calendar = { ...config.calendar, ...input.calendar };
  }
  if (input.colorRules) {
    config.colorRules = input.colorRules.map((rule) => ({
      filter: toFilter(properties, rule.filter),
      color: rule.color.trim().toLowerCase(),
    }));
  }
  if (input.linked !== undefined) {
    config.linked = input.linked;
  }
  if (input.defaultRowTemplateId === "") {
    delete config.defaultRowTemplateId;
  } else if (input.defaultRowTemplateId !== undefined) {
    config.defaultRowTemplateId = input.defaultRowTemplateId;
  }
  if (input.chart) {
    const { groupProperty, valueProperty, ...rest } = input.chart;
    config.chart = {
      kind: "bar",
      ...config.chart,
      ...Object.fromEntries(
        Object.entries(rest).filter(([, value]) => value !== undefined)
      ),
      groupPropertyId: optionalId(groupProperty, config.chart?.groupPropertyId),
      valuePropertyId: optionalId(valueProperty, config.chart?.valuePropertyId),
    };
  }
  if (input.form) {
    const { questions, ...rest } = input.form;
    config.form = {
      ...config.form,
      ...Object.fromEntries(
        Object.entries(rest).filter(([, value]) => value !== undefined)
      ),
      questions: questions
        ? questions.map(({ property, ...question }) => ({
            ...question,
            propertyId: columnKey(properties, property),
          }))
        : (config.form?.questions ?? []),
    };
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
 * Presents a view with its address and readable configuration. A view that
 * belongs to an embed in a document is marked as linked.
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
    // A linked view belongs to an embed and is not among the tabs.
    ...(view.config?.linked && { linked: true }),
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
  label: z
    .string()
    .max(DatabaseFeatureValidation.maxButtonLabelLength)
    .optional()
    .describe("For a button: the text on the button. Defaults to its name."),
  actions: z
    .array(DatabaseActionSchema)
    .max(DatabaseFeatureValidation.maxActions)
    .optional()
    .describe(
      'For a button: the actions run in order on the row it is clicked on, which refer to properties and databases by id. set_values writes values by property id, { "$now": true } sets a date to now and { "$actor": true } sets a person to the user who clicks; create_row creates a row in a database; notify sends a message to userIds and the people of personPropertyId. Replaces the list.'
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
  if (input.label !== undefined) {
    options.label = input.label;
  }
  if (input.actions !== undefined) {
    options.actions = input.actions;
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
    ...(property.type === DatabasePropertyType.Button && {
      label: options.label,
      actions: options.actions ?? [],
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
