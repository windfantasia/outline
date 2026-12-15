/**
 * Types for collection databases: properties defined on a collection, the
 * values documents hold for them, and the saved views that display them.
 */

/** The kind of value a database property holds. */
export enum DatabasePropertyType {
  Text = "text",
  Number = "number",
  Select = "select",
  MultiSelect = "multi_select",
  Date = "date",
  Person = "person",
  Checkbox = "checkbox",
  Url = "url",
  Relation = "relation",
  Status = "status",
  Email = "email",
  Phone = "phone",
  CreatedTime = "created_time",
  CreatedBy = "created_by",
  UpdatedTime = "updated_time",
  UpdatedBy = "updated_by",
  UniqueId = "unique_id",
  File = "file",
  Rollup = "rollup",
  Formula = "formula",
  /**
   * A button that runs actions on the row it is clicked on. A button holds no
   * value, its actions and label are stored in the options of the property.
   */
  Button = "button",
}

/** The layout a database view displays its rows in. */
export enum DatabaseViewType {
  Table = "table",
  Board = "board",
  Calendar = "calendar",
  Timeline = "timeline",
  List = "list",
  Gallery = "gallery",
  /** A chart of the rows, grouped and aggregated by the settings of the view. */
  Chart = "chart",
  /** A form that creates a row from the answers to its questions. */
  Form = "form",
}

/** The group a choice of a status property belongs to. */
export type DatabaseStatusGroup = "todo" | "in_progress" | "done";

/** A choice of a select, multi-select or status property. */
export type DatabasePropertyChoice = {
  /** Unique identifier of the choice, a UUID. */
  id: string;
  /** Display name of the choice. */
  name: string;
  /** Color of the choice as a hex value. */
  color?: string;
  /** The group of the choice, only used by status properties. */
  group?: DatabaseStatusGroup;
};

/** Type specific settings of a database property. */
export type DatabasePropertyOptions = {
  /** The choices of a select or multi-select property, in display order. */
  choices?: DatabasePropertyChoice[];
  /** How a number property is displayed. */
  numberFormat?: "plain" | "comma" | "percent";
  /** Whether a date property may include a time of day. */
  includeTime?: boolean;
  /** Whether a date property may hold a range with a different end. */
  allowRange?: boolean;
  /** The prefix displayed before the number of a unique id property. */
  prefix?: string;
  /**
   * The database a relation property refers to. When unset, the relation
   * refers to the database the property belongs to.
   */
  relationDatabaseId?: string;
  /**
   * The id of the paired property of a two-way relation, which belongs to the
   * database the relation refers to.
   */
  relatedPropertyId?: string;
  /** The relation property a rollup property reads the related rows of. */
  rollupRelationPropertyId?: string;
  /**
   * The property of the related rows a rollup property reads, either the id of
   * a property of the related collection or "title".
   */
  rollupTargetPropertyId?: string;
  /** The calculation a rollup property applies to the values it reads. */
  rollupCalculation?: DatabaseRollupCalculation;
  /**
   * The formula of a formula property, as text. Properties are referenced by
   * id, as in prop("<property id>"), and the title as prop("title"). The
   * display of a number result is set by numberFormat.
   */
  formula?: string;
  /** The actions a button property runs when it is clicked, in order. */
  actions?: DatabaseAction[];
  /** The text shown on a button property, the name of the property when unset. */
  label?: string;
};

/** The value of a date property. */
export type DatabaseDateValue = {
  /**
   * The first day as YYYY-MM-DD when `time` is false, otherwise an ISO 8601
   * timestamp.
   */
  start: string;
  /** The last day or moment, inclusive. Equal to `start` when omitted. */
  end?: string;
  /** Whether the value includes a time of day. */
  time?: boolean;
};

/** A file held by a file property, which refers to an attachment. */
export type DatabaseFileValue = {
  /** The id of the attachment that stores the file. */
  id: string;
  /** The name of the file. */
  name: string;
  /** The MIME type of the file. */
  contentType: string;
  /** The size of the file in bytes. */
  size: number;
};

/**
 * The value a document holds for a property, by property type. The value of a
 * relation property is an array of ids of documents in the collection it
 * refers to.
 * The value of a file property is an array of DatabaseFileValue, which is
 * deliberately not a member of this union.
 */
export type DatabasePropertyValue =
  | string
  | number
  | boolean
  | string[]
  | DatabaseDateValue;

/** The operators available to filter rows with. */
export enum DatabaseFilterOperator {
  Is = "is",
  IsNot = "is_not",
  Contains = "contains",
  IsEmpty = "is_empty",
  IsNotEmpty = "is_not_empty",
  GreaterThan = "gt",
  LessThan = "lt",
  Before = "before",
  After = "after",
  Within = "within",
}

/** Fields of the document itself that rows can be filtered and sorted by. */
export enum DatabaseRowField {
  Title = "title",
  CreatedAt = "createdAt",
  UpdatedAt = "updatedAt",
  CreatedBy = "createdById",
}

/** A single condition rows must match. */
export type DatabaseFilter = {
  /** The property to filter by. Exactly one of propertyId and field is set. */
  propertyId?: string;
  /** The document field to filter by. */
  field?: DatabaseRowField;
  /** The comparison to apply. */
  operator: DatabaseFilterOperator;
  /** The value to compare with, not used by the empty operators. */
  value?: string | number | boolean | { start: string; end: string };
};

/**
 * A group of conditions combined with one operator. Groups can be nested
 * inside other groups up to DatabaseValidation.maxFilterDepth levels,
 * counting the top level list.
 */
export type DatabaseFilterGroup = {
  /** How the conditions of the group are combined. */
  operator: "and" | "or";
  /** The conditions and nested groups of the group. */
  filters: DatabaseFilterItem[];
};

/** An entry of a list of filters, either a condition or a group of them. */
export type DatabaseFilterItem = DatabaseFilter | DatabaseFilterGroup;

/** The calculations that can be shown in the footer of a table column. */
export enum DatabaseCalculation {
  CountAll = "count_all",
  CountValues = "count_values",
  CountEmpty = "count_empty",
  CountUnique = "count_unique",
  CountNotEmpty = "count_not_empty",
  PercentEmpty = "percent_empty",
  PercentNotEmpty = "percent_not_empty",
  Sum = "sum",
  Average = "average",
  Min = "min",
  Max = "max",
  Median = "median",
  Range = "range",
  Checked = "checked",
  Unchecked = "unchecked",
  PercentChecked = "percent_checked",
  PercentUnchecked = "percent_unchecked",
}

/** The calculations a rollup property can apply to the values it reads. */
export type DatabaseRollupCalculation = "show_original" | DatabaseCalculation;

/**
 * The result of a rollup, in a shape that can be displayed as it is. Null is
 * used instead of a result when there is nothing to show.
 */
export type DatabaseRollupValue =
  | {
      /** The values of the related rows, as text. */
      kind: "items";
      items: { text: string; color?: string }[];
    }
  | { kind: "number"; value: number }
  | { kind: "percent"; value: number }
  | { kind: "date"; value: DatabaseDateValue };

/**
 * The result of a formula, in a shape that can be displayed as it is. Null is
 * used instead of a result when the formula gives no value.
 */
export type DatabaseFormulaValue =
  | { kind: "number"; value: number }
  | { kind: "text"; value: string }
  | { kind: "boolean"; value: boolean }
  | { kind: "date"; value: DatabaseDateValue }
  | {
      /** A calculation failed, for example by a division by zero. */
      kind: "error";
      message: string;
    };

/** A document a relation value refers to, as needed to display it. */
export type DatabaseRelatedDocument = {
  /** The id of the document. */
  id: string;
  /** The title of the document. */
  title: string;
  /** The icon of the document, if any. */
  icon?: string | null;
  /** The color of the icon of the document, if any. */
  color?: string | null;
  /** The collection the document belongs to. */
  collectionId: string;
  /** The path of the document in the app. */
  path: string;
};

/** A single sort applied to rows. */
export type DatabaseSort = {
  /** The property to sort by. Exactly one of propertyId and field is set. */
  propertyId?: string;
  /** The document field to sort by. */
  field?: DatabaseRowField;
  /** The direction of the sort. */
  direction: "asc" | "desc";
};

/** A template for new rows of a database. */
export type DatabaseRowTemplate = {
  /** Unique identifier of the template, a UUID. */
  id: string;
  /** The database the template belongs to. */
  databaseId: string;
  /** The name the template is listed by. */
  name: string;
  /** The title given to rows created from the template, if any. */
  title: string | null;
  /** The icon given to rows created from the template, if any. */
  icon: string | null;
  /** The property values given to rows created from the template. */
  values: Record<string, unknown>;
  /** The Outline document template used as the body of new rows, if any. */
  templateId: string | null;
  /** Whether new rows are created from this template by default. */
  isDefault: boolean;
  /** The fractional index that orders the template in the list. */
  index: string;
};

/** The saved settings of a database view. */
export type DatabaseViewConfig = {
  /** Conditions and groups of conditions rows must match to be displayed. */
  filters?: DatabaseFilterItem[];
  /** How the top level filters are combined, and when unset it is and. */
  filterOperator?: "and" | "or";
  /** Sorts applied to rows, in order of precedence. */
  sorts?: DatabaseSort[];
  /** The property rows are grouped by, for the board and timeline. */
  groupByPropertyId?: string;
  /** The properties displayed, in order. */
  visiblePropertyIds?: string[];
  /**
   * Column widths of the table in pixels, keyed by property id. The key
   * "title" sets the width of the title column.
   */
  columnWidths?: Record<string, number>;
  /**
   * The calculation shown in the footer of a table column, keyed by property
   * id or "title".
   */
  calculations?: Record<string, DatabaseCalculation>;
  /** Whether the table shows sub documents below their parent. */
  subItems?: boolean;
  /** The date property the calendar and timeline are laid out by. */
  datePropertyId?: string;
  /** Settings of the timeline. */
  timeline?: {
    /**
     * The period in sight, and when unset it is month. Views stored earlier
     * can hold "day", which is displayed as month.
     */
    zoom?: "hours" | "day" | "week" | "biweek" | "month" | "quarter" | "year";
    /** Whether the table of titles is shown, and when unset it is. */
    showTable?: boolean;
    showWeekends?: boolean;
    /** The relation property drawn as arrows between rows, none when unset. */
    dependencyPropertyId?: string;
    /**
     * Whether a row is moved by the same number of days when the end of a row
     * it depends on is pushed back.
     */
    autoShift?: boolean;
    /** The property the timeline rows are split into sections by. */
    sectionPropertyId?: string;
    /**
     * The properties shown as columns of the table beside the timeline, in
     * order. When unset only the title is shown.
     */
    tablePropertyIds?: string[];
    /**
     * The sections that are hidden, by section id: the id of a choice, or
     * "none" for the rows without a value.
     */
    hiddenSectionIds?: string[];
    /**
     * The order of the sections, by section id as in hiddenSectionIds.
     * Sections that are not listed follow in the order of their property.
     */
    sectionOrder?: string[];
  };
  /** Settings of the board. */
  board?: DatabaseBoardConfig;
  /** How a row is opened, and when unset it is side. */
  openIn?: "side" | "center" | "full";
  /** Settings of the gallery. */
  gallery?: {
    /**
     * What the card preview shows, and when unset it is content. "files"
     * shows the first image of the file property previewPropertyId.
     */
    preview?: "content" | "files" | "none";
    /** The file property whose first image is the preview of a card. */
    previewPropertyId?: string;
    /** The size of a card, and when unset it is medium. */
    cardSize?: "small" | "medium" | "large";
  };
  /** Settings of the calendar. */
  calendar?: {
    /** The period displayed, and when unset it is month. */
    mode?: "month" | "week";
  };
  /**
   * Rules that color rows, at most maxDatabaseColorRules. The first rule whose
   * condition a row matches gives the row its color.
   */
  colorRules?: DatabaseColorRule[];
  /**
   * Whether the view belongs to an embed in the text of a document. A linked
   * view is not listed among the tabs and in the sidebar.
   */
  linked?: boolean;
  /**
   * The row template new rows of the view start from. When unset it is the
   * default template of the database, null starts from an empty page, and a
   * template that was deleted falls back to the default of the database.
   */
  defaultRowTemplateId?: string | null;
  /** Settings of the chart. */
  chart?: DatabaseChartConfig;
  /** Settings of the form. */
  form?: DatabaseFormConfig;
};

/** The id of the group of rows that have no value for the grouping property. */
export const DatabaseNoValueGroupId = "none";

/**
 * The id of the group of a chart that holds the rows of the groups beyond
 * DatabaseFeatureValidation.maxChartGroups.
 */
export const DatabaseOtherGroupId = "other";

/** Settings of a board view. */
export type DatabaseBoardConfig = {
  /**
   * The groups that are hidden, by group id: the id of a choice, or "none"
   * for the rows without a value.
   */
  hiddenGroupIds?: string[];
  /** Whether groups without rows are hidden. */
  hideEmptyGroups?: boolean;
  /** The groups that are collapsed, by group id as in hiddenGroupIds. */
  collapsedGroupIds?: string[];
  /**
   * The select or status property the groups are split into sub groups by,
   * which is not the property of groupByPropertyId.
   */
  subGroupPropertyId?: string;
  /** The sub groups that are collapsed, by group id as in hiddenGroupIds. */
  collapsedSubGroupIds?: string[];
};

/** A rule that colors the rows that match a condition. */
export type DatabaseColorRule = {
  /** The condition rows must match. */
  filter: DatabaseFilter;
  /** The color of the rows, one of the colors of the choices as a hex value. */
  color: string;
};

/**
 * A value an action writes to a property: a value as the property stores it,
 * the moment the action runs for a date property, or the user the action
 * runs for for a person property.
 */
export type DatabaseActionValue =
  | DatabasePropertyValue
  | { $now: true }
  | { $actor: true };

/** An action run by a button or an automation. */
export type DatabaseAction =
  | {
      /** Writes values to the row the action runs on. */
      type: "set_values";
      /** The values to write by property id, where null clears the value. */
      values: Record<string, DatabaseActionValue | null>;
    }
  | {
      /** Creates a row in a database. */
      type: "create_row";
      /** The database the row is created in. */
      databaseId: string;
      /** The title of the new row, if any. */
      title?: string;
      /** The values of the new row by property id of that database. */
      values?: Record<string, DatabaseActionValue>;
    }
  | {
      /** Sends a notification in the app. */
      type: "notify";
      /** The users to notify. */
      userIds?: string[];
      /** A person property of the row whose users are notified as well. */
      personPropertyId?: string;
      /** The text of the notification, shown as plain text. */
      message: string;
    };

/** What starts an automation of a database. */
export type DatabaseAutomationTrigger =
  | {
      /** A row is created in the database. */
      type: "row_created";
    }
  | {
      /** The value of a property of a row changes. */
      type: "values_changed";
      /** The property whose value is watched. */
      propertyId: string;
      /** A condition the row must match after the change, if any. */
      filter?: DatabaseFilter;
    };

/** An automation of a database: actions run when a trigger occurs. */
export type DatabaseAutomation = {
  /** Unique identifier of the automation, a UUID. */
  id: string;
  /** The database the automation belongs to. */
  databaseId: string;
  /** The name the automation is listed by. */
  name: string;
  /** Whether the automation runs. */
  enabled: boolean;
  /** What starts the automation. */
  trigger: DatabaseAutomationTrigger;
  /** The actions run in order when the automation starts. */
  actions: DatabaseAction[];
  /** The fractional index that orders the automation in the list. */
  index: string;
  /** The user who created the automation. */
  createdById: string;
  /** When the automation was created, as an ISO 8601 timestamp. */
  createdAt: string;
  /** When the automation was last changed, as an ISO 8601 timestamp. */
  updatedAt: string;
};

/** Settings of a chart view. */
export type DatabaseChartConfig = {
  /** The kind of chart. */
  kind: "bar" | "horizontal_bar" | "line" | "donut";
  /**
   * The property the rows are grouped by, one of the types of
   * DatabaseChartGroupTypes. When unset all rows form one group.
   */
  groupPropertyId?: string;
  /** The period dates are grouped by, and when unset it is month. */
  dateUnit?: "day" | "week" | "month" | "quarter" | "year";
  /** The calculation applied to each group, and when unset it is count. */
  calculation?: "count" | "sum" | "average" | "min" | "max";
  /** The number property the calculation reads, unused by count. */
  valuePropertyId?: string;
  /** Whether the value of each group is shown on the chart. */
  showValues?: boolean;
  /** The order of the groups, and when unset it is group. */
  sort?: "group" | "asc" | "desc";
};

/** The property types a chart can group rows by. */
export const DatabaseChartGroupTypes: readonly DatabasePropertyType[] = [
  DatabasePropertyType.Text,
  DatabasePropertyType.Select,
  DatabasePropertyType.MultiSelect,
  DatabasePropertyType.Status,
  DatabasePropertyType.Person,
  DatabasePropertyType.Checkbox,
  DatabasePropertyType.Date,
  DatabasePropertyType.Url,
  DatabasePropertyType.Email,
  DatabasePropertyType.Phone,
  DatabasePropertyType.CreatedTime,
  DatabasePropertyType.CreatedBy,
  DatabasePropertyType.UpdatedTime,
  DatabasePropertyType.UpdatedBy,
];

/** A question of a form view, which fills one property of the new row. */
export type DatabaseFormQuestion = {
  /** The property the answer is written to, a property id or "title". */
  propertyId: string;
  /** The question shown, the name of the property when unset. */
  label?: string;
  /** A description shown below the question. */
  help?: string;
  /** Whether the question must be answered. */
  required?: boolean;
};

/** Settings of a form view. */
export type DatabaseFormConfig = {
  /** The title of the form, the name of the view when unset. */
  title?: string;
  /** A description shown above the questions. */
  description?: string;
  /** The questions of the form, in order. */
  questions: DatabaseFormQuestion[];
  /** The text of the submit button. */
  submitLabel?: string;
  /** The message shown after the form is submitted. */
  successMessage?: string;
};

/** A group of rows of a chart and the value calculated for it. */
export type DatabaseChartGroup = {
  /**
   * The id of the group: the id of a choice or user, the value itself, the
   * first day of a period as YYYY-MM-DD, DatabaseNoValueGroupId for the rows
   * without a value or DatabaseOtherGroupId for the remaining groups.
   */
  id: string;
  /** The name the group is shown by. */
  name: string;
  /** The color of the group as a hex value, if any. */
  color?: string | null;
  /** The value calculated for the group, null if there is nothing to calculate. */
  value: number | null;
  /** The number of rows in the group. */
  count: number;
};

/** The result of the aggregation of the rows of a chart. */
export type DatabaseAggregateResult = {
  /** The groups of the chart, in the order of the chart. */
  groups: DatabaseChartGroup[];
  /** The number of rows that match the conditions of the view. */
  total: number;
};

/** A calendar feed that publishes a calendar view as an iCalendar file. */
export type DatabaseCalendarFeed = {
  /** Unique identifier of the feed, a UUID. */
  id: string;
  /** The calendar view the feed publishes. */
  viewId: string;
  /** The database of the view. */
  databaseId: string;
  /** When the feed was created, as an ISO 8601 timestamp. */
  createdAt: string;
};

/** Limits that apply to actions, automations, charts, forms and feeds. */
export const DatabaseFeatureValidation = {
  /** The maximum number of actions of a button or an automation. */
  maxActions: 10,
  /** The maximum length of the message of a notify action. */
  maxMessageLength: 1000,
  /** The maximum number of users a notify action names. */
  maxNotifyUsers: 50,
  /** The maximum length of the label of a button. */
  maxButtonLabelLength: 100,
  /** The maximum length of the name of an automation. */
  maxAutomationNameLength: 255,
  /** The maximum number of automations of a database. */
  maxAutomations: 50,
  /** The maximum number of groups of a chart, the rest are combined. */
  maxChartGroups: 200,
  /** The maximum number of questions of a form. */
  maxFormQuestions: 100,
  /** The maximum length of the title of a form or the label of a question. */
  maxFormTitleLength: 200,
  /** The maximum length of a description, help or success message of a form. */
  maxFormTextLength: 1000,
  /** The maximum length of the text of the submit button of a form. */
  maxFormSubmitLabelLength: 100,
  /** The maximum number of events of a calendar feed. */
  maxFeedEvents: 2000,
};
