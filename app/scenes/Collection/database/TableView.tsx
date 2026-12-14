import { observer } from "mobx-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabaseCalculation,
  DatabasePropertyType,
  type DatabaseViewConfig,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import type { DatabaseProperty, DatabaseView } from "~/stores/DatabaseStore";
import Button from "~/components/Button";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import { client } from "~/utils/ApiClient";
import { HeaderButton, Select, TextButton, showError } from "./common";
import PropertyForm from "./PropertyForm";
import PropertyValue, { formatNumber } from "./PropertyValue";
import {
  clampColumnWidth,
  columnWidthOf,
  setPropertyVisible,
  visibleProperties,
} from "./tableColumns";
import { flattenTree } from "./tableTree";
import useAllRows, { maxRows } from "./useAllRows";
import type { ViewProps } from "./common";

type Props = Omit<ViewProps, "view"> & {
  /** The view being displayed, none while the collection has no views. */
  view?: DatabaseView;
  /** Saves a change of the configuration of the view. */
  onSaveConfig: (config: DatabaseViewConfig) => void;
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
 * Displays the rows of a collection as a table, with a column for each
 * property that is shown. Values are edited in place.
 */
const TableView = observer(function TableView_({
  collection,
  view,
  properties,
  filters,
  filterOperator,
  sorts,
  onSaveConfig,
}: Props) {
  const { t } = useTranslation();
  const { database, documents, policies } = useStores();
  const can = usePolicy(collection);
  const collectionId = collection.id;
  const config = view?.config;
  const subItems = config?.subItems === true;

  const [rowIds, setRowIds] = useState<string[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [addingProperty, setAddingProperty] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [refresh, setRefresh] = useState(0);
  const [results, setResults] = useState<Results>({});
  const [resizing, setResizing] = useState<{ key: string; width: number }>();
  const request = useRef(0);
  const dragStart = useRef<{ x: number; width: number } | undefined>(undefined);

  const columns = useMemo(
    () => visibleProperties(properties, config?.visiblePropertyIds),
    [properties, config?.visiblePropertyIds]
  );

  const queryKey = JSON.stringify([filters, filterOperator, sorts]);

  const fetchRows = useCallback(
    async (offset: number) => {
      const current = ++request.current;
      try {
        const res = await database.fetchRows(collectionId, {
          filters,
          filterOperator,
          sorts,
          offset,
          limit: pageSize,
        });
        // A newer request has replaced this one, its result wins.
        if (current !== request.current) {
          return;
        }
        setRowIds((ids) => (offset === 0 ? res.ids : [...ids, ...res.ids]));
        setHasMore(res.hasMore);
      } catch (err) {
        showError(err);
      }
    },
    // The query key stands in for the filters and sorts it is built from.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [database, collectionId, queryKey]
  );

  useEffect(() => {
    if (!subItems) {
      void fetchRows(0);
    }
  }, [subItems, fetchRows]);

  const all = useAllRows(
    collectionId,
    { filters, filterOperator, sorts },
    subItems
  );

  const ids = subItems ? all.rowIds : rowIds;
  const entries = subItems
    ? flattenTree(
        ids.map((id) => ({
          id,
          parentId: documents.get(id)?.parentDocumentId,
        })),
        collapsed
      )
    : ids.map((id) => ({ id, depth: 0, hasChildren: false }));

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
  ]);

  // The footer is calculated again a moment after the last change.
  useEffect(() => {
    const [calcFilters, calcOperator, calcs] = JSON.parse(calculateKey) as [
      typeof filters,
      typeof filterOperator | null,
      Record<string, DatabaseCalculation>,
    ];
    if (Object.keys(calcs).length === 0) {
      setResults({});
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      database
        .calculate(collectionId, {
          filters: calcFilters,
          // An operator that is not set comes back from JSON as null.
          filterOperator: calcOperator ?? undefined,
          calculations: calcs,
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
  }, [database, collectionId, calculateKey]);

  const recalculate = () => setRefresh((value) => value + 1);

  const handleAddRow = async (parentDocumentId?: string) => {
    try {
      const id = await database.createRow(
        collectionId,
        parentDocumentId ? { parentDocumentId } : {}
      );
      if (subItems) {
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

  const handleDeleteProperty = (property: DatabaseProperty) => {
    if (
      window.confirm(
        t("Delete the property “{{ name }}” and its values?", {
          name: property.name,
        })
      )
    ) {
      database.deleteProperty(property).catch(showError);
    }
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
    can.update && <ResizeHandle aria-hidden="true" {...resizeProps(key)} />;

  const calculationLabels: Record<DatabaseCalculation, string> = {
    [DatabaseCalculation.CountAll]: t("Count all"),
    [DatabaseCalculation.CountValues]: t("Count values"),
    [DatabaseCalculation.CountEmpty]: t("Count empty"),
    [DatabaseCalculation.Sum]: t("Sum"),
    [DatabaseCalculation.Average]: t("Average"),
    [DatabaseCalculation.Min]: t("Min"),
    [DatabaseCalculation.Max]: t("Max"),
    [DatabaseCalculation.PercentChecked]: t("Percent checked"),
  };

  const setCalculation = (key: string, value: string) => {
    const next = { ...calculations };
    if (value) {
      next[key] = value as DatabaseCalculation;
    } else {
      delete next[key];
    }
    onSaveConfig({ calculations: next });
  };

  const footerCell = (key: string, property?: DatabaseProperty) => {
    const calculation = calculations?.[key];
    const options = DatabasePropertyHelper.calculationsFor(
      property?.type ?? "title"
    );
    return (
      <FootCell key={key}>
        {can.update ? (
          <Select
            value={calculation ?? ""}
            aria-label={t("Calculate")}
            onChange={(ev) => setCalculation(key, ev.target.value)}
          >
            <option value="">—</option>
            {options.map((option) => (
              <option key={option} value={option}>
                {calculationLabels[option]}
              </option>
            ))}
          </Select>
        ) : (
          calculation && <span>{calculationLabels[calculation]}</span>
        )}
        {calculation && key in results && (
          <Result>
            {formatCalculation(calculation, results[key], property)}
          </Result>
        )}
      </FootCell>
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
              {columns.map((property) => (
                <Th key={property.id}>
                  <HeaderCell>
                    <span>{property.name}</span>
                    {can.update && (
                      <HeaderButton
                        type="button"
                        aria-label={t("Delete")}
                        title={t("Delete")}
                        onClick={() => handleDeleteProperty(property)}
                      >
                        ×
                      </HeaderButton>
                    )}
                  </HeaderCell>
                  {resizeHandle(property.id)}
                </Th>
              ))}
              {can.update && (
                <Th>
                  <TextButton
                    type="button"
                    onClick={() => setAddingProperty((value) => !value)}
                  >
                    + {t("Property")}
                  </TextButton>
                </Th>
              )}
            </tr>
          </thead>
          <tbody>
            {entries.map(({ id, depth, hasChildren }) => {
              const document = documents.get(id);
              if (!document) {
                return null;
              }
              const canUpdate = !!policies.abilities(id).update;
              return (
                <tr key={id}>
                  <Td>
                    <TitleCell style={{ paddingLeft: depth * indentWidth }}>
                      {subItems &&
                        (hasChildren ? (
                          <ToggleButton
                            type="button"
                            aria-label={
                              collapsed.has(id) ? t("Expand") : t("Collapse")
                            }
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
                      {subItems && can.createDocument && (
                        <AddSubItem
                          type="button"
                          title={t("Add sub-item")}
                          aria-label={t("Add sub-item")}
                          onClick={() => handleAddRow(id)}
                        >
                          +
                        </AddSubItem>
                      )}
                      <OpenLink to={document.path}>{t("Open")}</OpenLink>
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
                          DatabasePropertyHelper.isComputed(property.type)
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
                </tr>
              );
            })}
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
      </Scroll>

      {entries.length === 0 && <NoRows>{t("No rows match this view.")}</NoRows>}

      <Footer>
        {can.createDocument && (
          <TextButton type="button" onClick={() => handleAddRow()}>
            + {t("New row")}
          </TextButton>
        )}
        {!subItems && hasMore && (
          <Button neutral onClick={() => fetchRows(rowIds.length)}>
            {t("Load more")}
          </Button>
        )}
        {subItems && all.truncated && (
          <NoRows>
            {t("Only the first {{ count }} rows are shown.", {
              count: maxRows,
            })}
          </NoRows>
        )}
      </Footer>

      {addingProperty && (
        <FormPanel>
          <PropertyForm
            onCancel={() => setAddingProperty(false)}
            onSubmit={async (attrs) => {
              try {
                const id = await database.createProperty(collectionId, attrs);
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
                setAddingProperty(false);
              } catch (err) {
                showError(err);
              }
            }}
          />
        </FormPanel>
      )}
    </>
  );
});

/**
 * Formats the result of a calculation for the footer of a column.
 *
 * @param calculation the calculation the result is of.
 * @param value the result from the server.
 * @param property the property of the column, none for the title.
 * @returns the text to display.
 */
function formatCalculation(
  calculation: DatabaseCalculation,
  value: number | string | null | undefined,
  property?: DatabaseProperty
) {
  if (value === null || value === undefined) {
    return "—";
  }
  switch (calculation) {
    case DatabaseCalculation.PercentChecked:
      return `${value}%`;
    case DatabaseCalculation.Average:
      return property
        ? formatNumber(property, String(Math.round(Number(value) * 100) / 100))
        : String(value);
    case DatabaseCalculation.Sum:
    case DatabaseCalculation.Min:
    case DatabaseCalculation.Max:
      if (property?.type === DatabasePropertyType.Date) {
        return String(value).slice(0, 10);
      }
      return property ? formatNumber(property, String(value)) : String(value);
    default:
      return String(value);
  }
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

const Td = styled.td`
  padding: 2px 2px;
  border-bottom: 1px solid ${s("divider")};
  border-right: 1px solid ${s("divider")};
  vertical-align: middle;
  height: 34px;
  overflow: hidden;

  &:last-child {
    border-right: 0;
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
`;

const Result = styled.div`
  margin-top: 2px;
  color: ${s("text")};
  font-weight: 500;
`;

const HeaderCell = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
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

const OpenLink = styled(Link)`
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

const FormPanel = styled.div`
  margin: 0 0 32px;
  padding: 12px;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
`;

export default TableView;
