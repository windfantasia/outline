import { action, makeObservable, observable, runInAction } from "mobx";
import {
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseRowField,
  DatabaseViewType,
  type DatabaseAction,
  type DatabaseAggregateResult,
  type DatabaseAutomation,
  type DatabaseAutomationTrigger,
  type DatabaseCalculation,
  type DatabaseCalendarFeed,
  type DatabaseFilterItem,
  type DatabaseFormulaValue,
  type DatabasePropertyOptions,
  type DatabasePropertyValue,
  type DatabaseRelatedDocument,
  type DatabaseRollupValue,
  type DatabaseRowTemplate,
  type DatabaseSort,
  type DatabaseViewConfig,
} from "@shared/types";
import type { JSONValue } from "@shared/types/prosemirror";
import { client } from "~/utils/ApiClient";
import Logger from "~/utils/Logger";
import type Document from "~/models/Document";
import { resolveRowTemplateId } from "./databaseRowTemplates";
import type RootStore from "./RootStore";

/** A property defined on a database. */
export type DatabaseProperty = {
  id: string;
  databaseId: string;
  name: string;
  type: DatabasePropertyType;
  options: DatabasePropertyOptions;
  index: string | null;
};

/** A saved view of a database. */
export type DatabaseView = {
  id: string;
  databaseId: string;
  name: string;
  type: DatabaseViewType;
  config: DatabaseViewConfig;
  index: string | null;
};

/** A database, which is a document, as listed by the API. */
export type DatabaseSummary = {
  /** The id of the database, the same as the id of its document. */
  id: string;
  /** The collection the database document belongs to. */
  collectionId: string;
  /** The parent of the database document, if any. */
  parentDocumentId: string | null;
  title: string;
  icon: string | null;
  /** The path of the database document in the app. */
  url: string;
  /** A short plain text description of the database. */
  description: string | null;
};

/** A database as the API lists it, with its views. */
type ListedDatabase = DatabaseSummary & { views?: DatabaseView[] };

/** The value a document holds for a property, as sent by the API. */
type PresentedValue = {
  documentId: string;
  propertyId: string;
  value:
    | DatabasePropertyValue
    | DatabaseRollupValue
    | DatabaseFormulaValue
    | null;
};

/** The payload of a value change, from the API or a websocket message. */
export type ValuesChange = {
  documentId: string;
  values: PresentedValue[];
  clearedPropertyIds: string[];
};

type RowsQuery = {
  filters?: DatabaseFilterItem[];
  /** How the top level filters are combined, "and" when unset. */
  filterOperator?: "and" | "or";
  sorts?: DatabaseSort[];
  /** The date property that range applies to. */
  datePropertyId?: string;
  /** Only rows whose date overlaps these days are returned. */
  range?: { start: string; end: string };
  /** Only rows without a value of the date property are returned. */
  withoutDate?: boolean;
  /** Only rows whose title, text or choice names contain this text. */
  query?: string;
  offset?: number;
  limit?: number;
};

/** The attributes of a row template that can be written. */
type RowTemplateAttrs = {
  title?: string | null;
  icon?: string | null;
  values?: Record<string, JSONValue>;
  /** The Outline template used as the body of new rows. */
  templateId?: string | null;
};

/** Tells a computed result from a stored value, which never has a kind. */
const isComputedValue = (
  value: PresentedValue["value"]
): value is DatabaseRollupValue | DatabaseFormulaValue =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  "kind" in value;

const valueKey = (documentId: string, propertyId: string) =>
  `${documentId}:${propertyId}`;

const byIndex = <T extends { index: string | null }>(a: T, b: T) =>
  (a.index ?? "") < (b.index ?? "")
    ? -1
    : (a.index ?? "") > (b.index ?? "")
      ? 1
      : 0;

/**
 * Holds the databases, their properties, views and property values.
 * Values are written optimistically and reverted if the request fails.
 */
export default class DatabaseStore {
  /** Databases by id, which is the id of the database document. */
  @observable
  databases = new Map<string, DatabaseSummary>();

  /**
   * The collections whose databases were requested by fetchDatabasesIfNeeded,
   * "all" when they were requested for every collection at once.
   */
  private databaseCollections = new Set<string>();

  /**
   * The collections for which a request by fetchDatabasesIfNeeded has ended,
   * also when it failed.
   */
  @observable
  private settledCollections = new Set<string>();

  /** The databases that discoverDatabase is loading. */
  private discovering = new Set<string>();

  /**
   * The database each document is a row of, by document id. Null for a
   * document known not to be a row.
   */
  @observable.shallow
  rowDatabases = new Map<string, string | null>();

  /** Properties by database id, in display order. */
  @observable
  properties = new Map<string, DatabaseProperty[]>();

  /** Views by database id, in display order. */
  @observable
  views = new Map<string, DatabaseView[]>();

  /** Row templates by database id, in display order. */
  @observable
  rowTemplates = new Map<string, DatabaseRowTemplate[]>();

  /** Values keyed by document and property id. */
  @observable.shallow
  values = new Map<string, DatabasePropertyValue>();

  /** Rollup results keyed by document and property id. */
  @observable.shallow
  rollups = new Map<string, DatabaseRollupValue>();

  /** Formula results keyed by document and property id. */
  @observable.shallow
  formulas = new Map<string, DatabaseFormulaValue>();

  /**
   * Counts the changes of a formula, which make the results of the rows that
   * are shown out of date. Lists of rows load again when it changes.
   */
  @observable
  formulaRevision = 0;

  /** Automations by database id. */
  @observable
  automations = new Map<string, DatabaseAutomation[]>();

  /** The documents that relation values refer to, by document id. */
  @observable.shallow
  related = new Map<string, DatabaseRelatedDocument>();

  private rootStore: RootStore;

  constructor(rootStore: RootStore) {
    this.rootStore = rootStore;
    makeObservable(this);
  }

  /**
   * Whether a document is a database document.
   *
   * @param documentId the id of the document.
   * @returns true if the document is a loaded database.
   */
  isDatabase(documentId: string): boolean {
    return this.databases.has(documentId);
  }

  /**
   * Returns the database a document is a row of.
   *
   * @param documentId the id of the document.
   * @returns the id of the database, or undefined if it is not known or the
   * document is not a row.
   */
  databaseIdFor(documentId: string): string | undefined {
    return this.rowDatabases.get(documentId) ?? undefined;
  }

  /**
   * Returns the loaded rows of a database: its descendants whose nearest
   * database ancestor is the database itself.
   *
   * @param databaseId the database.
   * @returns the documents that are rows of the database.
   */
  rowDocumentsOf(databaseId: string): Document[] {
    return this.rootStore.documents.all.filter(
      (document) => this.nearestDatabaseId(document) === databaseId
    );
  }

  /**
   * Returns the properties of a database.
   *
   * @param databaseId the database to return properties of.
   * @returns the properties in display order, empty until they are fetched.
   */
  propertiesFor(databaseId: string): DatabaseProperty[] {
    return this.properties.get(databaseId) ?? [];
  }

  /**
   * Returns the views of a database that are listed among its tabs, which
   * leaves out the linked views that belong to embeds in documents.
   *
   * @param databaseId the database to return views of.
   * @returns the views in display order, empty until they are fetched.
   */
  viewsFor(databaseId: string): DatabaseView[] {
    return this.allViewsFor(databaseId).filter((view) => !view.config.linked);
  }

  /**
   * Returns every view of a database, including the linked views that belong
   * to embeds in documents.
   *
   * @param databaseId the database to return views of.
   * @returns the views in display order, empty until they are fetched.
   */
  allViewsFor(databaseId: string): DatabaseView[] {
    return this.views.get(databaseId) ?? [];
  }

  /**
   * Returns the row templates of a database.
   *
   * @param databaseId the database to return templates of.
   * @returns the templates in display order, empty until they are fetched.
   */
  rowTemplatesFor(databaseId: string): DatabaseRowTemplate[] {
    return this.rowTemplates.get(databaseId) ?? [];
  }

  /**
   * Returns the template new rows of a database are created from.
   *
   * @param databaseId the database.
   * @returns the default template, or undefined if there is none.
   */
  defaultRowTemplateFor(databaseId: string): DatabaseRowTemplate | undefined {
    return this.rowTemplatesFor(databaseId).find((item) => item.isDefault);
  }

  /**
   * Returns the value a document holds for a property.
   *
   * @param documentId the document.
   * @param propertyId the property.
   * @returns the value, or undefined if the document has none.
   */
  getValue(
    documentId: string,
    propertyId: string
  ): DatabasePropertyValue | undefined {
    return this.values.get(valueKey(documentId, propertyId));
  }

  /**
   * Returns the result of a rollup property of a document.
   *
   * @param documentId the document.
   * @param propertyId the rollup property.
   * @returns the result, or undefined if there is none to show.
   */
  getRollup(
    documentId: string,
    propertyId: string
  ): DatabaseRollupValue | undefined {
    return this.rollups.get(valueKey(documentId, propertyId));
  }

  /**
   * Returns the result of a formula property of a document.
   *
   * @param documentId the document.
   * @param propertyId the formula property.
   * @returns the result, or undefined if there is none to show.
   */
  getFormula(
    documentId: string,
    propertyId: string
  ): DatabaseFormulaValue | undefined {
    return this.formulas.get(valueKey(documentId, propertyId));
  }

  /**
   * Returns a document that a relation value refers to.
   *
   * @param documentId the id of the document.
   * @returns the document, or undefined when it was not returned by the
   * server, for example because the user cannot read it.
   */
  relatedDocument(documentId: string): DatabaseRelatedDocument | undefined {
    return this.related.get(documentId);
  }

  /**
   * Loads the databases the user can read.
   *
   * @param collectionId limits the databases to those in this collection.
   * @returns the databases that were loaded.
   */
  async fetchDatabases(collectionId?: string): Promise<DatabaseSummary[]> {
    const res = await client.post(
      "/databases.list",
      collectionId ? { collectionId } : {}
    );
    const listed: ListedDatabase[] = res.data;
    return runInAction(() =>
      listed.map(({ views, ...summary }) => {
        this.databases.set(summary.id, summary);
        if (views) {
          this.views.set(summary.id, [...views].sort(byIndex));
        }
        return summary;
      })
    );
  }

  /**
   * Loads the databases of a collection, or of every collection the user can
   * read, unless that was done before.
   *
   * @param collectionId the collection to load the databases of, all of them
   * when left out.
   */
  async fetchDatabasesIfNeeded(collectionId?: string) {
    const key = collectionId ?? "all";
    if (this.databaseCollections.has(key)) {
      return;
    }
    runInAction(() => this.databaseCollections.add(key));
    try {
      await this.fetchDatabases(collectionId);
    } catch (err) {
      runInAction(() => this.databaseCollections.delete(key));
      throw err;
    } finally {
      runInAction(() => this.settledCollections.add(key));
    }
  }

  /**
   * Loads a database that is not known yet, such as one that someone else
   * just created. Its document would otherwise be shown as an empty one.
   *
   * @param databaseId the id of the database document.
   */
  async discoverDatabase(databaseId: string) {
    if (this.databases.has(databaseId) || this.discovering.has(databaseId)) {
      return;
    }
    this.discovering.add(databaseId);
    try {
      const res = await client.post("/databases.info", { id: databaseId });
      const { views, properties: _properties, ...summary } = res.data;
      runInAction(() => {
        this.databases.set(databaseId, summary);
        if (Array.isArray(views)) {
          this.views.set(databaseId, [...views].sort(byIndex));
        }
      });
    } catch (err) {
      // The database may be gone already, or not be accessible to the user.
      Logger.debug("store", "Could not load a new database", {
        databaseId,
        error: err,
      });
    } finally {
      this.discovering.delete(databaseId);
    }
  }

  /**
   * Loads the databases again that were loaded by fetchDatabasesIfNeeded, as
   * some may have been created while there was no connection to the server.
   */
  async refreshDatabases() {
    const keys = this.databaseCollections.has("all")
      ? ["all"]
      : [...this.databaseCollections];
    await Promise.all(
      keys.map((key) => this.fetchDatabases(key === "all" ? undefined : key))
    );
  }

  /**
   * Whether it is known which documents of a collection are databases, or
   * loading them has failed and is not waited for.
   *
   * @param collectionId the collection.
   * @returns false while the databases were not loaded yet.
   */
  hasSettledDatabases(collectionId: string): boolean {
    return (
      this.settledCollections.has(collectionId) ||
      this.settledCollections.has("all")
    );
  }

  /**
   * Updates the description of a database. The change is shown immediately
   * and reverted if the request fails.
   *
   * @param databaseId the database to update.
   * @param attrs the description, null removes it.
   * @throws the error of the request when it fails.
   */
  async updateDatabase(
    databaseId: string,
    attrs: { description: string | null }
  ): Promise<void> {
    const previous = this.databases.get(databaseId);
    if (previous) {
      runInAction(() =>
        this.databases.set(databaseId, { ...previous, ...attrs })
      );
    }
    try {
      const res = await client.post("/databases.update", {
        id: databaseId,
        ...attrs,
      });
      this.applyDatabaseUpdate({
        id: databaseId,
        description: res.data.description ?? null,
      });
    } catch (err) {
      if (previous) {
        runInAction(() => this.databases.set(databaseId, previous));
      }
      throw err;
    }
  }

  /**
   * Applies a change of the attributes of a database, from a response or a
   * websocket message. Databases that are not loaded are ignored.
   *
   * @param change the database and its new description.
   */
  @action
  applyDatabaseUpdate(change: { id: string; description: string | null }) {
    const database = this.databases.get(change.id);
    if (!database) {
      return;
    }
    this.databases.set(change.id, {
      ...database,
      description: change.description,
    });
  }

  /**
   * Creates a database document in a collection, with its default view. The
   * views and properties are added to the store.
   *
   * @param attrs the collection and parent to create the database in, and the
   * title, icon and first view.
   * @returns the created database with its views and properties.
   */
  async createDatabase(attrs: {
    collectionId: string;
    parentDocumentId?: string;
    title?: string;
    icon?: string;
    viewType?: DatabaseViewType;
    viewName?: string;
    datePropertyName?: string;
    statusPropertyName?: string;
    statusChoiceNames?: [string, string, string];
  }): Promise<
    DatabaseSummary & {
      documentId: string;
      views: DatabaseView[];
      properties: DatabaseProperty[];
    }
  > {
    const res = await client.post("/databases.create", attrs);
    this.addDatabase(res.data);
    return res.data;
  }

  /**
   * Turns a document into a database. The body of the document moves to the
   * first row, and the database is added to the store so that the document
   * is shown as a database right away.
   *
   * @param documentId the document to turn into a database.
   * @returns the database with its views and properties, and the id of the
   * row the body moved to, null when the document had no body.
   */
  async convertToDatabase(documentId: string): Promise<
    DatabaseSummary & {
      documentId: string;
      views: DatabaseView[];
      properties: DatabaseProperty[];
      rowDocumentId: string | null;
    }
  > {
    const res = await client.post("/databases.convert", { documentId });
    this.addDatabase(res.data);
    return res.data;
  }

  /**
   * Adds a database that was just created, with its views and properties.
   *
   * @param data the database as the API presents it.
   */
  @action
  private addDatabase(
    data: DatabaseSummary & {
      views: DatabaseView[];
      properties: DatabaseProperty[];
    }
  ) {
    const { views, properties, ...summary } = data;
    this.databases.set(summary.id, summary);
    this.views.set(summary.id, [...views].sort(byIndex));
    this.properties.set(summary.id, [...properties].sort(byIndex));
  }

  /**
   * Loads the properties of a database, without its views.
   *
   * @param databaseId the database to load.
   */
  async fetchProperties(databaseId: string) {
    const res = await client.post("/databaseProperties.list", {
      databaseId,
    });
    runInAction(() => {
      this.properties.set(databaseId, res.data);
    });
  }

  /**
   * Searches the rows of a database by title, to pick the target of a
   * relation. The rows are remembered as related documents.
   *
   * @param databaseId the database to search.
   * @param text the text the title contains, any row when empty.
   * @returns the rows that were found.
   */
  async searchRows(
    databaseId: string,
    text: string
  ): Promise<DatabaseRelatedDocument[]> {
    const title = text.trim();
    const { ids } = await this.fetchRows(databaseId, {
      filters: title
        ? [
            {
              field: DatabaseRowField.Title,
              operator: DatabaseFilterOperator.Contains,
              value: title,
            },
          ]
        : [],
      limit: 20,
    });
    return runInAction(() => {
      const found: DatabaseRelatedDocument[] = [];
      for (const id of ids) {
        const document = this.rootStore.documents.get(id);
        if (document) {
          const item = {
            id: document.id,
            title: document.title,
            icon: document.icon,
            color: document.color,
            collectionId: document.collectionId ?? "",
            path: document.path,
          };
          this.related.set(item.id, item);
          found.push(item);
        }
      }
      return found;
    });
  }

  /**
   * Loads the properties and views of a database.
   *
   * @param databaseId the database to load.
   */
  async fetchSchema(databaseId: string) {
    const [properties, views] = await Promise.all([
      client.post("/databaseProperties.list", { databaseId }),
      client.post("/databaseViews.list", { databaseId }),
    ]);
    runInAction(() => {
      this.properties.set(databaseId, properties.data);
      this.views.set(databaseId, views.data);
    });
  }

  /**
   * Loads the row templates of a database.
   *
   * @param databaseId the database to load.
   */
  async fetchRowTemplates(databaseId: string) {
    const res = await client.post("/databaseRowTemplates.list", {
      databaseId,
    });
    runInAction(() => {
      this.rowTemplates.set(databaseId, res.data);
    });
  }

  /**
   * Creates a row template.
   *
   * @param databaseId the database the template is for.
   * @param attrs the attributes of the template.
   * @returns the created template.
   */
  async createRowTemplate(
    databaseId: string,
    attrs: RowTemplateAttrs & { name: string; isDefault?: boolean }
  ): Promise<DatabaseRowTemplate> {
    const res = await client.post("/databaseRowTemplates.create", {
      databaseId,
      ...attrs,
    });
    await this.fetchRowTemplates(databaseId);
    return res.data;
  }

  /**
   * Updates a row template. The list is loaded again, as making a template the
   * default makes the others not.
   *
   * @param template the template to update.
   * @param attrs the attributes to change, null clears the title, icon or
   * content template.
   * @returns the updated template.
   */
  async updateRowTemplate(
    template: DatabaseRowTemplate,
    attrs: RowTemplateAttrs & { name?: string; isDefault?: boolean }
  ): Promise<DatabaseRowTemplate> {
    const res = await client.post("/databaseRowTemplates.update", {
      id: template.id,
      ...attrs,
    });
    await this.fetchRowTemplates(template.databaseId);
    return res.data;
  }

  /**
   * Deletes a row template.
   *
   * @param template the template to delete.
   */
  async deleteRowTemplate(template: DatabaseRowTemplate) {
    await client.post("/databaseRowTemplates.delete", { id: template.id });
    runInAction(() => {
      this.rowTemplates.set(
        template.databaseId,
        this.rowTemplatesFor(template.databaseId).filter(
          (item) => item.id !== template.id
        )
      );
    });
  }

  /**
   * Loads a page of rows with their values. The documents are added to the
   * documents store.
   *
   * @param databaseId the database to query.
   * @param query the filters, sorts and pagination to apply.
   * @returns the ids of the documents in order, and whether more rows exist.
   */
  async fetchRows(databaseId: string, query: RowsQuery = {}) {
    const limit = query.limit ?? 100;
    const res = await client.post("/databaseRows.query", {
      databaseId,
      ...query,
      limit,
    });
    return runInAction(() => {
      res.data.documents.forEach((document: { id: string }) =>
        this.rootStore.documents.add(document)
      );
      (res.policies ?? []).forEach((policy: { id: string }) =>
        this.rootStore.policies.add(policy)
      );
      this.addValues(res.data.values);
      this.addRelated(res.data.related);
      const ids: string[] = res.data.documents.map(
        (document: { id: string }) => document.id
      );
      return { ids, hasMore: ids.length === limit };
    });
  }

  /**
   * Computes calculations over the rows that match some filters.
   *
   * @param databaseId the database to query.
   * @param query the filters the rows must match and the calculation of each
   * column, keyed by property id or "title".
   * @returns the result of each calculation, and whether too many rows matched
   * for all of them to be included.
   */
  async calculate(
    databaseId: string,
    query: {
      filters?: DatabaseFilterItem[];
      filterOperator?: "and" | "or";
      /** Only rows whose title, text or choice names contain this text. */
      query?: string;
      calculations: Record<string, DatabaseCalculation>;
    }
  ) {
    const res = await client.post("/databaseRows.calculate", {
      databaseId,
      ...query,
    });
    return {
      data: res.data as Record<string, number | string | null>,
      truncated: res.truncated === true,
    };
  }

  /**
   * Loads the values of a single document.
   *
   * @param documentId the document to load values of.
   */
  async fetchValues(documentId: string) {
    const res = await client.post("/documentProperties.list", { documentId });
    runInAction(() => {
      this.rowDatabases.set(documentId, res.databaseId ?? null);
      this.addValues(res.data);
      this.addRelated(res.related);
    });
  }

  /**
   * Creates a property on a database. The first property also creates a
   * default view on the server, so the schema is loaded again.
   *
   * @param databaseId the database to add the property to.
   * @param attrs the name, type and options of the property. A two-way
   * relation also names the paired property created in the other database.
   * @returns the id of the created property.
   */
  async createProperty(
    databaseId: string,
    attrs: {
      name: string;
      type: DatabasePropertyType;
      options?: DatabasePropertyOptions;
      twoWay?: { name: string };
    }
  ) {
    const res = await client.post("/databaseProperties.create", {
      databaseId,
      ...attrs,
    });
    await this.fetchSchema(databaseId);
    const pair: DatabaseProperty | undefined = res.relatedProperty;
    // The other database may not be loaded, it loads the pair with the rest.
    if (pair && this.properties.has(pair.databaseId)) {
      this.addProperty(pair);
    }
    return res.data.id as string;
  }

  /**
   * Updates the name or options of a property.
   *
   * @param property the property to update.
   * @param attrs the attributes to change.
   */
  async updateProperty(
    property: DatabaseProperty,
    attrs: { name?: string; options?: DatabasePropertyOptions }
  ) {
    const res = await client.post("/databaseProperties.update", {
      id: property.id,
      ...attrs,
    });
    this.addProperty(res.data);
    // The results are calculated by the server, so they come again.
    if (
      property.type === DatabasePropertyType.Formula &&
      attrs.options &&
      attrs.options.formula !== property.options.formula
    ) {
      runInAction(() => {
        this.formulaRevision++;
      });
    }
  }

  /**
   * Deletes a property.
   *
   * @param property the property to delete.
   */
  async deleteProperty(property: DatabaseProperty) {
    await client.post("/databaseProperties.delete", { id: property.id });
    this.removeProperty(property.databaseId, property.id);
  }

  /**
   * Creates a view on a database.
   *
   * @param databaseId the database to add the view to.
   * @param attrs the name, type and settings of the view.
   * @returns the created view.
   */
  async createView(
    databaseId: string,
    attrs: { name: string; type: DatabaseViewType; config?: DatabaseViewConfig }
  ): Promise<DatabaseView> {
    const res = await client.post("/databaseViews.create", {
      databaseId,
      ...attrs,
    });
    this.addView(res.data);
    return res.data;
  }

  /**
   * Updates the name or settings of a view. The change is applied locally
   * first so that the view responds immediately.
   *
   * @param view the view to update.
   * @param attrs the attributes to change, the index places the view among
   * the others.
   */
  async updateView(
    view: DatabaseView,
    attrs: { name?: string; config?: DatabaseViewConfig; index?: string }
  ) {
    this.addView({ ...view, ...attrs });
    try {
      const res = await client.post("/databaseViews.update", {
        id: view.id,
        ...attrs,
      });
      this.addView(res.data);
    } catch (err) {
      this.addView(view);
      throw err;
    }
  }

  /**
   * Deletes a view.
   *
   * @param view the view to delete.
   */
  async deleteView(view: DatabaseView) {
    await client.post("/databaseViews.delete", { id: view.id });
    this.removeView(view.databaseId, view.id);
  }

  /**
   * Writes the value of a property on a document. The value is shown
   * immediately and reverted if the server rejects it.
   *
   * @param documentId the document to write on.
   * @param propertyId the property to write.
   * @param value the new value, where null clears it.
   */
  async setValue(
    documentId: string,
    propertyId: string,
    value: DatabasePropertyValue | null
  ) {
    await this.setValues(documentId, { [propertyId]: value });
  }

  /**
   * Writes the values of several properties on a document in one request, so
   * that all of them are stored or none. The values are shown immediately and
   * reverted if the server rejects them.
   *
   * @param documentId the document to write on.
   * @param values the new values by property id, where null clears a value.
   */
  async setValues(
    documentId: string,
    values: Record<string, DatabasePropertyValue | null>
  ) {
    const apply = (key: string, value?: DatabasePropertyValue | null) => {
      if (value === null || value === undefined) {
        this.values.delete(key);
      } else {
        this.values.set(key, value);
      }
    };
    const entries = Object.entries(values).map(([propertyId, value]) => {
      const key = valueKey(documentId, propertyId);
      return { key, value, previous: this.values.get(key) };
    });

    runInAction(() => entries.forEach(({ key, value }) => apply(key, value)));

    try {
      const res = await client.post("/documentProperties.update", {
        documentId,
        values,
      });
      this.applyChange(res.data);
    } catch (err) {
      runInAction(() =>
        entries.forEach(({ key, previous }) => apply(key, previous))
      );
      throw err;
    }
  }

  /**
   * Creates a published row in a database together with its values.
   * The row starts from the template given for it, or null for an empty row.
   * When none is given, it starts from the template of the view it is created
   * in, and otherwise from the default row template of the database.
   *
   * @param databaseId the database to add the row to.
   * @param attrs the title, values and row template of the row, and the view
   * it is created in.
   * @returns the id of the created document.
   */
  async createRow(
    databaseId: string,
    attrs: {
      title?: string;
      /** The row to create the new row below, as a sub-item. The database document itself when unset. */
      parentDocumentId?: string;
      values?: Record<string, DatabasePropertyValue>;
      /** The row template to start from, null for none, that of the view or the default if unset. */
      rowTemplateId?: string | null;
      /** The view the row is created in, whose row template applies. */
      viewId?: string;
    } = {}
  ): Promise<string> {
    const { rowTemplateId: given, viewId, ...rest } = attrs;
    const view = viewId
      ? this.allViewsFor(databaseId).find((item) => item.id === viewId)
      : undefined;
    const rowTemplateId = resolveRowTemplateId(
      given,
      view?.config.defaultRowTemplateId,
      this.rowTemplatesFor(databaseId)
    );
    const res = await client.post("/databaseRows.create", {
      databaseId,
      ...rest,
      ...(rowTemplateId ? { rowTemplateId } : {}),
      // Only a form view checks that its required questions are answered.
      ...(view?.type === DatabaseViewType.Form ? { viewId } : {}),
    });
    return runInAction(() => {
      this.rootStore.documents.add(res.data.document);
      (res.policies ?? []).forEach((policy: { id: string }) =>
        this.rootStore.policies.add(policy)
      );
      this.addValues(res.data.values);
      return res.data.document.id as string;
    });
  }

  /**
   * Runs the actions of a button property on a row, then loads the values of
   * the row again as the actions may have written to it.
   *
   * @param documentId the row the button is clicked on.
   * @param propertyId the button property.
   * @returns the ids of the rows the actions created.
   */
  async runButton(documentId: string, propertyId: string): Promise<string[]> {
    const res = await client.post("/databaseRows.runButton", {
      documentId,
      propertyId,
    });
    await this.fetchValues(documentId).catch((err) =>
      Logger.warn("Failed to load values after a button was run", { err })
    );
    return res.data?.createdDocumentIds ?? [];
  }

  /**
   * Returns the automations of a database.
   *
   * @param databaseId the database to return automations of.
   * @returns the automations in display order, empty until they are fetched.
   */
  automationsFor(databaseId: string): DatabaseAutomation[] {
    return [...(this.automations.get(databaseId) ?? [])].sort(byIndex);
  }

  /**
   * Loads the automations of a database.
   *
   * @param databaseId the database to load automations of.
   */
  async fetchAutomations(databaseId: string) {
    const res = await client.post("/databaseAutomations.list", { databaseId });
    runInAction(() => {
      this.automations.set(databaseId, res.data);
    });
  }

  /**
   * Creates an automation on a database.
   *
   * @param databaseId the database the automation belongs to.
   * @param attrs the name, trigger and actions of the automation.
   * @returns the created automation.
   */
  async createAutomation(
    databaseId: string,
    attrs: {
      name: string;
      enabled?: boolean;
      trigger: DatabaseAutomationTrigger;
      actions: DatabaseAction[];
      index?: string;
    }
  ): Promise<DatabaseAutomation> {
    const res = await client.post("/databaseAutomations.create", {
      databaseId,
      ...attrs,
    });
    const automation: DatabaseAutomation = res.data;
    runInAction(() => this.putAutomation(automation));
    return automation;
  }

  /**
   * Changes an automation.
   *
   * @param automation the automation to change.
   * @param attrs the attributes to change.
   * @returns the changed automation.
   */
  async updateAutomation(
    automation: DatabaseAutomation,
    attrs: {
      name?: string;
      enabled?: boolean;
      trigger?: DatabaseAutomationTrigger;
      actions?: DatabaseAction[];
      index?: string;
    }
  ): Promise<DatabaseAutomation> {
    const res = await client.post("/databaseAutomations.update", {
      id: automation.id,
      ...attrs,
    });
    const updated: DatabaseAutomation = res.data;
    runInAction(() => this.putAutomation(updated));
    return updated;
  }

  /**
   * Deletes an automation.
   *
   * @param automation the automation to delete.
   */
  async deleteAutomation(automation: DatabaseAutomation) {
    await client.post("/databaseAutomations.delete", { id: automation.id });
    runInAction(() => {
      const list = this.automations.get(automation.databaseId) ?? [];
      this.automations.set(
        automation.databaseId,
        list.filter((item) => item.id !== automation.id)
      );
    });
  }

  /**
   * Groups the rows of a chart view and calculates a value for each group.
   *
   * @param databaseId the database of the view.
   * @param viewId the chart view whose filters and settings apply.
   * @param query only rows whose title, text or choice names contain this text.
   * @returns the groups of the chart and the number of rows that matched.
   */
  async aggregate(
    databaseId: string,
    viewId: string,
    query?: string
  ): Promise<DatabaseAggregateResult> {
    const res = await client.post("/databaseRows.aggregate", {
      databaseId,
      viewId,
      ...(query ? { query } : {}),
    });
    return res.data;
  }

  /**
   * Lists the rows of one group of a chart. The rows are remembered as
   * related documents.
   *
   * @param databaseId the database of the view.
   * @param viewId the chart view whose filters and settings apply.
   * @param groupId the id of the group, as returned by aggregate.
   * @param options only rows that contain the query, and the most to return.
   * @returns the rows of the group.
   */
  async chartRows(
    databaseId: string,
    viewId: string,
    groupId: string,
    options: { query?: string; limit?: number } = {}
  ): Promise<DatabaseRelatedDocument[]> {
    const res = await client.post("/databaseRows.chartRows", {
      databaseId,
      viewId,
      groupId,
      ...(options.query ? { query: options.query } : {}),
      ...(options.limit ? { limit: options.limit } : {}),
    });
    const items: DatabaseRelatedDocument[] = res.data;
    runInAction(() => this.addRelated(items));
    return items;
  }

  /**
   * Reads the rows of a spreadsheet file on the server.
   *
   * @param databaseId the database the rows are to be imported into.
   * @param file the spreadsheet file, at most 5 MB.
   * @returns the cells by row, the row of headers first, as parsed from a CSV
   * file.
   */
  async parseSpreadsheet(databaseId: string, file: File): Promise<string[][]> {
    const body = new FormData();
    body.append("databaseId", databaseId);
    body.append("file", file);
    const res = await client.post("/databaseRows.parseSpreadsheet", body);
    return res.data.rows;
  }

  /**
   * Loads the calendar feeds the user made of a view.
   *
   * @param viewId the calendar or timeline view.
   * @returns the feeds of the user.
   */
  async fetchCalendarFeeds(viewId: string): Promise<DatabaseCalendarFeed[]> {
    const res = await client.post("/databaseCalendarFeeds.list", { viewId });
    return res.data;
  }

  /**
   * Makes a calendar feed of a view. A feed that the user had of the view
   * stops working.
   *
   * @param viewId the calendar or timeline view.
   * @returns the feed, and its address, which is only returned this once.
   */
  async createCalendarFeed(
    viewId: string
  ): Promise<{ feed: DatabaseCalendarFeed; url: string }> {
    const res = await client.post("/databaseCalendarFeeds.create", { viewId });
    return res.data;
  }

  /**
   * Turns a calendar feed off.
   *
   * @param id the id of the feed.
   */
  async deleteCalendarFeed(id: string) {
    await client.post("/databaseCalendarFeeds.delete", { id });
  }

  /**
   * Applies a change of values, from a response or a websocket message.
   *
   * @param change the stored values and the properties that were cleared.
   */
  @action
  applyChange(change: ValuesChange) {
    this.addValues(change.values);
    for (const propertyId of change.clearedPropertyIds ?? []) {
      this.values.delete(valueKey(change.documentId, propertyId));
    }
  }

  /**
   * Adds or replaces a property, keeping the display order.
   *
   * @param property the property to add.
   */
  @action
  addProperty(property: DatabaseProperty) {
    const others = this.propertiesFor(property.databaseId).filter(
      (p) => p.id !== property.id
    );
    this.properties.set(
      property.databaseId,
      [...others, property].sort(byIndex)
    );
  }

  /**
   * Removes a property and nothing else, values are left to be collected.
   *
   * @param databaseId the database of the property.
   * @param propertyId the property to remove.
   */
  @action
  removeProperty(databaseId: string, propertyId: string) {
    this.properties.set(
      databaseId,
      this.propertiesFor(databaseId).filter((p) => p.id !== propertyId)
    );
  }

  /**
   * Adds or replaces a view, keeping the display order.
   *
   * @param view the view to add.
   */
  @action
  addView(view: DatabaseView) {
    const others = this.allViewsFor(view.databaseId).filter(
      (v) => v.id !== view.id
    );
    this.views.set(view.databaseId, [...others, view].sort(byIndex));
  }

  /**
   * Removes a view.
   *
   * @param databaseId the database of the view.
   * @param viewId the view to remove.
   */
  @action
  removeView(databaseId: string, viewId: string) {
    this.views.set(
      databaseId,
      this.allViewsFor(databaseId).filter((v) => v.id !== viewId)
    );
  }

  @action
  private putAutomation(automation: DatabaseAutomation) {
    const list = this.automations.get(automation.databaseId) ?? [];
    this.automations.set(automation.databaseId, [
      ...list.filter((item) => item.id !== automation.id),
      automation,
    ]);
  }

  @action
  private addValues(values: PresentedValue[]) {
    const types = new Map<string, DatabasePropertyType>();
    for (const list of this.properties.values()) {
      for (const property of list) {
        types.set(property.id, property.type);
      }
    }
    for (const item of values) {
      const key = valueKey(item.documentId, item.propertyId);
      if (item.value === null) {
        this.values.delete(key);
        this.rollups.delete(key);
        this.formulas.delete(key);
      } else if (isComputedValue(item.value)) {
        // Both kinds of result have a kind, the type of the property tells
        // them apart. Without the property only a formula can give these.
        const type = types.get(item.propertyId);
        const isFormula =
          type === undefined
            ? item.value.kind === "text" ||
              item.value.kind === "boolean" ||
              item.value.kind === "error"
            : type === DatabasePropertyType.Formula;
        if (isFormula) {
          this.formulas.set(key, item.value as DatabaseFormulaValue);
        } else {
          this.rollups.set(key, item.value as DatabaseRollupValue);
        }
      } else {
        this.values.set(key, item.value);
      }
    }
  }

  /**
   * Finds the database a document is a row of by walking up its loaded
   * ancestors, which is the first database document that is met.
   */
  private nearestDatabaseId(document: Document): string | undefined {
    const known = this.rowDatabases.get(document.id);
    if (known !== undefined) {
      return known ?? undefined;
    }
    let parentId = document.parentDocumentId;
    // Bounded, so that a broken tree cannot loop forever.
    for (let depth = 0; parentId && depth < 100; depth++) {
      if (this.databases.has(parentId)) {
        return parentId;
      }
      parentId = this.rootStore.documents.get(parentId)?.parentDocumentId;
    }
    return undefined;
  }

  @action
  private addRelated(items: DatabaseRelatedDocument[] | undefined) {
    for (const item of items ?? []) {
      this.related.set(item.id, item);
    }
  }
}
