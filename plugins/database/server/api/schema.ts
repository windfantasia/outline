import { z } from "zod";
import {
  DatabaseCalculation,
  DatabaseFeatureValidation,
  DatabaseFilterOperator,
  DatabaseNoValueGroupId,
  DatabasePropertyType,
  DatabaseRowField,
  DatabaseViewType,
} from "@shared/types";
import {
  isDatabaseChoiceColor,
  maxDatabaseColorRules,
} from "@shared/utils/databaseColors";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import { DocumentValidation } from "@shared/validations";
import { BaseSchema } from "@server/routes/api/schema";
import { zodIconType } from "@server/utils/zod";

const name = z.string().trim().min(1).max(DatabaseValidation.maxNameLength);

const index = z
  .string()
  .regex(/^[\x20-\x7E]+$/, { error: "index must be printable ASCII" })
  .max(256);

const ChoiceSchema = z.object({
  id: z.uuid(),
  name,
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{3,8}$/)
    .optional(),
  group: z.enum(["todo", "in_progress", "done"]).optional(),
});

/**
 * A value an action writes: a value as a property stores it, the moment the
 * action runs ($now) or the user it runs for ($actor). Whether the value fits
 * its property is checked when the button or automation is saved.
 */
const ActionValueSchema = z.union([
  z.object({ $now: z.literal(true) }).strict(),
  z.object({ $actor: z.literal(true) }).strict(),
  z.string().max(DatabaseValidation.maxTextLength),
  z.number(),
  z.boolean(),
  z
    .array(z.string().max(DatabaseValidation.maxTextLength))
    .max(DatabaseValidation.maxRelations),
  z.object({
    start: z.string().max(40),
    end: z.string().max(40).optional(),
    time: z.boolean().optional(),
  }),
]);

/** Action values by property id, the number written at once is limited. */
const actionValues = <T extends z.ZodType>(value: T) =>
  z
    .record(z.uuid(), value)
    .refine(
      (val) => Object.keys(val).length <= DatabaseValidation.maxValuesPerUpdate,
      {
        error: `No more than ${DatabaseValidation.maxValuesPerUpdate} values can be written at once`,
      }
    );

/** An action run by a button or an automation. */
export const DatabaseActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("set_values"),
    values: actionValues(ActionValueSchema.nullable()),
  }),
  z.object({
    type: z.literal("create_row"),
    databaseId: z.uuid(),
    title: z.string().max(DocumentValidation.maxTitleLength).optional(),
    values: actionValues(ActionValueSchema).optional(),
  }),
  z.object({
    type: z.literal("notify"),
    userIds: z
      .array(z.uuid())
      .max(DatabaseFeatureValidation.maxNotifyUsers)
      .optional(),
    personPropertyId: z.uuid().optional(),
    message: z
      .string()
      .trim()
      .min(1)
      .max(DatabaseFeatureValidation.maxMessageLength),
  }),
]);

/** The actions of a button or an automation, in order. */
const actions = z
  .array(DatabaseActionSchema)
  .max(DatabaseFeatureValidation.maxActions);

const PropertyOptionsSchema = z.object({
  choices: z.array(ChoiceSchema).max(DatabaseValidation.maxChoices).optional(),
  numberFormat: z.enum(["plain", "comma", "percent"]).optional(),
  includeTime: z.boolean().optional(),
  allowRange: z.boolean().optional(),
  prefix: z.string().max(100).optional(),
  relationDatabaseId: z.uuid().optional(),
  relatedPropertyId: z.uuid().optional(),
  rollupRelationPropertyId: z.uuid().optional(),
  rollupTargetPropertyId: z.union([z.literal("title"), z.uuid()]).optional(),
  formula: z.string().max(DatabaseValidation.maxFormulaLength).optional(),
  rollupCalculation: z
    .union([z.literal("show_original"), z.enum(DatabaseCalculation)])
    .optional(),
  actions: actions.optional(),
  label: z
    .string()
    .max(DatabaseFeatureValidation.maxButtonLabelLength)
    .optional(),
});

const RangeSchema = z.object({
  start: z.string().max(40),
  end: z.string().max(40),
});

/** Requires a condition to name either a property or a document field. */
const hasOneTarget = (val: { propertyId?: string; field?: string }) =>
  !!val.propertyId !== !!val.field;

const targetError = {
  error: "Exactly one of propertyId and field is required",
};

const FilterSchema = z
  .object({
    propertyId: z.uuid().optional(),
    field: z.enum(DatabaseRowField).optional(),
    operator: z.enum(DatabaseFilterOperator),
    value: z
      .union([
        z.string().max(DatabaseValidation.maxTextLength),
        z.number(),
        z.boolean(),
        RangeSchema,
      ])
      .optional(),
  })
  .refine(hasOneTarget, targetError);

const SortSchema = z
  .object({
    propertyId: z.uuid().optional(),
    field: z.enum(DatabaseRowField).optional(),
    direction: z.enum(["asc", "desc"]),
  })
  .refine(hasOneTarget, targetError);

type FilterItem = z.infer<typeof FilterSchema> | FilterGroup;

type FilterGroup = {
  operator: "and" | "or";
  filters: FilterItem[];
};

/** A group of conditions, which can contain groups itself. */
const FilterGroupSchema: z.ZodType<FilterGroup> = z.lazy(() =>
  z.object({
    operator: z.enum(["and", "or"]),
    filters: z
      .array(z.union([FilterSchema, FilterGroupSchema]))
      .max(DatabaseValidation.maxConditions),
  })
);

const filterOperator = z.enum(["and", "or"]);

/** The number of conditions of a list, counting those of nested groups. */
const countConditions = (items: FilterItem[]): number =>
  items.reduce(
    (count, item) =>
      count + ("filters" in item ? countConditions(item.filters) : 1),
    0
  );

/**
 * The depth of a list of filters, where the list itself is the first level and
 * each level of groups inside it adds one.
 */
const filterDepth = (items: FilterItem[]): number =>
  1 +
  Math.max(
    0,
    ...items.map((item) => ("filters" in item ? filterDepth(item.filters) : 0))
  );

/** Conditions and groups of conditions, counting every nested condition. */
const filters = z
  .array(z.union([FilterSchema, FilterGroupSchema]))
  .max(DatabaseValidation.maxConditions)
  .refine((items) => filterDepth(items) <= DatabaseValidation.maxFilterDepth, {
    error: `Filters can be nested no deeper than ${DatabaseValidation.maxFilterDepth} levels`,
  })
  .refine(
    (items) => countConditions(items) <= DatabaseValidation.maxConditions,
    {
      error: `No more than ${DatabaseValidation.maxConditions} conditions can be used`,
    }
  );

/** The calculation of each column, keyed by property id or "title". */
const calculations = z
  .record(z.string().max(40), z.enum(DatabaseCalculation))
  .refine(
    (val) => Object.keys(val).length <= DatabaseValidation.maxProperties + 1,
    {
      error: `No more than ${DatabaseValidation.maxProperties + 1} calculations can be used`,
    }
  );

const sorts = z.array(SortSchema).max(DatabaseValidation.maxConditions);

/** A search of the rows. A blank query searches nothing. */
const query = z.string().trim().max(200).optional();

/** The longest description a database can have. */
const maxDescriptionLength = 1000;

/**
 * Ids of groups of rows: ids of choices, or "none" for the rows without a
 * value.
 */
const groupIds = z
  .array(z.union([z.literal(DatabaseNoValueGroupId), z.uuid()]))
  .max(DatabaseValidation.maxChoices + 1);

const ChartConfigSchema = z.object({
  kind: z.enum(["bar", "horizontal_bar", "line", "donut"]),
  groupPropertyId: z.uuid().optional(),
  dateUnit: z.enum(["day", "week", "month", "quarter", "year"]).optional(),
  calculation: z.enum(["count", "sum", "average", "min", "max"]).optional(),
  valuePropertyId: z.uuid().optional(),
  showValues: z.boolean().optional(),
  sort: z.enum(["group", "asc", "desc"]).optional(),
});

const FormConfigSchema = z.object({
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
        propertyId: z.union([z.literal("title"), z.uuid()]),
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
    .refine(
      (questions) =>
        new Set(questions.map((question) => question.propertyId)).size ===
        questions.length,
      { error: "A property can only be asked once" }
    ),
  submitLabel: z
    .string()
    .max(DatabaseFeatureValidation.maxFormSubmitLabelLength)
    .optional(),
  successMessage: z
    .string()
    .max(DatabaseFeatureValidation.maxFormTextLength)
    .optional(),
});

const ViewConfigSchema = z.object({
  filters: filters.optional(),
  filterOperator: filterOperator.optional(),
  sorts: sorts.optional(),
  groupByPropertyId: z.uuid().optional(),
  visiblePropertyIds: z
    .array(z.uuid())
    .max(DatabaseValidation.maxProperties)
    .optional(),
  columnWidths: z
    .record(z.string().max(40), z.number().min(40).max(2000))
    .optional(),
  calculations: calculations.optional(),
  subItems: z.boolean().optional(),
  datePropertyId: z.uuid().optional(),
  timeline: z
    .object({
      zoom: z
        .enum(["hours", "day", "week", "biweek", "month", "quarter", "year"])
        .optional(),
      showTable: z.boolean().optional(),
      showWeekends: z.boolean().optional(),
      dependencyPropertyId: z.uuid().optional(),
      autoShift: z.boolean().optional(),
      sectionPropertyId: z.uuid().optional(),
      tablePropertyIds: z
        .array(z.uuid())
        .max(DatabaseValidation.maxProperties)
        .optional(),
      hiddenSectionIds: groupIds.optional(),
      sectionOrder: groupIds.optional(),
    })
    .optional(),
  board: z
    .object({
      hiddenGroupIds: groupIds.optional(),
      hideEmptyGroups: z.boolean().optional(),
      collapsedGroupIds: groupIds.optional(),
      subGroupPropertyId: z.uuid().optional(),
      collapsedSubGroupIds: groupIds.optional(),
    })
    .optional(),
  openIn: z.enum(["side", "center", "full"]).optional(),
  gallery: z
    .object({
      preview: z.enum(["content", "files", "none"]).optional(),
      previewPropertyId: z.uuid().optional(),
      cardSize: z.enum(["small", "medium", "large"]).optional(),
    })
    .optional(),
  calendar: z
    .object({
      mode: z.enum(["month", "week"]).optional(),
    })
    .optional(),
  colorRules: z
    .array(
      z.object({
        filter: FilterSchema,
        color: z.string().refine(isDatabaseChoiceColor, {
          error: "Color must be one of the colors of the choices",
        }),
      })
    )
    .max(maxDatabaseColorRules)
    .optional(),
  linked: z.boolean().optional(),
  defaultRowTemplateId: z.uuid().nullable().optional(),
  chart: ChartConfigSchema.optional(),
  form: FormConfigSchema.optional(),
});

/** Values by property id. The format of each value depends on its property. */
const values = z
  .record(z.uuid(), z.unknown())
  .refine(
    (val) => Object.keys(val).length <= DatabaseValidation.maxValuesPerUpdate,
    {
      error: `No more than ${DatabaseValidation.maxValuesPerUpdate} values can be written at once`,
    }
  );

export const DatabasesCreateSchema = BaseSchema.extend({
  body: z.object({
    /** The collection the database document is created in. */
    collectionId: z.uuid(),
    /** The document the database document is nested under, if any. */
    parentDocumentId: z.uuid().optional(),
    title: z.string().max(DocumentValidation.maxTitleLength).optional(),
    icon: zodIconType().nullish(),
    /** The type of the first view, defaults to a table. */
    viewType: z.enum(DatabaseViewType).optional(),
    /** The name of the first view, defaults to the name of its type. */
    viewName: name.optional(),
    /**
     * The name of the date property created for a calendar or a timeline,
     * defaults to "Date".
     */
    datePropertyName: name.optional(),
    /**
     * The name of the status property created for a board, defaults to
     * "Status".
     */
    statusPropertyName: name.optional(),
    /** The names of its choices: to do, in progress and done. */
    statusChoiceNames: z.tuple([name, name, name]).optional(),
  }),
});

export type DatabasesCreateReq = z.infer<typeof DatabasesCreateSchema>;

export const DatabasesInfoSchema = BaseSchema.extend({
  body: z.object({
    id: z.uuid(),
  }),
});

export type DatabasesInfoReq = z.infer<typeof DatabasesInfoSchema>;

export const DatabasesConvertSchema = BaseSchema.extend({
  body: z.object({
    /** The document that is turned into a database. */
    documentId: z.uuid(),
  }),
});

export type DatabasesConvertReq = z.infer<typeof DatabasesConvertSchema>;

export const DatabasesListSchema = BaseSchema.extend({
  body: z.object({
    /** Only the databases of this collection are listed, when given. */
    collectionId: z.uuid().optional(),
  }),
});

export type DatabasesListReq = z.infer<typeof DatabasesListSchema>;

export const DatabasesUpdateSchema = BaseSchema.extend({
  body: z.object({
    id: z.uuid(),
    /** A short plain text description, a blank one or null removes it. */
    description: z
      .string()
      .trim()
      .max(maxDescriptionLength)
      .nullable()
      .transform((value) => value || null),
  }),
});

export type DatabasesUpdateReq = z.infer<typeof DatabasesUpdateSchema>;

export const DatabasePropertiesListSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
  }),
});

export type DatabasePropertiesListReq = z.infer<
  typeof DatabasePropertiesListSchema
>;

export const DatabasePropertiesCreateSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
    name,
    type: z.enum(DatabasePropertyType),
    options: PropertyOptionsSchema.optional(),
    index: index.optional(),
    /**
     * Creates a paired relation property in the database the relation refers
     * to, which must be another database.
     */
    twoWay: z.object({ name }).optional(),
  }),
});

export type DatabasePropertiesCreateReq = z.infer<
  typeof DatabasePropertiesCreateSchema
>;

export const DatabasePropertiesUpdateSchema = BaseSchema.extend({
  body: z.object({
    id: z.uuid(),
    name: name.optional(),
    options: PropertyOptionsSchema.optional(),
    index: index.optional(),
  }),
});

export type DatabasePropertiesUpdateReq = z.infer<
  typeof DatabasePropertiesUpdateSchema
>;

export const DatabasePropertiesDeleteSchema = BaseSchema.extend({
  body: z.object({
    id: z.uuid(),
  }),
});

export type DatabasePropertiesDeleteReq = z.infer<
  typeof DatabasePropertiesDeleteSchema
>;

export const DatabaseViewsListSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
  }),
});

export type DatabaseViewsListReq = z.infer<typeof DatabaseViewsListSchema>;

export const DatabaseViewsCreateSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
    name,
    type: z.enum(DatabaseViewType),
    config: ViewConfigSchema.optional(),
    index: index.optional(),
  }),
});

export type DatabaseViewsCreateReq = z.infer<typeof DatabaseViewsCreateSchema>;

export const DatabaseViewsUpdateSchema = BaseSchema.extend({
  body: z.object({
    id: z.uuid(),
    name: name.optional(),
    config: ViewConfigSchema.optional(),
    index: index.optional(),
  }),
});

export type DatabaseViewsUpdateReq = z.infer<typeof DatabaseViewsUpdateSchema>;

export const DatabaseViewsDeleteSchema = BaseSchema.extend({
  body: z.object({
    id: z.uuid(),
  }),
});

export type DatabaseViewsDeleteReq = z.infer<typeof DatabaseViewsDeleteSchema>;

export const DatabaseRowsQuerySchema = BaseSchema.extend({
  body: z
    .object({
      databaseId: z.uuid(),
      /** A saved view to take the filters, sorts and date property from. */
      viewId: z.uuid().optional(),
      /** Filters to apply instead of those of the view. */
      filters: filters.optional(),
      /** How the filters are combined, defaults to that of the view. */
      filterOperator: filterOperator.optional(),
      /** Sorts to apply instead of those of the view. */
      sorts: sorts.optional(),
      /** The date property that range and withoutDate apply to. */
      datePropertyId: z.uuid().optional(),
      /** Only rows whose date overlaps this period are returned. */
      range: RangeSchema.optional(),
      /** Only rows that have no date are returned. */
      withoutDate: z.boolean().optional(),
      /** Only rows whose title, text or choice names contain this text. */
      query,
    })
    .refine((val) => !(val.range && val.withoutDate), {
      error: "range and withoutDate cannot be used together",
    }),
});

export type DatabaseRowsQueryReq = z.infer<typeof DatabaseRowsQuerySchema>;

export const DatabaseRowsCalculateSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
    /** A saved view to take the filters from. */
    viewId: z.uuid().optional(),
    /** Filters to apply instead of those of the view. */
    filters: filters.optional(),
    /** How the filters are combined, defaults to that of the view. */
    filterOperator: filterOperator.optional(),
    /** Only rows whose title, text or choice names contain this text. */
    query,
    /** The calculation to compute, by property id or "title". */
    calculations,
  }),
});

export type DatabaseRowsCalculateReq = z.infer<
  typeof DatabaseRowsCalculateSchema
>;

export const DatabaseRowsCreateSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
    title: z.string().max(DocumentValidation.maxTitleLength).optional(),
    /**
     * The row the new row is nested under as a sub item, defaults to the
     * database document.
     */
    parentDocumentId: z.uuid().optional(),
    values: values.optional(),
    rowTemplateId: z.uuid().optional(),
    /**
     * The view the row is created from. When it is a form view of the
     * database, its required questions must be answered.
     */
    viewId: z.uuid().optional(),
  }),
});

export type DatabaseRowsCreateReq = z.infer<typeof DatabaseRowsCreateSchema>;

export const DatabaseRowsRunButtonSchema = BaseSchema.extend({
  body: z.object({
    /** The row the button is clicked on. */
    documentId: z.uuid(),
    /** The button property that is clicked. */
    propertyId: z.uuid(),
  }),
});

export type DatabaseRowsRunButtonReq = z.infer<
  typeof DatabaseRowsRunButtonSchema
>;

export const DatabaseRowsAggregateSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
    /** The chart view whose filters and settings are applied. */
    viewId: z.uuid(),
    /** Only rows whose title, text or choice names contain this text. */
    query,
  }),
});

export type DatabaseRowsAggregateReq = z.infer<
  typeof DatabaseRowsAggregateSchema
>;

export const DatabaseRowsChartRowsSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
    /** The chart view whose filters and settings are applied. */
    viewId: z.uuid(),
    /** The group of the chart whose rows are listed. */
    groupId: z.string().max(DatabaseValidation.maxTextLength),
    /** Only rows whose title, text or choice names contain this text. */
    query,
    /** The maximum number of rows returned. */
    limit: z.number().int().min(1).max(100).optional(),
  }),
});

export type DatabaseRowsChartRowsReq = z.infer<
  typeof DatabaseRowsChartRowsSchema
>;

export const DatabaseRowsExportSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
    /** Filters to apply, as in the view being exported. */
    filters: filters.optional(),
    /** How the filters are combined, defaults to and. */
    filterOperator: filterOperator.optional(),
    /** Sorts to apply, as in the view being exported. */
    sorts: sorts.optional(),
    /** Only rows whose title, text or choice names contain this text. */
    query,
    /** The properties to write as columns, in order. Defaults to all. */
    propertyIds: z
      .array(z.uuid())
      .max(DatabaseValidation.maxProperties)
      .optional(),
    /** The format of the file, defaults to csv. */
    format: z.enum(["csv", "xlsx"]).optional(),
  }),
});

export type DatabaseRowsExportReq = z.infer<typeof DatabaseRowsExportSchema>;

export const DatabaseRowsImportSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
    /** The rows to create, with values already converted for their property. */
    rows: z
      .array(
        z.object({
          /**
           * The id to give the row. A row that was already imported with this
           * id is skipped, so that a request can safely be sent again.
           */
          id: z.uuid().optional(),
          title: z.string().max(DocumentValidation.maxTitleLength),
          values,
        })
      )
      .min(1)
      .max(DatabaseValidation.maxImportBatch)
      .refine(
        (rows) => {
          const ids = rows.flatMap((row) => row.id ?? []);
          return new Set(ids).size === ids.length;
        },
        { error: "The ids of the rows must be different" }
      ),
  }),
});

export type DatabaseRowsImportReq = z.infer<typeof DatabaseRowsImportSchema>;

export const DatabaseRowsParseSpreadsheetSchema = BaseSchema.extend({
  body: z.object({
    /** The database the rows of the spreadsheet are to be imported into. */
    databaseId: z.uuid(),
  }),
});

export type DatabaseRowsParseSpreadsheetReq = z.infer<
  typeof DatabaseRowsParseSpreadsheetSchema
>;

export const DocumentPropertiesListSchema = BaseSchema.extend({
  body: z.object({
    documentId: z.uuid(),
  }),
});

export type DocumentPropertiesListReq = z.infer<
  typeof DocumentPropertiesListSchema
>;

export const DocumentPropertiesUpdateSchema = BaseSchema.extend({
  body: z.object({
    documentId: z.uuid(),
    values,
  }),
});

export type DocumentPropertiesUpdateReq = z.infer<
  typeof DocumentPropertiesUpdateSchema
>;

export const DatabaseRowTemplatesListSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
  }),
});

export type DatabaseRowTemplatesListReq = z.infer<
  typeof DatabaseRowTemplatesListSchema
>;

export const DatabaseRowTemplatesCreateSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
    name,
    title: z.string().max(DocumentValidation.maxTitleLength).nullish(),
    icon: zodIconType().nullish(),
    values: values.optional(),
    /** The Outline document template used as the body of new rows. */
    templateId: z.uuid().nullish(),
    isDefault: z.boolean().optional(),
    index: index.optional(),
  }),
});

export type DatabaseRowTemplatesCreateReq = z.infer<
  typeof DatabaseRowTemplatesCreateSchema
>;

export const DatabaseRowTemplatesUpdateSchema = BaseSchema.extend({
  body: z.object({
    id: z.uuid(),
    name: name.optional(),
    title: z.string().max(DocumentValidation.maxTitleLength).nullish(),
    icon: zodIconType().nullish(),
    values: values.optional(),
    templateId: z.uuid().nullish(),
    isDefault: z.boolean().optional(),
    index: index.optional(),
  }),
});

export type DatabaseRowTemplatesUpdateReq = z.infer<
  typeof DatabaseRowTemplatesUpdateSchema
>;

export const DatabaseRowTemplatesDeleteSchema = BaseSchema.extend({
  body: z.object({
    id: z.uuid(),
  }),
});

export type DatabaseRowTemplatesDeleteReq = z.infer<
  typeof DatabaseRowTemplatesDeleteSchema
>;

/** What starts an automation. */
const AutomationTriggerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("row_created") }),
  z.object({
    type: z.literal("values_changed"),
    propertyId: z.uuid(),
    filter: FilterSchema.optional(),
  }),
]);

const automationName = z
  .string()
  .trim()
  .min(1)
  .max(DatabaseFeatureValidation.maxAutomationNameLength);

export const DatabaseAutomationsListSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
  }),
});

export type DatabaseAutomationsListReq = z.infer<
  typeof DatabaseAutomationsListSchema
>;

export const DatabaseAutomationsCreateSchema = BaseSchema.extend({
  body: z.object({
    databaseId: z.uuid(),
    name: automationName,
    enabled: z.boolean().optional(),
    trigger: AutomationTriggerSchema,
    actions,
    index: index.optional(),
  }),
});

export type DatabaseAutomationsCreateReq = z.infer<
  typeof DatabaseAutomationsCreateSchema
>;

export const DatabaseAutomationsUpdateSchema = BaseSchema.extend({
  body: z.object({
    id: z.uuid(),
    name: automationName.optional(),
    enabled: z.boolean().optional(),
    trigger: AutomationTriggerSchema.optional(),
    actions: actions.optional(),
    index: index.optional(),
  }),
});

export type DatabaseAutomationsUpdateReq = z.infer<
  typeof DatabaseAutomationsUpdateSchema
>;

export const DatabaseAutomationsDeleteSchema = BaseSchema.extend({
  body: z.object({
    id: z.uuid(),
  }),
});

export type DatabaseAutomationsDeleteReq = z.infer<
  typeof DatabaseAutomationsDeleteSchema
>;

export const DatabaseCalendarFeedsListSchema = BaseSchema.extend({
  body: z.object({
    /** The calendar view whose feeds of the user are listed. */
    viewId: z.uuid(),
  }),
});

export type DatabaseCalendarFeedsListReq = z.infer<
  typeof DatabaseCalendarFeedsListSchema
>;

export const DatabaseCalendarFeedsCreateSchema = BaseSchema.extend({
  body: z.object({
    /**
     * The calendar view to publish. A feed the user already has for the view
     * is given a new token.
     */
    viewId: z.uuid(),
  }),
});

export type DatabaseCalendarFeedsCreateReq = z.infer<
  typeof DatabaseCalendarFeedsCreateSchema
>;

export const DatabaseCalendarFeedsDeleteSchema = BaseSchema.extend({
  body: z.object({
    id: z.uuid(),
  }),
});

export type DatabaseCalendarFeedsDeleteReq = z.infer<
  typeof DatabaseCalendarFeedsDeleteSchema
>;
