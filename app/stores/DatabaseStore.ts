import { action, makeObservable, observable, runInAction } from "mobx";
import {
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseRowField,
  type DatabaseCalculation,
  type DatabaseFilterItem,
  type DatabaseFormulaValue,
  type DatabasePropertyOptions,
  type DatabasePropertyValue,
  type DatabaseRelatedDocument,
  type DatabaseRollupValue,
  type DatabaseRowTemplate,
  type DatabaseSort,
  type DatabaseViewConfig,
  type DatabaseViewType,
} from "@shared/types";
import type { JSONValue } from "@shared/types/prosemirror";
import { client } from "~/utils/ApiClient";
import type RootStore from "./RootStore";

/** A property defined on a collection. */
export type DatabaseProperty = {
  id: string;
  collectionId: string;
  name: string;
  type: DatabasePropertyType;
  options: DatabasePropertyOptions;
  index: string | null;
};

/** A saved view of a collection database. */
export type DatabaseView = {
  id: string;
  collectionId: string;
  name: string;
  type: DatabaseViewType;
  config: DatabaseViewConfig;
  index: string | null;
};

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
 * Holds the properties, views and property values of collection databases.
 * Values are written optimistically and reverted if the request fails.
 */
export default class DatabaseStore {
  /** Properties by collection id, in display order. */
  @observable
  properties = new Map<string, DatabaseProperty[]>();

  /** Views by collection id, in display order. */
  @observable
  views = new Map<string, DatabaseView[]>();

  /** Row templates by collection id, in display order. */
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

  /** The documents that relation values refer to, by document id. */
  @observable.shallow
  related = new Map<string, DatabaseRelatedDocument>();

  private rootStore: RootStore;

  constructor(rootStore: RootStore) {
    this.rootStore = rootStore;
    makeObservable(this);
  }

  /**
   * Returns the properties of a collection.
   *
   * @param collectionId the collection to return properties of.
   * @returns the properties in display order, empty until they are fetched.
   */
  propertiesFor(collectionId: string): DatabaseProperty[] {
    return this.properties.get(collectionId) ?? [];
  }

  /**
   * Returns the views of a collection.
   *
   * @param collectionId the collection to return views of.
   * @returns the views in display order, empty until they are fetched.
   */
  viewsFor(collectionId: string): DatabaseView[] {
    return this.views.get(collectionId) ?? [];
  }

  /**
   * Returns the row templates of a collection.
   *
   * @param collectionId the collection to return templates of.
   * @returns the templates in display order, empty until they are fetched.
   */
  rowTemplatesFor(collectionId: string): DatabaseRowTemplate[] {
    return this.rowTemplates.get(collectionId) ?? [];
  }

  /**
   * Returns the template new rows of a collection are created from.
   *
   * @param collectionId the collection.
   * @returns the default template, or undefined if there is none.
   */
  defaultRowTemplateFor(collectionId: string): DatabaseRowTemplate | undefined {
    return this.rowTemplatesFor(collectionId).find((item) => item.isDefault);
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
   * Loads the properties of a collection, without its views.
   *
   * @param collectionId the collection to load.
   */
  async fetchProperties(collectionId: string) {
    const res = await client.post("/databaseProperties.list", {
      collectionId,
    });
    runInAction(() => {
      this.properties.set(collectionId, res.data);
    });
  }

  /**
   * Searches the rows of a collection by title, to pick the target of a
   * relation. The rows are remembered as related documents.
   *
   * @param collectionId the collection to search.
   * @param text the text the title contains, any row when empty.
   * @returns the rows that were found.
   */
  async searchRows(
    collectionId: string,
    text: string
  ): Promise<DatabaseRelatedDocument[]> {
    const title = text.trim();
    const { ids } = await this.fetchRows(collectionId, {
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
            collectionId,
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
   * Loads the properties and views of a collection.
   *
   * @param collectionId the collection to load.
   */
  async fetchSchema(collectionId: string) {
    const [properties, views] = await Promise.all([
      client.post("/databaseProperties.list", { collectionId }),
      client.post("/databaseViews.list", { collectionId }),
    ]);
    runInAction(() => {
      this.properties.set(collectionId, properties.data);
      this.views.set(collectionId, views.data);
    });
  }

  /**
   * Loads the row templates of a collection.
   *
   * @param collectionId the collection to load.
   */
  async fetchRowTemplates(collectionId: string) {
    const res = await client.post("/databaseRowTemplates.list", {
      collectionId,
    });
    runInAction(() => {
      this.rowTemplates.set(collectionId, res.data);
    });
  }

  /**
   * Creates a row template.
   *
   * @param collectionId the collection the template is for.
   * @param attrs the attributes of the template.
   * @returns the created template.
   */
  async createRowTemplate(
    collectionId: string,
    attrs: RowTemplateAttrs & { name: string; isDefault?: boolean }
  ): Promise<DatabaseRowTemplate> {
    const res = await client.post("/databaseRowTemplates.create", {
      collectionId,
      ...attrs,
    });
    await this.fetchRowTemplates(collectionId);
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
    await this.fetchRowTemplates(template.collectionId);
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
        template.collectionId,
        this.rowTemplatesFor(template.collectionId).filter(
          (item) => item.id !== template.id
        )
      );
    });
  }

  /**
   * Loads a page of rows with their values. The documents are added to the
   * documents store.
   *
   * @param collectionId the collection to query.
   * @param query the filters, sorts and pagination to apply.
   * @returns the ids of the documents in order, and whether more rows exist.
   */
  async fetchRows(collectionId: string, query: RowsQuery = {}) {
    const limit = query.limit ?? 100;
    const res = await client.post("/databaseRows.query", {
      collectionId,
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
   * @param collectionId the collection to query.
   * @param query the filters the rows must match and the calculation of each
   * column, keyed by property id or "title".
   * @returns the result of each calculation, and whether too many rows matched
   * for all of them to be included.
   */
  async calculate(
    collectionId: string,
    query: {
      filters?: DatabaseFilterItem[];
      filterOperator?: "and" | "or";
      calculations: Record<string, DatabaseCalculation>;
    }
  ) {
    const res = await client.post("/databaseRows.calculate", {
      collectionId,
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
      this.addValues(res.data);
      this.addRelated(res.related);
    });
  }

  /**
   * Creates a property on a collection. The first property also creates a
   * default view on the server, so the schema is loaded again.
   *
   * @param collectionId the collection to add the property to.
   * @param attrs the name, type and options of the property. A two-way
   * relation also names the paired property created in the other collection.
   * @returns the id of the created property.
   */
  async createProperty(
    collectionId: string,
    attrs: {
      name: string;
      type: DatabasePropertyType;
      options?: DatabasePropertyOptions;
      twoWay?: { name: string };
    }
  ) {
    const res = await client.post("/databaseProperties.create", {
      collectionId,
      ...attrs,
    });
    await this.fetchSchema(collectionId);
    const pair: DatabaseProperty | undefined = res.relatedProperty;
    // The other collection may not be loaded, it loads the pair with the rest.
    if (pair && this.properties.has(pair.collectionId)) {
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
    this.removeProperty(property.collectionId, property.id);
  }

  /**
   * Creates a view on a collection.
   *
   * @param collectionId the collection to add the view to.
   * @param attrs the name, type and settings of the view.
   * @returns the created view.
   */
  async createView(
    collectionId: string,
    attrs: { name: string; type: DatabaseViewType; config?: DatabaseViewConfig }
  ): Promise<DatabaseView> {
    const res = await client.post("/databaseViews.create", {
      collectionId,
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
    this.removeView(view.collectionId, view.id);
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
    const key = valueKey(documentId, propertyId);
    const previous = this.values.get(key);

    runInAction(() => {
      if (value === null) {
        this.values.delete(key);
      } else {
        this.values.set(key, value);
      }
    });

    try {
      const res = await client.post("/documentProperties.update", {
        documentId,
        values: { [propertyId]: value },
      });
      this.applyChange(res.data);
    } catch (err) {
      runInAction(() => {
        if (previous === undefined) {
          this.values.delete(key);
        } else {
          this.values.set(key, previous);
        }
      });
      throw err;
    }
  }

  /**
   * Creates a published document in a collection together with its values.
   * The row starts from the default row template of the collection, unless
   * another template is given, or null for an empty row.
   *
   * @param collectionId the collection to add the row to.
   * @param attrs the title, values and row template of the row.
   * @returns the id of the created document.
   */
  async createRow(
    collectionId: string,
    attrs: {
      title?: string;
      /** The row to create the new row below, as a sub-item. */
      parentDocumentId?: string;
      values?: Record<string, DatabasePropertyValue>;
      /** The row template to start from, null for none, the default if unset. */
      rowTemplateId?: string | null;
    } = {}
  ): Promise<string> {
    const { rowTemplateId: given, ...rest } = attrs;
    const rowTemplateId =
      given === undefined
        ? this.defaultRowTemplateFor(collectionId)?.id
        : given;
    const res = await client.post("/databaseRows.create", {
      collectionId,
      ...rest,
      ...(rowTemplateId ? { rowTemplateId } : {}),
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
    const others = this.propertiesFor(property.collectionId).filter(
      (p) => p.id !== property.id
    );
    this.properties.set(
      property.collectionId,
      [...others, property].sort(byIndex)
    );
  }

  /**
   * Removes a property and nothing else, values are left to be collected.
   *
   * @param collectionId the collection of the property.
   * @param propertyId the property to remove.
   */
  @action
  removeProperty(collectionId: string, propertyId: string) {
    this.properties.set(
      collectionId,
      this.propertiesFor(collectionId).filter((p) => p.id !== propertyId)
    );
  }

  /**
   * Adds or replaces a view, keeping the display order.
   *
   * @param view the view to add.
   */
  @action
  addView(view: DatabaseView) {
    const others = this.viewsFor(view.collectionId).filter(
      (v) => v.id !== view.id
    );
    this.views.set(view.collectionId, [...others, view].sort(byIndex));
  }

  /**
   * Removes a view.
   *
   * @param collectionId the collection of the view.
   * @param viewId the view to remove.
   */
  @action
  removeView(collectionId: string, viewId: string) {
    this.views.set(
      collectionId,
      this.viewsFor(collectionId).filter((v) => v.id !== viewId)
    );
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

  @action
  private addRelated(items: DatabaseRelatedDocument[] | undefined) {
    for (const item of items ?? []) {
      this.related.set(item.id, item);
    }
  }
}
