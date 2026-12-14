import { z } from "zod";
import {
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseRowField,
  DatabaseViewType,
} from "@shared/types";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import { DocumentValidation } from "@shared/validations";
import { BaseSchema } from "@server/routes/api/schema";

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

const PropertyOptionsSchema = z.object({
  choices: z.array(ChoiceSchema).max(DatabaseValidation.maxChoices).optional(),
  numberFormat: z.enum(["plain", "comma", "percent"]).optional(),
  includeTime: z.boolean().optional(),
  allowRange: z.boolean().optional(),
  prefix: z.string().max(100).optional(),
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

const filters = z.array(FilterSchema).max(DatabaseValidation.maxConditions);

const sorts = z.array(SortSchema).max(DatabaseValidation.maxConditions);

const ViewConfigSchema = z.object({
  filters: filters.optional(),
  sorts: sorts.optional(),
  groupByPropertyId: z.uuid().optional(),
  visiblePropertyIds: z
    .array(z.uuid())
    .max(DatabaseValidation.maxProperties)
    .optional(),
  columnWidths: z
    .record(z.string().max(40), z.number().min(40).max(2000))
    .optional(),
  datePropertyId: z.uuid().optional(),
  timeline: z
    .object({
      zoom: z.enum(["day", "week", "month", "quarter"]).optional(),
      showWeekends: z.boolean().optional(),
      dependencyPropertyId: z.uuid().optional(),
      autoShift: z.boolean().optional(),
    })
    .optional(),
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

export const DatabasePropertiesListSchema = BaseSchema.extend({
  body: z.object({
    collectionId: z.uuid(),
  }),
});

export type DatabasePropertiesListReq = z.infer<
  typeof DatabasePropertiesListSchema
>;

export const DatabasePropertiesCreateSchema = BaseSchema.extend({
  body: z.object({
    collectionId: z.uuid(),
    name,
    type: z.enum(DatabasePropertyType),
    options: PropertyOptionsSchema.optional(),
    index: index.optional(),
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
    collectionId: z.uuid(),
  }),
});

export type DatabaseViewsListReq = z.infer<typeof DatabaseViewsListSchema>;

export const DatabaseViewsCreateSchema = BaseSchema.extend({
  body: z.object({
    collectionId: z.uuid(),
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
      collectionId: z.uuid(),
      /** A saved view to take the filters, sorts and date property from. */
      viewId: z.uuid().optional(),
      /** Filters to apply instead of those of the view. */
      filters: filters.optional(),
      /** Sorts to apply instead of those of the view. */
      sorts: sorts.optional(),
      /** The date property that range and withoutDate apply to. */
      datePropertyId: z.uuid().optional(),
      /** Only rows whose date overlaps this period are returned. */
      range: RangeSchema.optional(),
      /** Only rows that have no date are returned. */
      withoutDate: z.boolean().optional(),
    })
    .refine((val) => !(val.range && val.withoutDate), {
      error: "range and withoutDate cannot be used together",
    }),
});

export type DatabaseRowsQueryReq = z.infer<typeof DatabaseRowsQuerySchema>;

export const DatabaseRowsCreateSchema = BaseSchema.extend({
  body: z.object({
    collectionId: z.uuid(),
    title: z.string().max(DocumentValidation.maxTitleLength).optional(),
    parentDocumentId: z.uuid().optional(),
    values: values.optional(),
  }),
});

export type DatabaseRowsCreateReq = z.infer<typeof DatabaseRowsCreateSchema>;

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
