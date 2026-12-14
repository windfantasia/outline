import { action, makeObservable, observable, runInAction } from "mobx";
import type {
  DatabaseCalculation,
  DatabaseFilterItem,
  DatabasePropertyOptions,
  DatabasePropertyType,
  DatabasePropertyValue,
  DatabaseSort,
  DatabaseViewConfig,
  DatabaseViewType,
} from "@shared/types";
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
  value: DatabasePropertyValue;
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

  /** Values keyed by document and property id. */
  @observable.shallow
  values = new Map<string, DatabasePropertyValue>();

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
    runInAction(() => this.addValues(res.data));
  }

  /**
   * Creates a property on a collection. The first property also creates a
   * default view on the server, so the schema is loaded again.
   *
   * @param collectionId the collection to add the property to.
   * @param attrs the name, type and options of the property.
   */
  async createProperty(
    collectionId: string,
    attrs: {
      name: string;
      type: DatabasePropertyType;
      options?: DatabasePropertyOptions;
    }
  ) {
    const res = await client.post("/databaseProperties.create", {
      collectionId,
      ...attrs,
    });
    await this.fetchSchema(collectionId);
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
   *
   * @param collectionId the collection to add the row to.
   * @param attrs the title and values of the row.
   * @returns the id of the created document.
   */
  async createRow(
    collectionId: string,
    attrs: {
      title?: string;
      /** The row to create the new row below, as a sub-item. */
      parentDocumentId?: string;
      values?: Record<string, DatabasePropertyValue>;
    } = {}
  ): Promise<string> {
    const res = await client.post("/databaseRows.create", {
      collectionId,
      ...attrs,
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
    for (const item of values) {
      this.values.set(valueKey(item.documentId, item.propertyId), item.value);
    }
  }
}
