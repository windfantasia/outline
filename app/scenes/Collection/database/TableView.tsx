import type { DragEndEvent } from "@dnd-kit/core";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { observer } from "mobx-react";
import { ExpandedIcon, PlusIcon } from "outline-icons";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  type DatabaseCalculation,
  DatabaseFilterOperator,
  DatabasePropertyType,
  type DatabasePropertyValue,
  type DatabaseSort,
  type DatabaseViewConfig,
} from "@shared/types";
import { dateLocale } from "@shared/utils/date";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import type { DatabaseProperty, DatabaseView } from "~/stores/DatabaseStore";
import Button from "~/components/Button";
import NudeButton from "~/components/NudeButton";
import useMobile from "~/hooks/useMobile";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import useUserLocale from "~/hooks/useUserLocale";
import { client } from "~/utils/ApiClient";
import { AddPropertyMenu } from "./AddPropertyMenu";
import { CalculationMenu } from "./CalculationMenu";
import {
  calculationShortLabel,
  formatCalculation,
  type ColumnType,
} from "./calculations";
import { TextButton, mobileQuery, showError } from "./common";
import { addFilter } from "./filterTree";
import { PropertyMenu } from "./PropertyMenu";
import PropertyValue from "./PropertyValue";
import { PeekLink } from "./PeekLink";
import { RowMenu } from "./RowMenu";
import {
  clampColumnWidth,
  columnWidthOf,
  setPropertyVisible,
  visibleProperties,
} from "./tableColumns";
import { TableGroupHeader } from "./TableGroupHeader";
import { groupRowValues, groupRows, isGroupable } from "./tableGroups";
import useStructureKey from "./useStructureKey";
import { flattenTree, type TreeEntry } from "./tableTree";
import { useDatabaseSearch } from "./DatabaseSearchContext";
import useAllRows, { maxRows } from "./useAllRows";
import { useRowColorBackground } from "./useRowColorBackground";
import type { ViewProps } from "./common";

type Props = Omit<ViewProps, "view"> & {
  /** The view being displayed, none while the database has no views. */
  view?: DatabaseView;
  /** Saves a change of the configuration of the view. */
  onSaveConfig: (config: DatabaseViewConfig) => void;
  /**
   * Adds a condition on a property to the filters and opens it for editing.
   * An empty condition is added to the saved filters when unset.
   */
  onAddFilter?: (property: DatabaseProperty) => void;
};

type Results = Record<string, number | string | null>;

const pageSize = 100;

/** How long to wait for further changes before calculating the footer. */
const calculateDelay = 300;

/** The width of the column that holds the button to add a property. */
const addColumnWidth = 120;

/** The indentation of each level of sub-items, in pixels. */
const indentWidth = 20;

/**
 * Displays the rows of a database as a table, with a column for each
 * property that is shown. Values are edited in place.
 */
const TableView = observer(function TableView_({
  document: databaseDocument,
  view,
  properties,
  filters,
  filterOperator,
  sorts,
  onSaveConfig,
  onAddFilter,
}: Props) {
  const { t } = useTranslation();
  const { database, documents, policies } = useStores();
  const can = usePolicy(databaseDocument);
  const isMobile = useMobile();
  const databaseId = databaseDocument.id;
  const config = view?.config;
  const subItems = config?.subItems === true;
  const locale = dateLocale(useUserLocale());
  const groupBy = properties.find(
    (property) =>
      property.id === config?.groupByPropertyId && isGroupable(property.type)
  );
  // Sub-items and groups lay rows out by their values, so every row is loaded.
  const allRows = subItems || !!groupBy;

  const [rowIds, setRowIds] = useState<string[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [menuPropertyId, setMenuPropertyId] = useState<string>();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set()
  );
  const [refresh, setRefresh] = useState(0);
  const [results, setResults] = useState<Results>({});
  const [resizing, setResizing] = useState<{ key: string; width: number }>();
  const request = useRef(0);
  const dragStart = useRef<{ x: number; width: number } | undefined>(undefined);

  const columns = useMemo(
    () => visibleProperties(properties, config?.visiblePropertyIds),
    [properties, config?.visiblePropertyIds]
  );

  const search = useDatabaseSearch();
  const query = search || undefined;
  const queryKey = JSON.stringify([filters, filterOperator, sorts, query]);
  // Results of formulas are calculated again when a formula changes.
  const formulaRevision = database.formulaRevision;
  // Rows are loaded again when documents are added to or removed from the
  // database, also by someone else.
  const structure = useStructureKey(databaseId);

  const fetchRows = useCallback(
    async (offset: number) => {
      const current = ++request.current;
      try {
        const res = await database.fetchRows(databaseId, {
          filters,
          filterOperator,
          sorts,
          query,
          offset,
          limit: pageSize,
        });
        // A newer request has replaced this one, its result wins.
        if (current !== request.current) {
          return;
        }
        setRowIds((ids) => (offset === 0 ? res.ids : [...ids, ...res.ids]));
        setHasMore(res.hasMore);
        setLoaded(true);
      } catch (err) {
        showError(err);
      }
    },
    // The query key stands in for the filters and sorts it is built from.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [database, databaseId, queryKey, formulaRevision, structure]
  );

  useEffect(() => {
    if (!allRows) {
      void fetchRows(0);
    }
  }, [allRows, fetchRows]);

  const all = useAllRows(
    databaseId,
    { filters, filterOperator, sorts },
    allRows
  );

  const ids = (allRows ? all.rowIds : rowIds).filter((id) => documents.get(id));
  const entriesOf = (rowsIds: string[]): TreeEntry[] =>
    subItems
      ? flattenTree(
          rowsIds.map((id) => ({
            id,
            parentId: documents.get(id)?.parentDocumentId,
          })),
          collapsed
        )
      : rowsIds.map((id) => ({ id, depth: 0, hasChildren: false }));
  // A filter leaves groups without rows, which are then not shown.
  const groups = groupBy
    ? groupRows(
        ids.map((id) => ({ id, value: database.getValue(id, groupBy.id) })),
        groupBy
      ).filter((group) => filters.length === 0 || group.rowIds.length > 0)
    : undefined;
  // The rows in the order they are shown, for the peek to move between.
  const flatIds = (
    groups ? groups.flatMap((group) => entriesOf(group.rowIds)) : entriesOf(ids)
  ).map((entry) => entry.id);

  const calculations = config?.calculations;
  const activeCalculations = useMemo(() => {
    // Calculations of deleted or hidden columns, or that do not fit the type
    // of the column, are not sent as the server rejects them.
    const types = new Map<string, DatabasePropertyType | "title">([
      ["title", "title"],
      ...columns.map((column): [string, DatabasePropertyType] => [
        column.id,
        column.type,
      ]),
    ]);
    return Object.fromEntries(
      Object.entries(calculations ?? {}).filter(([key, calculation]) => {
        const type = types.get(key);
        return (
          type !== undefined &&
          DatabasePropertyHelper.calculationsFor(type).includes(calculation)
        );
      })
    );
  }, [calculations, columns]);
  const calculateKey = JSON.stringify([
    filters,
    filterOperator,
    activeCalculations,
    refresh,
    query,
  ]);

  // The footer is calculated again a moment after the last change.
  useEffect(() => {
    const [calcFilters, calcOperator, calcs, , calcQuery] = JSON.parse(
      calculateKey
    ) as [
      typeof filters,
      typeof filterOperator | null,
      Record<string, DatabaseCalculation>,
      number,
      string | null,
    ];
    if (Object.keys(calcs).length === 0) {
      setResults({});
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      database
        .calculate(databaseId, {
          filters: calcFilters,
          // An operator that is not set comes back from JSON as null.
          filterOperator: calcOperator ?? undefined,
          calculations: calcs,
          query: calcQuery ?? undefined,
        })
        .then((res) => {
          if (!cancelled) {
            setResults(res.data);
          }
        })
        .catch(showError);
    }, calculateDelay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [database, databaseId, calculateKey]);

  const recalculate = () => setRefresh((value) => value + 1);

  const handleAddRow = async (
    parentDocumentId?: string,
    values?: Record<string, DatabasePropertyValue>
  ) => {
    try {
      const id = await database.createRow(databaseId, {
        ...(view ? { viewId: view.id } : {}),
        ...(parentDocumentId ? { parentDocumentId } : {}),
        ...(values ? { values } : {}),
      });
      if (allRows) {
        all.addRow(id);
        if (parentDocumentId) {
          setCollapsed((previous) => {
            const next = new Set(previous);
            next.delete(parentDocumentId);
            return next;
          });
        }
      } else {
        setRowIds((current) => [...current, id]);
      }
      recalculate();
    } catch (err) {
      showError(err);
    }
  };

  /** Loads the rows again, for changes that are not in the lists. */
  const reloadRows = () => {
    if (allRows) {
      all.reload();
    } else {
      void fetchRows(0);
    }
  };

  const handleDeleteRow = async (id: string) => {
    const document = documents.get(id);
    if (!document) {
      return;
    }
    try {
      await document.delete();
    } catch (err) {
      showError(err);
      return;
    }
    // Sub-items go to the trash with their parent, so the list is loaded again.
    setRowIds((current) => current.filter((other) => other !== id));
    all.removeRow(id);
    if (allRows) {
      all.reload();
    }
    recalculate();
    toast(t("Row moved to trash"), {
      duration: 5000,
      action: {
        label: t("Undo"),
        onClick: async () => {
          try {
            await document.restore();
            reloadRows();
            recalculate();
          } catch (err) {
            showError(err);
          }
        },
      },
    });
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  const handleColumnDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) {
      return;
    }
    const ids = columns.map((column) => column.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from >= 0 && to >= 0) {
      onSaveConfig({ visiblePropertyIds: arrayMove(ids, from, to) });
    }
  };

  const handleSort = (
    property: DatabaseProperty,
    direction: DatabaseSort["direction"]
  ) => onSaveConfig({ sorts: [{ propertyId: property.id, direction }] });

  const handleFilter = (property: DatabaseProperty) =>
    onAddFilter
      ? onAddFilter(property)
      : onSaveConfig({
          filters: addFilter(config?.filters ?? [], {
            propertyId: property.id,
            operator:
              property.type === DatabasePropertyType.File
                ? DatabaseFilterOperator.IsEmpty
                : [
                      DatabasePropertyType.Text,
                      DatabasePropertyType.Url,
                      DatabasePropertyType.Email,
                      DatabasePropertyType.Phone,
                    ].includes(property.type)
                  ? DatabaseFilterOperator.Contains
                  : DatabaseFilterOperator.Is,
          }),
        });

  const handleHide = (property: DatabaseProperty) =>
    onSaveConfig({
      visiblePropertyIds: setPropertyVisible(
        properties,
        config?.visiblePropertyIds,
        property.id,
        false
      ),
    });

  const handlePropertyCreated = (id: string) => {
    // A view with a list of columns shows the new one as well.
    if (view && config?.visiblePropertyIds) {
      onSaveConfig({
        visiblePropertyIds: setPropertyVisible(
          properties,
          config.visiblePropertyIds,
          id,
          true
        ),
      });
    }
    setMenuPropertyId(id);
  };

  const toggleCollapsed = (id: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });

  const widthOf = (key: string) =>
    resizing?.key === key
      ? resizing.width
      : columnWidthOf(config?.columnWidths, key);

  const resizeProps = (key: string) => ({
    onPointerDown: (ev: React.PointerEvent<HTMLElement>) => {
      if (ev.button !== 0) {
        return;
      }
      ev.preventDefault();
      ev.currentTarget.setPointerCapture(ev.pointerId);
      const width = widthOf(key);
      dragStart.current = { x: ev.clientX, width };
      setResizing({ key, width });
    },
    onPointerMove: (ev: React.PointerEvent<HTMLElement>) => {
      const start = dragStart.current;
      if (start) {
        setResizing({
          key,
          width: clampColumnWidth(start.width + ev.clientX - start.x),
        });
      }
    },
    onPointerUp: (ev: React.PointerEvent<HTMLElement>) => {
      const start = dragStart.current;
      if (!start) {
        return;
      }
      dragStart.current = undefined;
      setResizing(undefined);
      const width = clampColumnWidth(start.width + ev.clientX - start.x);
      if (width !== start.width) {
        onSaveConfig({
          columnWidths: { ...config?.columnWidths, [key]: width },
        });
      }
    },
    onPointerCancel: () => {
      dragStart.current = undefined;
      setResizing(undefined);
    },
  });

  const resizeHandle = (key: string) =>
    can.update &&
    !isMobile && <ResizeHandle aria-hidden="true" {...resizeProps(key)} />;

  const setCalculation = (
    key: string,
    value: DatabaseCalculation | undefined
  ) => {
    const next = { ...calculations };
    if (value) {
      next[key] = value;
    } else {
      delete next[key];
    }
    onSaveConfig({ calculations: next });
  };

  const footerCell = (key: string, property?: DatabaseProperty) => {
    const type: ColumnType = property?.type ?? "title";
    const calculation = activeCalculations[key];
    const content = calculation ? (
      <>
        <CalculationLabel>
          {calculationShortLabel(calculation, type, t)}
        </CalculationLabel>
        {key in results && (
          <Result>
            {formatCalculation(calculation, results[key], property, locale, t)}
          </Result>
        )}
      </>
    ) : null;
    return (
      <FootCell key={key}>
        {can.update ? (
          <CalculationMenu
            type={type}
            value={calculation}
            onChange={(next) => setCalculation(key, next)}
          >
            <CalculationButton
              type="button"
              $empty={!calculation}
              aria-label={t("Calculate")}
            >
              {content ?? (
                <>
                  {t("Calculate")} <ExpandedIcon size={16} />
                </>
              )}
            </CalculationButton>
          </CalculationMenu>
        ) : (
          content
        )}
      </FootCell>
    );
  };

  const toggleGroup = (key: string) =>
    setCollapsedGroups((previous) => {
      const next = new Set(previous);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });

  const columnCount = columns.length + 1 + (can.update ? 1 : 0);

  const renderRow = (
    { id, depth, hasChildren }: TreeEntry,
    groupValues?: Record<string, DatabasePropertyValue>
  ) => {
    const document = documents.get(id);
    if (!document) {
      return null;
    }
    const abilities = policies.abilities(id);
    const canUpdate = !!abilities.update;
    return (
      <ColoredRow key={id} view={view} rowId={id}>
        <Td>
          <TitleCell style={{ paddingLeft: depth * indentWidth }}>
            {abilities.delete && (
              <RowMenu
                rowId={id}
                rowIds={flatIds}
                path={document.path}
                onDelete={() => handleDeleteRow(id)}
              />
            )}
            {subItems &&
              (hasChildren ? (
                <ToggleButton
                  type="button"
                  aria-label={collapsed.has(id) ? t("Expand") : t("Collapse")}
                  aria-expanded={!collapsed.has(id)}
                  onClick={() => toggleCollapsed(id)}
                >
                  {collapsed.has(id) ? "▸" : "▾"}
                </ToggleButton>
              ) : (
                <ToggleSpacer />
              ))}
            <TitleInput
              document={document}
              readOnly={!canUpdate}
              placeholder={t("Untitled")}
              onSaved={recalculate}
            />
            {subItems && can.createChildDocument && (
              <AddSubItem
                type="button"
                title={t("Add sub-item")}
                aria-label={t("Add sub-item")}
                onClick={() => handleAddRow(id, groupValues)}
              >
                +
              </AddSubItem>
            )}
            <OpenLink to={document.path} rowId={id} rowIds={flatIds}>
              {t("Open")}
            </OpenLink>
          </TitleCell>
        </Td>
        {columns.map((property) => (
          <Td key={property.id}>
            <PropertyValue
              property={property}
              documentId={id}
              value={database.getValue(id, property.id)}
              readOnly={
                !canUpdate ||
                (DatabasePropertyHelper.isComputed(property.type) &&
                  property.type !== DatabasePropertyType.Button)
              }
              onChange={(value) =>
                database
                  .setValue(id, property.id, value)
                  .then(recalculate)
                  .catch(showError)
              }
            />
          </Td>
        ))}
        {can.update && <Td />}
      </ColoredRow>
    );
  };

  const showFooter = can.update || Object.keys(activeCalculations).length > 0;
  const totalWidth =
    widthOf("title") +
    columns.reduce((sum, column) => sum + widthOf(column.id), 0) +
    (can.update ? addColumnWidth : 0);

  return (
    <>
      <Scroll>
        <DndContext
          sensors={sensors}
          modifiers={[restrictToHorizontalAxis]}
          collisionDetection={closestCenter}
          onDragEnd={handleColumnDragEnd}
        >
          <Table style={{ width: totalWidth }}>
            <colgroup>
              <col style={{ width: widthOf("title") }} />
              {columns.map((column) => (
                <col key={column.id} style={{ width: widthOf(column.id) }} />
              ))}
              {can.update && <col style={{ width: addColumnWidth }} />}
            </colgroup>
            <thead>
              <tr>
                <Th>
                  <HeaderCell>
                    <span>{t("Title")}</span>
                  </HeaderCell>
                  {resizeHandle("title")}
                </Th>
                <SortableContext
                  items={columns.map((column) => column.id)}
                  strategy={horizontalListSortingStrategy}
                >
                  {columns.map((property) => (
                    <SortableHeader
                      key={property.id}
                      property={property}
                      canUpdate={!!can.update}
                      dragDisabled={isMobile}
                      open={menuPropertyId === property.id}
                      onOpenChange={(open) =>
                        setMenuPropertyId(open ? property.id : undefined)
                      }
                      onSort={(direction) => handleSort(property, direction)}
                      onFilter={() => handleFilter(property)}
                      onHide={() => handleHide(property)}
                    >
                      {resizeHandle(property.id)}
                    </SortableHeader>
                  ))}
                </SortableContext>
                {can.update && (
                  <Th>
                    <AddPropertyMenu
                      databaseId={databaseId}
                      properties={properties}
                      onCreated={handlePropertyCreated}
                    >
                      <NudeButton size={24} aria-label={t("Add property")}>
                        <PlusIcon size={20} />
                      </NudeButton>
                    </AddPropertyMenu>
                  </Th>
                )}
              </tr>
            </thead>
            <tbody>
              {groups && groupBy
                ? groups.map((group) => {
                    const collapsedGroup = collapsedGroups.has(group.key);
                    return (
                      <Fragment key={group.key}>
                        <TableGroupHeader
                          group={group}
                          property={groupBy}
                          count={group.rowIds.length}
                          collapsed={collapsedGroup}
                          onToggle={() => toggleGroup(group.key)}
                          colSpan={columnCount}
                        />
                        {!collapsedGroup &&
                          entriesOf(group.rowIds).map((entry) =>
                            renderRow(entry, groupRowValues(groupBy, group))
                          )}
                        {can.createChildDocument && (
                          <tr>
                            <NewCell colSpan={columnCount}>
                              <TextButton
                                type="button"
                                onClick={() =>
                                  handleAddRow(
                                    undefined,
                                    groupRowValues(groupBy, group)
                                  )
                                }
                              >
                                {t("+ New")}
                              </TextButton>
                            </NewCell>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })
                : entriesOf(ids).map((entry) => renderRow(entry))}
            </tbody>
            {showFooter && (
              <tfoot>
                <tr>
                  {footerCell("title")}
                  {columns.map((property) => footerCell(property.id, property))}
                  {can.update && <FootCell />}
                </tr>
              </tfoot>
            )}
          </Table>
        </DndContext>
      </Scroll>

      {(allRows ? all.loaded : loaded) && ids.length === 0 && (
        <NoRows>{t("No rows match this view.")}</NoRows>
      )}

      <Footer>
        {can.createChildDocument && !groupBy && (
          <TextButton type="button" onClick={() => handleAddRow()}>
            {t("+ New")}
          </TextButton>
        )}
        {!allRows && hasMore && (
          <Button neutral onClick={() => fetchRows(rowIds.length)}>
            {t("Load more")}
          </Button>
        )}
        {allRows && all.truncated && (
          <NoRows>
            {t("Only the first {{ count }} rows are shown.", {
              count: maxRows,
            })}
          </NoRows>
        )}
      </Footer>
    </>
  );
});

type SortableHeaderProps = {
  property: DatabaseProperty;
  canUpdate: boolean;
  /** Turns off moving the column by dragging, as on narrow screens. */
  dragDisabled?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSort: (direction: DatabaseSort["direction"]) => void;
  onFilter: () => void;
  onHide: () => void;
  /** The handle to resize the column. */
  children?: React.ReactNode;
};

/**
 * The header of a property column. Clicking it opens the menu of the property
 * and dragging it sideways moves the column, both for users who may edit.
 */
function SortableHeader({
  property,
  canUpdate,
  dragDisabled,
  open,
  onOpenChange,
  onSort,
  onFilter,
  onHide,
  children,
}: SortableHeaderProps) {
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: property.id, disabled: !canUpdate || dragDisabled });

  const label = <span>{property.name}</span>;

  return (
    <Th
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        zIndex: isDragging ? 1 : undefined,
      }}
    >
      {canUpdate ? (
        <PropertyMenu
          property={property}
          open={open}
          onOpenChange={onOpenChange}
          onSort={onSort}
          onFilter={onFilter}
          onHide={onHide}
        >
          <HeaderButtonCell type="button" {...(dragDisabled ? {} : listeners)}>
            {label}
          </HeaderButtonCell>
        </PropertyMenu>
      ) : (
        <HeaderCell>{label}</HeaderCell>
      )}
      {children}
    </Th>
  );
}

type TitleInputProps = {
  document: { id: string; title: string };
  readOnly: boolean;
  placeholder: string;
  onSaved: () => void;
};

/** Edits the title of a row, saving when the input loses focus. */
const TitleInput = observer(function TitleInput_({
  document,
  readOnly,
  placeholder,
  onSaved,
}: TitleInputProps) {
  const { documents } = useStores();
  const [draft, setDraft] = useState(document.title);

  const [previous, setPrevious] = useState(document.title);

  // A title changed elsewhere replaces the draft.
  if (previous !== document.title) {
    setPrevious(document.title);
    setDraft(document.title);
  }

  const commit = async () => {
    const title = draft.trim();
    if (title === document.title) {
      return;
    }
    try {
      const res = await client.post("/documents.update", {
        id: document.id,
        title,
      });
      documents.add(res.data);
      onSaved();
    } catch (err) {
      setDraft(document.title);
      showError(err);
    }
  };

  return (
    <TitleField
      value={draft}
      readOnly={readOnly}
      placeholder={placeholder}
      onChange={(ev) => setDraft(ev.target.value)}
      onBlur={commit}
      onKeyDown={(ev) => {
        if (ev.key === "Enter") {
          ev.currentTarget.blur();
        }
      }}
    />
  );
});

const Scroll = styled.div`
  overflow-x: auto;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
`;

const Table = styled.table`
  --database-number-align: right;
  border-collapse: collapse;
  min-width: 100%;
  table-layout: fixed;
  font-size: 14px;
`;

const Th = styled.th`
  position: relative;
  text-align: left;
  font-weight: 500;
  font-size: 13px;
  color: ${s("textSecondary")};
  background: ${s("backgroundSecondary")};
  padding: 6px 8px;
  border-bottom: 1px solid ${s("divider")};
  border-right: 1px solid ${s("divider")};
  white-space: nowrap;
  overflow: hidden;

  &:last-child {
    border-right: 0;
  }

  ${mobileQuery} {
    &:first-child {
      position: sticky;
      left: 0;
      z-index: 2;
      box-shadow: 1px 0 0 ${s("divider")};
    }
  }
`;

const ResizeHandle = styled.div`
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 6px;
  cursor: col-resize;
  touch-action: none;

  &:hover {
    background: ${s("divider")};
  }
`;

type ColoredRowProps = {
  /** The view whose color rules apply. */
  view: DatabaseView | undefined;
  /** The id of the row document. */
  rowId: string;
  children: React.ReactNode;
};

/**
 * A line of the table, tinted with the color the color rules of the view give
 * the row. It reads the values of the row itself, so a change re-renders this
 * line and not the whole table.
 */
const ColoredRow = observer(function ColoredRow_({
  view,
  rowId,
  children,
}: ColoredRowProps) {
  const background = useRowColorBackground(view, rowId);
  return (
    <tr
      style={
        background
          ? ({ "--row-color": background } as React.CSSProperties)
          : undefined
      }
    >
      {children}
    </tr>
  );
});

const Td = styled.td`
  padding: 2px 2px;
  border-bottom: 1px solid ${s("divider")};
  border-right: 1px solid ${s("divider")};
  vertical-align: middle;
  height: 34px;
  overflow: hidden;
  background-image: linear-gradient(
    var(--row-color, transparent),
    var(--row-color, transparent)
  );

  &:last-child {
    border-right: 0;
  }

  ${mobileQuery} {
    &:first-child {
      position: sticky;
      left: 0;
      z-index: 1;
      background-color: ${s("background")};
      box-shadow: 1px 0 0 ${s("divider")};
    }
  }
`;

const FootCell = styled.td`
  padding: 4px 8px;
  border-top: 1px solid ${s("divider")};
  border-right: 1px solid ${s("divider")};
  background: ${s("backgroundSecondary")};
  font-size: 13px;
  color: ${s("textSecondary")};
  overflow: hidden;

  &:last-child {
    border-right: 0;
  }

  ${mobileQuery} {
    &:first-child {
      position: sticky;
      left: 0;
      z-index: 1;
      box-shadow: 1px 0 0 ${s("divider")};
    }
  }
`;

const CalculationButton = styled.button<{ $empty: boolean }>`
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 8px;
  width: 100%;
  min-height: 24px;
  margin: 0;
  padding: 2px 4px;
  border: 0;
  border-radius: 4px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: var(--pointer);
  opacity: ${(props) => (props.$empty ? 0 : 1)};

  td:hover &,
  &:focus-visible,
  &[data-state="open"] {
    opacity: 1;
  }

  &:hover {
    background: ${s("divider")};
  }
`;

const CalculationLabel = styled.span`
  color: ${s("textTertiary")};
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.04em;
  text-transform: uppercase;
`;

const Result = styled.span`
  color: ${s("text")};
  font-weight: 500;
`;

const NewCell = styled.td`
  padding: 2px 8px;
  border-bottom: 1px solid ${s("divider")};
`;

const HeaderCell = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
`;

const HeaderButtonCell = styled.button`
  display: flex;
  align-items: center;
  width: 100%;
  margin: -2px -4px;
  padding: 2px 4px;
  border: 0;
  border-radius: 4px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: var(--pointer);
  touch-action: none;

  ${mobileQuery} {
    touch-action: auto;
  }

  &:hover {
    background: ${s("divider")};
  }
`;

const TitleCell = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  padding-right: 6px;
`;

const ToggleButton = styled.button`
  flex: 0 0 16px;
  width: 16px;
  border: 0;
  padding: 0;
  background: none;
  color: ${s("textTertiary")};
  cursor: var(--pointer);
`;

const ToggleSpacer = styled.span`
  flex: 0 0 16px;
`;

const AddSubItem = styled.button`
  border: 0;
  padding: 0 4px;
  background: none;
  color: ${s("textTertiary")};
  font-size: 14px;
  cursor: var(--pointer);
  opacity: 0;

  tr:hover &,
  &:focus {
    opacity: 1;
  }
`;

const TitleField = styled.input`
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  padding: 4px 6px;
  border-radius: 4px;
  background: transparent;
  color: ${s("text")};
  font-size: 14px;
  font-weight: 500;

  &:hover,
  &:focus {
    background: ${s("backgroundSecondary")};
  }
`;

const OpenLink = styled(PeekLink)`
  font-size: 12px;
  color: ${s("textTertiary")};
  white-space: nowrap;
  opacity: 0;

  tr:hover &,
  &:focus {
    opacity: 1;
  }
`;

const NoRows = styled.p`
  margin: 16px 8px;
  color: ${s("textTertiary")};
  font-size: 14px;
`;

const Footer = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 8px 0 32px;
`;

export default TableView;
