import { observer } from "mobx-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabasePropertyType,
  DatabaseRowField,
  DatabaseViewType,
  type DatabaseViewConfig,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import type Collection from "~/models/Collection";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import BoardView from "./BoardView";
import CalendarView from "./CalendarView";
import { HeaderButton, Select, showError } from "./common";
import { AddFilterButtons, Filters } from "./Filters";
import { completeFilters as completeFilterItems } from "./filterTree";
import PropertyForm from "./PropertyForm";
import { PropertiesPanel } from "./PropertiesPanel";
import TimelineView from "./TimelineView";
import TableView from "./TableView";

type Props = {
  /** The collection to display as a database. */
  collection: Collection;
};

/**
 * Displays the documents of a collection as rows of a table, with a column
 * for each property defined on the collection. Values are edited in place.
 */
const Database = observer(function Database_({ collection }: Props) {
  const { t } = useTranslation();
  const { database, users } = useStores();
  const can = usePolicy(collection);
  const collectionId = collection.id;

  const properties = database.propertiesFor(collectionId);
  const views = database.viewsFor(collectionId);
  const [viewId, setViewId] = useState<string | undefined>();
  const view = views.find((item) => item.id === viewId) ?? views[0];

  const isTable = !view || view.type === DatabaseViewType.Table;

  const [loaded, setLoaded] = useState(false);
  const filters = useMemo(() => view?.config.filters ?? [], [view]);
  const sorts = useMemo(() => view?.config.sorts ?? [], [view]);

  const filterOperator = view?.config.filterOperator;

  // Filters that are still being filled in are not sent to the server.
  const completeFilters = useMemo(
    () => completeFilterItems(filters),
    [filters]
  );

  useEffect(() => {
    void database
      .fetchSchema(collectionId)
      .catch(showError)
      .finally(() => setLoaded(true));
    void users.fetchPage({ limit: 100 }).catch(() => undefined);
  }, [database, users, collectionId]);

  const saveConfig = (config: DatabaseViewConfig) => {
    if (view) {
      database
        .updateView(view, { config: { ...view.config, ...config } })
        .catch(showError);
    }
  };

  const viewTypes = [
    { type: DatabaseViewType.Table, name: t("Table") },
    { type: DatabaseViewType.Board, name: t("Board") },
    { type: DatabaseViewType.Calendar, name: t("Calendar") },
    { type: DatabaseViewType.Timeline, name: t("Timeline") },
  ];

  const handleAddView = async (type: DatabaseViewType) => {
    const name = viewTypes.find((item) => item.type === type)?.name ?? type;
    try {
      const created = await database.createView(collectionId, { name, type });
      setViewId(created.id);
    } catch (err) {
      showError(err);
    }
  };

  const handleDeleteView = () => {
    if (
      view &&
      window.confirm(t("Delete the view “{{ name }}”?", { name: view.name }))
    ) {
      database.deleteView(view).catch(showError);
      setViewId(undefined);
    }
  };

  if (!loaded) {
    return null;
  }

  if (properties.length === 0) {
    return (
      <EmptyState>
        <p>
          {t(
            "Add a property to use the documents in this collection as rows of a database."
          )}
        </p>
        {can.update ? (
          <PropertyForm
            onSubmit={async (attrs) => {
              try {
                await database.createProperty(collectionId, attrs);
              } catch (err) {
                showError(err);
              }
            }}
          />
        ) : (
          <p>{t("Only managers of the collection can add properties.")}</p>
        )}
      </EmptyState>
    );
  }

  const sort = sorts[0];
  const sortTarget = sort?.propertyId ?? sort?.field ?? "";
  const sortable = properties.filter(
    (property) =>
      property.type !== DatabasePropertyType.MultiSelect &&
      property.type !== DatabasePropertyType.Person &&
      property.type !== DatabasePropertyType.Relation &&
      property.type !== DatabasePropertyType.CreatedBy &&
      property.type !== DatabasePropertyType.UpdatedBy
  );

  return (
    <Wrapper>
      <Toolbar>
        <ViewTabs>
          {views.map((item) => (
            <ViewTab
              key={item.id}
              type="button"
              $active={item.id === view?.id}
              onClick={() => setViewId(item.id)}
            >
              {item.name}
            </ViewTab>
          ))}
          {can.update && view && views.length > 1 && (
            <HeaderButton
              type="button"
              aria-label={t("Delete view")}
              title={t("Delete view")}
              onClick={handleDeleteView}
            >
              ×
            </HeaderButton>
          )}
          {can.update && (
            <Select
              value=""
              aria-label={t("Add view")}
              onChange={(ev) => {
                if (ev.target.value) {
                  void handleAddView(ev.target.value as DatabaseViewType);
                }
              }}
            >
              <option value="">+ {t("View")}</option>
              {viewTypes.map((item) => (
                <option key={item.type} value={item.type}>
                  {item.name}
                </option>
              ))}
            </Select>
          )}
        </ViewTabs>
        <Controls>
          {view?.type === DatabaseViewType.Board && (
            <label>
              {t("Group by")}{" "}
              <Select
                value={
                  view.config.groupByPropertyId ??
                  properties.find((item) =>
                    DatabasePropertyHelper.isSingleChoice(item.type)
                  )?.id ??
                  ""
                }
                disabled={!can.update}
                onChange={(ev) =>
                  saveConfig({
                    groupByPropertyId: ev.target.value || undefined,
                  })
                }
              >
                {properties
                  .filter((item) =>
                    DatabasePropertyHelper.isSingleChoice(item.type)
                  )
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </Select>
            </label>
          )}
          {(view?.type === DatabaseViewType.Calendar ||
            view?.type === DatabaseViewType.Timeline) && (
            <label>
              {t("Date")}{" "}
              <Select
                value={
                  view.config.datePropertyId ??
                  properties.find(
                    (item) => item.type === DatabasePropertyType.Date
                  )?.id ??
                  ""
                }
                disabled={!can.update}
                onChange={(ev) =>
                  saveConfig({ datePropertyId: ev.target.value || undefined })
                }
              >
                {properties
                  .filter((item) => item.type === DatabasePropertyType.Date)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </Select>
            </label>
          )}
          {view?.type === DatabaseViewType.Timeline && (
            <label>
              {t("Dependencies")}{" "}
              <Select
                value={view.config.timeline?.dependencyPropertyId ?? ""}
                disabled={!can.update}
                onChange={(ev) =>
                  saveConfig({
                    timeline: {
                      ...view.config.timeline,
                      dependencyPropertyId: ev.target.value || undefined,
                    },
                  })
                }
              >
                <option value="">—</option>
                {properties
                  .filter((item) => item.type === DatabasePropertyType.Relation)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </Select>
            </label>
          )}
          {view?.type === DatabaseViewType.Timeline &&
            view.config.timeline?.dependencyPropertyId && (
              <label>
                <input
                  type="checkbox"
                  checked={view.config.timeline.autoShift === true}
                  disabled={!can.update}
                  onChange={(ev) =>
                    saveConfig({
                      timeline: {
                        ...view.config.timeline,
                        autoShift: ev.target.checked,
                      },
                    })
                  }
                />{" "}
                {t("Auto shift")}
              </label>
            )}
          {view?.type === DatabaseViewType.Timeline && (
            <label>
              {t("Color")}{" "}
              <Select
                value={view.config.groupByPropertyId ?? ""}
                disabled={!can.update}
                onChange={(ev) =>
                  saveConfig({
                    groupByPropertyId: ev.target.value || undefined,
                  })
                }
              >
                <option value="">—</option>
                {properties
                  .filter((item) =>
                    DatabasePropertyHelper.isSingleChoice(item.type)
                  )
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </Select>
            </label>
          )}
          <label hidden={view?.type === DatabaseViewType.Calendar}>
            {t("Sort")}{" "}
            <Select
              value={sortTarget}
              disabled={!can.update}
              onChange={(ev) => {
                const target = ev.target.value;
                saveConfig({
                  sorts: !target
                    ? []
                    : [
                        {
                          ...(target === DatabaseRowField.Title
                            ? { field: DatabaseRowField.Title }
                            : { propertyId: target }),
                          direction: sort?.direction ?? "asc",
                        },
                      ],
                });
              }}
            >
              <option value="">—</option>
              <option value={DatabaseRowField.Title}>{t("Title")}</option>
              {sortable.map((property) => (
                <option key={property.id} value={property.id}>
                  {property.name}
                </option>
              ))}
            </Select>
          </label>
          {sort && view?.type !== DatabaseViewType.Calendar && (
            <Select
              value={sort.direction}
              disabled={!can.update}
              aria-label={t("Direction")}
              onChange={(ev) =>
                saveConfig({
                  sorts: [
                    { ...sort, direction: ev.target.value as "asc" | "desc" },
                  ],
                })
              }
            >
              <option value="asc">{t("Ascending")}</option>
              <option value="desc">{t("Descending")}</option>
            </Select>
          )}
          {view?.type === DatabaseViewType.Table && (
            <label>
              <input
                type="checkbox"
                checked={view.config.subItems === true}
                disabled={!can.update}
                onChange={(ev) => saveConfig({ subItems: ev.target.checked })}
              />{" "}
              {t("Sub-items")}
            </label>
          )}
          {view?.type === DatabaseViewType.Table && (
            <PropertiesPanel
              properties={properties}
              visibleIds={view.config.visiblePropertyIds}
              readOnly={!can.update}
              onChange={(ids) => saveConfig({ visiblePropertyIds: ids })}
            />
          )}
          {can.update && (
            <AddFilterButtons filters={filters} onChange={saveConfig} />
          )}
        </Controls>
      </Toolbar>

      <Filters
        filters={filters}
        filterOperator={filterOperator}
        properties={properties}
        readOnly={!can.update}
        onChange={saveConfig}
      />

      {view && view.type === DatabaseViewType.Board && (
        <BoardView
          collection={collection}
          view={view}
          properties={properties}
          filters={completeFilters}
          filterOperator={filterOperator}
          sorts={sorts}
        />
      )}
      {view && view.type === DatabaseViewType.Calendar && (
        <CalendarView
          collection={collection}
          view={view}
          properties={properties}
          filters={completeFilters}
          filterOperator={filterOperator}
          sorts={sorts}
        />
      )}
      {view && view.type === DatabaseViewType.Timeline && (
        <TimelineView
          collection={collection}
          view={view}
          properties={properties}
          filters={completeFilters}
          filterOperator={filterOperator}
          sorts={sorts}
        />
      )}
      {isTable && (
        <TableView
          collection={collection}
          view={view}
          properties={properties}
          filters={completeFilters}
          filterOperator={filterOperator}
          sorts={sorts}
          onSaveConfig={saveConfig}
        />
      )}
    </Wrapper>
  );
});

const Wrapper = styled.div`
  margin-top: 16px;
`;

const EmptyState = styled.div`
  margin: 32px 0;
  color: ${s("textSecondary")};
`;

const Toolbar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
`;

const ViewTabs = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
`;

const ViewTab = styled.button<{ $active?: boolean }>`
  border: 0;
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 14px;
  cursor: var(--pointer);
  color: ${(props) => (props.$active ? s("text") : s("textTertiary"))};
  background: ${(props) =>
    props.$active ? s("backgroundSecondary") : "transparent"};
  font-weight: ${(props) => (props.$active ? 500 : 400)};

  &:hover {
    background: ${s("backgroundSecondary")};
  }
`;

const Controls = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: ${s("textTertiary")};
`;

export default Database;
