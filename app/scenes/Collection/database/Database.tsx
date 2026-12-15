import { observer } from "mobx-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useHistory, useLocation } from "react-router-dom";
import styled from "styled-components";
import { LightningIcon, MenuIcon, SortAscendingIcon } from "outline-icons";
import { breakpoints, s } from "@shared/styles";
import {
  DatabasePropertyType,
  DatabaseViewType,
  type DatabaseFilterItem,
  type DatabasePropertyValue,
  type DatabaseViewConfig,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import type Document from "~/models/Document";
import useMobile from "~/hooks/useMobile";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { AddFilterMenu } from "./AddFilterMenu";
import { AddPropertyMenu } from "./AddPropertyMenu";
import { AutomationsPanel } from "./AutomationsPanel";
import BoardView from "./BoardView";
import CalendarView from "./CalendarView";
import { toDay } from "./calendarDates";
import { ChartView } from "./ChartView";
import { TextButton, ToolbarButton, showError } from "./common";
import { FilterBar } from "./FilterBar";
import { FormView } from "./FormView";
import GalleryView from "./GalleryView";
import ListView from "./ListView";
import { newFilterFor } from "./filterOperators";
import { NewRowMenu } from "./NewRowMenu";
import {
  addFilter,
  canAddCondition,
  completeFilters as completeFilterItems,
  newFilter,
  normalizeTopLevel,
} from "./filterTree";
import { PropertiesPanel } from "./PropertiesPanel";
import { RowPeek } from "./RowPeek";
import { RowPeekContext, openInTop } from "./RowPeekContext";
import { SortMenu } from "./SortMenu";
import TableView from "./TableView";
import TimelineView from "./TimelineView";
import { ViewOptions } from "./ViewOptions";
import { DatabaseDescription } from "./DatabaseDescription";
import { DatabaseSearch } from "./DatabaseSearch";
import { DatabaseSearchContext } from "./DatabaseSearchContext";
import { ViewTabs } from "./ViewTabs";
import { EmbedViewMenu } from "./EmbedViewMenu";
import { selectShownView, viewIdFromSearch } from "./viewSelection";
import { boardGroupProperty } from "./viewProperties";

type Props = {
  /** The database document to display. */
  document: Document;
  /** Whether the database is shown inside a document, without the app around it. */
  embedded?: boolean;
  /** The id of the view to show first, used when embedded. */
  viewId?: string;
  /** The view that the linked view of an embed was copied from, if known. */
  sourceViewId?: string;
  /** Whether the document that holds the embed can change it. */
  parentEditable?: boolean;
};

/**
 * Displays a database document, unless it is in the trash. The server does not
 * return the rows of a deleted database, so they are not requested.
 */
const Database = observer(function Database_(props: Props) {
  const { t } = useTranslation();

  if (props.document.isDeleted) {
    return (
      <EmptyState>
        <p>{t("This database is in the trash. Restore it to see its rows.")}</p>
      </EmptyState>
    );
  }
  return <DatabaseContent {...props} />;
});

/**
 * Displays the rows of a database document as a table or another layout, with
 * a column for each property defined on the database. Values are edited in
 * place.
 * The toolbar above holds the tabs of the views and the filter, sort and
 * layout options of the view that is shown.
 */
const DatabaseContent = observer(function DatabaseContent_({
  document: databaseDocument,
  embedded = false,
  viewId: initialViewId,
  sourceViewId,
  parentEditable = false,
}: Props) {
  const { t } = useTranslation();
  const { database, users, documents, dialogs } = useStores();
  const history = useHistory();
  const location = useLocation();
  const can = usePolicy(databaseDocument);
  const isMobile = useMobile();
  const databaseId = databaseDocument.id;

  const properties = database.propertiesFor(databaseId);
  const views = database.viewsFor(databaseId);
  const allViews = database.allViewsFor(databaseId);
  // Embedded databases keep their own selection. Otherwise the address says
  // which view is shown, so links and the back button change it.
  const [localId, setLocalId] = useState<string | undefined>(initialViewId);
  const selectedId = embedded
    ? localId
    : (viewIdFromSearch(location.search) ?? initialViewId);
  // A linked view belongs to one embed, so only an embed shows it, as its
  // only tab.
  const view = selectShownView(allViews, selectedId, embedded);
  const tabViews = view?.config.linked ? [view] : views;
  const [search, setSearch] = useState("");
  const [noResults, setNoResults] = useState(false);

  const isTable = !view || view.type === DatabaseViewType.Table;
  // A form is filled in rather than filtered, sorted or searched.
  const isForm = view?.type === DatabaseViewType.Form;
  const isChart = view?.type === DatabaseViewType.Chart;

  const [loaded, setLoaded] = useState(false);
  const [peek, setPeek] = useState<{ id: string; rowIds?: string[] }>();
  const openIn = view?.config.openIn ?? "side";
  const [openFilter, setOpenFilter] = useState<number>();
  // Changes when a row is added, to have the view load its rows again.
  const [rowsVersion, setRowsVersion] = useState(0);
  const converted = useRef(new Set<string>());

  // The top level of the filters is always combined with "and". A view saved
  // with "or" is shown, and saved when it is edited, as one "or" group.
  const { filters, filterOperator } = useMemo(
    () =>
      normalizeTopLevel(
        view?.config.filters ?? [],
        view?.config.filterOperator
      ),
    [view]
  );
  const sorts = useMemo(() => view?.config.sorts ?? [], [view]);

  // Filters that are still being filled in are not sent to the server.
  const completeFilters = useMemo(
    () => completeFilterItems(filters),
    [filters]
  );

  useEffect(() => {
    void database
      .fetchSchema(databaseId)
      .catch(showError)
      .finally(() => setLoaded(true));
    void database.fetchRowTemplates(databaseId).catch(() => undefined);
    void database
      .fetchDatabases(databaseDocument.collectionId ?? undefined)
      .catch(() => undefined);
    void users.fetchPage({ limit: 100 }).catch(() => undefined);
  }, [database, users, databaseId, databaseDocument.collectionId]);

  // Showing another view closes the row that is open beside it.
  const viewId = view?.id;
  useEffect(() => {
    setPeek(undefined);
  }, [viewId]);

  // Whether anything matches the search, which the views do not report.
  useEffect(() => {
    if (!search) {
      setNoResults(false);
      return;
    }
    let cancelled = false;
    database
      .fetchRows(databaseId, {
        filters: completeFilters,
        filterOperator,
        query: search,
        limit: 1,
      })
      .then((res) => {
        if (!cancelled) {
          setNoResults(res.ids.length === 0);
        }
        return undefined;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [
    database,
    databaseId,
    search,
    completeFilters,
    filterOperator,
    rowsVersion,
  ]);

  const openRow = useCallback(
    (id: string, rowIds?: string[]) => {
      if (embedded) {
        const path = documents.get(id)?.path;
        if (path) {
          openInTop(path);
        }
        return;
      }
      if (openIn === "full") {
        const path = documents.get(id)?.path;
        if (path) {
          history.push(path);
        }
        return;
      }
      setPeek({ id, rowIds });
    },
    [embedded, openIn, documents, history]
  );

  const rowPeek = useMemo(
    () => ({ openRow, openRowId: peek?.id, available: true, embedded }),
    [openRow, peek?.id, embedded]
  );

  const handleSelectView = (id: string) => {
    if (embedded) {
      setLocalId(id);
    } else {
      const params = new URLSearchParams(location.search);
      params.set("view", id);
      history.replace({
        ...location,
        search: `?${params.toString()}`,
      });
    }
  };

  const saveConfig = (config: DatabaseViewConfig) => {
    if (view) {
      database
        .updateView(view, { config: { ...view.config, ...config } })
        .catch(showError);
    }
  };

  useEffect(() => {
    if (
      view &&
      can.update &&
      view.config.filterOperator === "or" &&
      filterOperator !== "or" &&
      !converted.current.has(view.id)
    ) {
      converted.current.add(view.id);
      database
        .updateView(view, {
          config: { ...view.config, filters, filterOperator },
        })
        .catch(showError);
    }
  }, [database, view, can.update, filters, filterOperator]);

  const saveFilters = (next: DatabaseFilterItem[]) =>
    saveConfig({ filters: next, filterOperator });

  const handleAddFilter = (property: DatabaseProperty | undefined) => {
    saveFilters(addFilter(filters, newFilterFor(property)));
    setOpenFilter(filters.length);
  };

  const handleAddAdvancedFilter = () => {
    saveFilters([...filters, { operator: "and", filters: [newFilter()] }]);
    setOpenFilter(filters.length);
  };

  /** The values a row added with the "New" button starts with. */
  const newRowValues = (): Record<string, DatabasePropertyValue> => {
    const config = view?.config;
    if (
      view?.type === DatabaseViewType.Calendar ||
      view?.type === DatabaseViewType.Timeline
    ) {
      const date =
        properties.find((item) => item.id === config?.datePropertyId) ??
        properties.find((item) => item.type === DatabasePropertyType.Date);
      const today = toDay(new Date());
      return date
        ? { [date.id]: { start: today, end: today, time: false } }
        : {};
    }
    if (view?.type === DatabaseViewType.Board) {
      const selects = properties.filter((item) =>
        DatabasePropertyHelper.isSingleChoice(item.type)
      );
      const groupBy =
        selects.find((item) => item.id === config?.groupByPropertyId) ??
        selects[0];
      const first = groupBy?.options.choices?.[0];
      return groupBy && first ? { [groupBy.id]: first.id } : {};
    }
    return {};
  };

  const handleOpenAutomations = () => {
    dialogs.openModal({
      title: t("Automations"),
      content: (
        <AutomationsPanel
          databaseId={databaseId}
          onClose={dialogs.closeAllModals}
        />
      ),
    });
  };

  const handleNew = async (rowTemplateId?: string | null) => {
    try {
      await database.createRow(databaseId, {
        values: newRowValues(),
        rowTemplateId,
        viewId: view?.id,
      });
      setRowsVersion((version) => version + 1);
    } catch (err) {
      showError(err);
    }
  };

  if (!loaded) {
    return null;
  }

  // A view also works with only the titles of the rows.
  if (properties.length === 0 && !view) {
    return (
      <EmptyState>
        <p>{t("Add a property to use the pages in this database as rows.")}</p>
        {can.update ? (
          <AddPropertyMenu databaseId={databaseId} properties={properties}>
            <TextButton type="button">+ {t("Property")}</TextButton>
          </AddPropertyMenu>
        ) : (
          <p>
            {t("Only people who can edit this database can add properties.")}
          </p>
        )}
      </EmptyState>
    );
  }

  const sortable =
    view?.type !== DatabaseViewType.Calendar && !isForm && !isChart;
  const viewKey = `${view?.id}:${rowsVersion}`;

  return (
    <RowPeekContext.Provider value={rowPeek}>
      <DatabaseSearchContext.Provider value={search}>
        <Wrapper $embedded={embedded}>
          {!embedded && <DatabaseDescription document={databaseDocument} />}
          <Toolbar>
            <ViewTabs
              databaseId={databaseId}
              views={tabViews}
              activeId={view?.id}
              readOnly={!can.update}
              embedded={embedded}
              onSelect={handleSelectView}
            />
            <Controls>
              {can.update && !isForm && (
                <AddFilterMenu
                  properties={properties}
                  disabled={!canAddCondition(filters)}
                  onAdd={handleAddFilter}
                  onAddAdvanced={handleAddAdvancedFilter}
                >
                  <ToolbarButton
                    type="button"
                    aria-label={t("Filter")}
                    $active={filters.length > 0}
                  >
                    {isMobile ? <MenuIcon size={20} /> : t("Filter")}
                  </ToolbarButton>
                </AddFilterMenu>
              )}
              {sortable && (can.update || sorts.length > 0) && (
                <SortMenu
                  sorts={sorts}
                  properties={properties}
                  readOnly={!can.update}
                  onChange={(next) => saveConfig({ sorts: next })}
                >
                  <ToolbarButton
                    type="button"
                    aria-label={t("Sort")}
                    $active={sorts.length > 0}
                  >
                    {isMobile ? <SortAscendingIcon size={20} /> : t("Sort")}
                  </ToolbarButton>
                </SortMenu>
              )}
              {view && hasProperties(view.type) && (
                <PropertiesPanel
                  viewType={view.type}
                  excludeId={
                    view.type === DatabaseViewType.Board
                      ? boardGroupProperty(
                          properties,
                          view.config.groupByPropertyId
                        )?.id
                      : undefined
                  }
                  properties={properties}
                  visibleIds={view.config.visiblePropertyIds}
                  readOnly={!can.update}
                  onChange={(ids) => saveConfig({ visiblePropertyIds: ids })}
                  tableVisibleIds={view.config.timeline?.tablePropertyIds}
                  onTableChange={(tablePropertyIds) =>
                    saveConfig({
                      timeline: { ...view.config.timeline, tablePropertyIds },
                    })
                  }
                />
              )}
              {view && (
                <ViewOptions
                  view={view}
                  properties={properties}
                  readOnly={!can.update}
                  filters={completeFilters}
                  filterOperator={filterOperator}
                  sorts={sorts}
                  onChange={saveConfig}
                  onImported={() => setRowsVersion((version) => version + 1)}
                />
              )}
              {can.update && (
                <ToolbarButton
                  type="button"
                  aria-label={t("Automations")}
                  title={t("Automations")}
                  onClick={handleOpenAutomations}
                >
                  <LightningIcon size={20} />
                </ToolbarButton>
              )}
              {!isForm && <DatabaseSearch onSearch={setSearch} />}
              {embedded && view && can.update && parentEditable && (
                <EmbedViewMenu
                  databaseId={databaseId}
                  view={view}
                  views={views}
                  sourceViewId={sourceViewId}
                />
              )}
              {can.createChildDocument && !isForm && !isChart && (
                <NewRowMenu
                  databaseId={databaseId}
                  canEdit={can.update}
                  view={view}
                  onCreate={(rowTemplateId) => void handleNew(rowTemplateId)}
                />
              )}
            </Controls>
          </Toolbar>

          {search && noResults && (
            <NoResults role="status">{t("No results")}</NoResults>
          )}

          {!isForm && (
            <FilterBar
              filters={filters}
              properties={properties}
              readOnly={!can.update}
              openIndex={openFilter}
              onOpenIndexChange={setOpenFilter}
              onChange={(config) => saveFilters(config.filters ?? filters)}
              onAdd={handleAddFilter}
              onAddAdvanced={handleAddAdvancedFilter}
            />
          )}

          {view && view.type === DatabaseViewType.Chart && (
            <ChartView
              key={viewKey}
              document={databaseDocument}
              view={view}
              properties={properties}
              filters={completeFilters}
              filterOperator={filterOperator}
              sorts={sorts}
              readOnly={!can.update}
            />
          )}
          {view && view.type === DatabaseViewType.Form && (
            <FormView
              key={viewKey}
              document={databaseDocument}
              view={view}
              properties={properties}
              filters={completeFilters}
              filterOperator={filterOperator}
              sorts={sorts}
              readOnly={!can.update}
              canSubmit={can.createChildDocument}
              onSaveConfig={saveConfig}
            />
          )}
          {view && view.type === DatabaseViewType.Board && (
            <BoardView
              key={viewKey}
              document={databaseDocument}
              view={view}
              properties={properties}
              filters={completeFilters}
              filterOperator={filterOperator}
              sorts={sorts}
            />
          )}
          {view && view.type === DatabaseViewType.Calendar && (
            <CalendarView
              key={viewKey}
              document={databaseDocument}
              view={view}
              properties={properties}
              filters={completeFilters}
              filterOperator={filterOperator}
              sorts={sorts}
            />
          )}
          {view && view.type === DatabaseViewType.Timeline && (
            <TimelineView
              key={viewKey}
              document={databaseDocument}
              view={view}
              properties={properties}
              filters={completeFilters}
              filterOperator={filterOperator}
              sorts={sorts}
            />
          )}
          {view && view.type === DatabaseViewType.List && (
            <ListView
              key={viewKey}
              document={databaseDocument}
              view={view}
              properties={properties}
              filters={completeFilters}
              filterOperator={filterOperator}
              sorts={sorts}
            />
          )}
          {view && view.type === DatabaseViewType.Gallery && (
            <GalleryView
              key={viewKey}
              document={databaseDocument}
              view={view}
              properties={properties}
              filters={completeFilters}
              filterOperator={filterOperator}
              sorts={sorts}
            />
          )}
          {isTable && (
            <TableView
              key={viewKey}
              document={databaseDocument}
              view={view}
              properties={properties}
              filters={completeFilters}
              filterOperator={filterOperator}
              sorts={sorts}
              onSaveConfig={saveConfig}
              onAddFilter={handleAddFilter}
            />
          )}
          {peek && openIn !== "full" && (
            <RowPeek
              rowId={peek.id}
              rowIds={peek.rowIds}
              mode={openIn}
              onClose={() => setPeek(undefined)}
              onOpenRow={(id) => setPeek({ id, rowIds: peek.rowIds })}
            />
          )}
        </Wrapper>
      </DatabaseSearchContext.Provider>
    </RowPeekContext.Provider>
  );
});

/** Tells whether a layout lets the user choose the properties it shows. */
const hasProperties = (type: DatabaseViewType) =>
  type === DatabaseViewType.Table ||
  type === DatabaseViewType.List ||
  type === DatabaseViewType.Gallery ||
  type === DatabaseViewType.Board ||
  type === DatabaseViewType.Timeline;

const Wrapper = styled.div<{ $embedded?: boolean }>`
  margin-top: ${(props) => (props.$embedded ? 0 : 16)}px;
`;

const EmptyState = styled.div`
  margin: 32px 0;
  color: ${s("textSecondary")};
`;

const NoResults = styled.div`
  margin: 8px 0;
  color: ${s("textTertiary")};
  font-size: 14px;
`;

const Toolbar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;

  @media (max-width: ${breakpoints.tablet - 1}px) {
    gap: 4px;
    min-width: 0;
  }
`;

const Controls = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  color: ${s("textTertiary")};
  flex-shrink: 0;

  @media (max-width: ${breakpoints.tablet - 1}px) {
    gap: 0;
    margin: 0 -8px 0 auto;
  }
`;

export default Database;
