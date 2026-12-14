import { observer } from "mobx-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseRowField,
  DatabaseViewType,
  type DatabaseFilter,
  type DatabaseViewConfig,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import type Collection from "~/models/Collection";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import Button from "~/components/Button";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import { client } from "~/utils/ApiClient";
import BoardView from "./BoardView";
import CalendarView from "./CalendarView";
import { HeaderButton, Select, TextButton, showError } from "./common";
import PropertyForm from "./PropertyForm";
import PropertyValue from "./PropertyValue";
import TimelineView from "./TimelineView";

type Props = {
  /** The collection to display as a database. */
  collection: Collection;
};

const pageSize = 100;

/** The operators offered for each type of property. */
const operatorsFor = (type: DatabasePropertyType | "title") => {
  const O = DatabaseFilterOperator;
  switch (type) {
    case "title":
      return [O.Contains, O.Is, O.IsNot];
    case DatabasePropertyType.Number:
      return [
        O.Is,
        O.IsNot,
        O.GreaterThan,
        O.LessThan,
        O.IsEmpty,
        O.IsNotEmpty,
      ];
    case DatabasePropertyType.Checkbox:
      return [O.Is];
    case DatabasePropertyType.UniqueId:
      return [
        O.Is,
        O.IsNot,
        O.GreaterThan,
        O.LessThan,
        O.IsEmpty,
        O.IsNotEmpty,
      ];
    case DatabasePropertyType.Date:
      return [O.Is, O.Before, O.After, O.IsEmpty, O.IsNotEmpty];
    case DatabasePropertyType.CreatedTime:
    case DatabasePropertyType.UpdatedTime:
      return [O.Is, O.Before, O.After];
    case DatabasePropertyType.CreatedBy:
    case DatabasePropertyType.UpdatedBy:
      return [O.Is, O.IsNot];
    case DatabasePropertyType.Select:
    case DatabasePropertyType.Status:
    case DatabasePropertyType.MultiSelect:
    case DatabasePropertyType.Person:
    case DatabasePropertyType.Relation:
      return [O.Is, O.IsNot, O.IsEmpty, O.IsNotEmpty];
    default:
      return [O.Contains, O.Is, O.IsNot, O.IsEmpty, O.IsNotEmpty];
  }
};

/**
 * Displays the documents of a collection as rows of a table, with a column
 * for each property defined on the collection. Values are edited in place.
 */
const Database = observer(function Database_({ collection }: Props) {
  const { t } = useTranslation();
  const { database, documents, policies, users } = useStores();
  const can = usePolicy(collection);
  const collectionId = collection.id;

  const properties = database.propertiesFor(collectionId);
  const views = database.viewsFor(collectionId);
  const [viewId, setViewId] = useState<string | undefined>();
  const view = views.find((item) => item.id === viewId) ?? views[0];

  const isTable = !view || view.type === DatabaseViewType.Table;

  const [loaded, setLoaded] = useState(false);
  const [rowIds, setRowIds] = useState<string[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [addingProperty, setAddingProperty] = useState(false);
  const request = useRef(0);

  const filters = useMemo(() => view?.config.filters ?? [], [view]);
  const sorts = useMemo(() => view?.config.sorts ?? [], [view]);

  // Filters that are still being filled in are not sent to the server.
  const completeFilters = useMemo(
    () =>
      filters.filter(
        (filter) =>
          filter.operator === DatabaseFilterOperator.IsEmpty ||
          filter.operator === DatabaseFilterOperator.IsNotEmpty ||
          (filter.value !== undefined && filter.value !== "")
      ),
    [filters]
  );
  const queryKey = JSON.stringify([completeFilters, sorts]);

  useEffect(() => {
    void database
      .fetchSchema(collectionId)
      .catch(showError)
      .finally(() => setLoaded(true));
    void users.fetchPage({ limit: 100 }).catch(() => undefined);
  }, [database, users, collectionId]);

  const fetchRows = useCallback(
    async (offset: number) => {
      const current = ++request.current;
      try {
        const res = await database.fetchRows(collectionId, {
          filters: completeFilters,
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
    if (loaded && properties.length > 0 && isTable) {
      void fetchRows(0);
    }
  }, [loaded, properties.length, isTable, fetchRows]);

  const saveConfig = (config: DatabaseViewConfig) => {
    if (view) {
      database
        .updateView(view, { config: { ...view.config, ...config } })
        .catch(showError);
    }
  };

  const handleAddRow = async () => {
    try {
      const id = await database.createRow(collectionId, {});
      setRowIds((ids) => [...ids, id]);
    } catch (err) {
      showError(err);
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
            onSubmit={(attrs) =>
              database.createProperty(collectionId, attrs).catch(showError)
            }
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
          {can.update && (
            <TextButton
              type="button"
              onClick={() =>
                saveConfig({
                  filters: [
                    ...filters,
                    {
                      field: DatabaseRowField.Title,
                      operator: DatabaseFilterOperator.Contains,
                    },
                  ],
                })
              }
            >
              + {t("Filter")}
            </TextButton>
          )}
        </Controls>
      </Toolbar>

      {filters.length > 0 && (
        <Filters>
          {filters.map((filter, index) => (
            <FilterRow
              key={index}
              filter={filter}
              properties={properties}
              readOnly={!can.update}
              onChange={(next) =>
                saveConfig({
                  filters: filters.map((item, i) =>
                    i === index ? next : item
                  ),
                })
              }
              onRemove={() =>
                saveConfig({ filters: filters.filter((_, i) => i !== index) })
              }
            />
          ))}
        </Filters>
      )}

      {view && view.type === DatabaseViewType.Board && (
        <BoardView
          collection={collection}
          view={view}
          properties={properties}
          filters={completeFilters}
          sorts={sorts}
        />
      )}
      {view && view.type === DatabaseViewType.Calendar && (
        <CalendarView
          collection={collection}
          view={view}
          properties={properties}
          filters={completeFilters}
          sorts={sorts}
        />
      )}
      {view && view.type === DatabaseViewType.Timeline && (
        <TimelineView
          collection={collection}
          view={view}
          properties={properties}
          filters={completeFilters}
          sorts={sorts}
        />
      )}
      {isTable && (
        <>
          <Scroll>
            <Table>
              <thead>
                <tr>
                  <Th style={{ minWidth: 240 }}>{t("Title")}</Th>
                  {properties.map((property) => (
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
                {rowIds.map((id) => {
                  const document = documents.get(id);
                  if (!document) {
                    return null;
                  }
                  const canUpdate = !!policies.abilities(id).update;
                  return (
                    <tr key={id}>
                      <Td>
                        <TitleCell>
                          <TitleInput
                            document={document}
                            readOnly={!canUpdate}
                            placeholder={t("Untitled")}
                          />
                          <OpenLink to={document.path}>{t("Open")}</OpenLink>
                        </TitleCell>
                      </Td>
                      {properties.map((property) => (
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
            </Table>
          </Scroll>

          {rowIds.length === 0 && (
            <NoRows>{t("No rows match this view.")}</NoRows>
          )}

          <Footer>
            {can.createDocument && (
              <TextButton type="button" onClick={handleAddRow}>
                + {t("New row")}
              </TextButton>
            )}
            {hasMore && (
              <Button neutral onClick={() => fetchRows(rowIds.length)}>
                {t("Load more")}
              </Button>
            )}
          </Footer>
        </>
      )}

      {addingProperty && (
        <FormPanel>
          <PropertyForm
            onCancel={() => setAddingProperty(false)}
            onSubmit={async (attrs) => {
              try {
                await database.createProperty(collectionId, attrs);
                setAddingProperty(false);
              } catch (err) {
                showError(err);
              }
            }}
          />
        </FormPanel>
      )}
    </Wrapper>
  );
});

type TitleInputProps = {
  document: { id: string; title: string };
  readOnly: boolean;
  placeholder: string;
};

/** Edits the title of a row, saving when the input loses focus. */
const TitleInput = observer(function TitleInput_({
  document,
  readOnly,
  placeholder,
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

type FilterRowProps = {
  filter: DatabaseFilter;
  properties: DatabaseProperty[];
  readOnly: boolean;
  onChange: (filter: DatabaseFilter) => void;
  onRemove: () => void;
};

/** Edits one filter: what it applies to, the comparison and the value. */
function FilterRow({
  filter,
  properties,
  readOnly,
  onChange,
  onRemove,
}: FilterRowProps) {
  const { t } = useTranslation();
  const { users, documents } = useStores();
  const property = properties.find((item) => item.id === filter.propertyId);
  const type = property?.type ?? "title";
  const operators = operatorsFor(type);
  const needsValue =
    filter.operator !== DatabaseFilterOperator.IsEmpty &&
    filter.operator !== DatabaseFilterOperator.IsNotEmpty;

  const operatorLabels: Record<DatabaseFilterOperator, string> = {
    [DatabaseFilterOperator.Is]: t("is"),
    [DatabaseFilterOperator.IsNot]: t("is not"),
    [DatabaseFilterOperator.Contains]: t("contains"),
    [DatabaseFilterOperator.IsEmpty]: t("is empty"),
    [DatabaseFilterOperator.IsNotEmpty]: t("is not empty"),
    [DatabaseFilterOperator.GreaterThan]: ">",
    [DatabaseFilterOperator.LessThan]: "<",
    [DatabaseFilterOperator.Before]: t("is before"),
    [DatabaseFilterOperator.After]: t("is after"),
    [DatabaseFilterOperator.Within]: t("is within"),
  };

  const choices =
    type === DatabasePropertyType.Relation && property
      ? documents.inCollection(property.collectionId).map((document) => ({
          id: document.id,
          name: document.title || t("Untitled"),
        }))
      : type === DatabasePropertyType.Person
        ? users.orderedData.map((user) => ({ id: user.id, name: user.name }))
        : type === DatabasePropertyType.CreatedBy ||
            type === DatabasePropertyType.UpdatedBy
          ? users.orderedData.map((user) => ({ id: user.id, name: user.name }))
          : (property?.options.choices ?? []);

  const setValue = (value: DatabaseFilter["value"]) =>
    onChange({ ...filter, value });

  let valueInput = null;
  if (needsValue) {
    if (
      type === DatabasePropertyType.Select ||
      type === DatabasePropertyType.MultiSelect ||
      type === DatabasePropertyType.Status ||
      type === DatabasePropertyType.Person ||
      type === DatabasePropertyType.CreatedBy ||
      type === DatabasePropertyType.UpdatedBy ||
      type === DatabasePropertyType.Relation
    ) {
      valueInput = (
        <Select
          value={typeof filter.value === "string" ? filter.value : ""}
          disabled={readOnly}
          onChange={(ev) => setValue(ev.target.value || undefined)}
        >
          <option value="">—</option>
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </Select>
      );
    } else if (type === DatabasePropertyType.Checkbox) {
      valueInput = (
        <Select
          value={filter.value === false ? "false" : "true"}
          disabled={readOnly}
          onChange={(ev) => setValue(ev.target.value === "true")}
        >
          <option value="true">{t("Checked")}</option>
          <option value="false">{t("Unchecked")}</option>
        </Select>
      );
    } else {
      valueInput = (
        <FilterInput
          key={`${filter.propertyId ?? filter.field}-${type}`}
          type={
            type === DatabasePropertyType.Date ||
            type === DatabasePropertyType.CreatedTime ||
            type === DatabasePropertyType.UpdatedTime
              ? "date"
              : type === DatabasePropertyType.Number ||
                  type === DatabasePropertyType.UniqueId
                ? "number"
                : "text"
          }
          defaultValue={
            typeof filter.value === "string" || typeof filter.value === "number"
              ? String(filter.value)
              : ""
          }
          disabled={readOnly}
          onBlur={(ev) => {
            const text = ev.target.value;
            setValue(
              text === ""
                ? undefined
                : type === DatabasePropertyType.Number ||
                    type === DatabasePropertyType.UniqueId
                  ? Number(text)
                  : text
            );
          }}
          onKeyDown={(ev) => {
            if (ev.key === "Enter") {
              ev.currentTarget.blur();
            }
          }}
        />
      );
    }
  }

  return (
    <FilterLine>
      <Select
        value={filter.propertyId ?? DatabaseRowField.Title}
        disabled={readOnly}
        onChange={(ev) => {
          const target = ev.target.value;
          const next = properties.find((item) => item.id === target);
          const nextOperators = operatorsFor(next?.type ?? "title");
          // The value and operator of another type do not carry over.
          onChange({
            ...(next
              ? { propertyId: next.id }
              : { field: DatabaseRowField.Title }),
            operator: nextOperators[0],
            value:
              next?.type === DatabasePropertyType.Checkbox ? true : undefined,
          });
        }}
      >
        <option value={DatabaseRowField.Title}>{t("Title")}</option>
        {properties.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </Select>
      <Select
        value={filter.operator}
        disabled={readOnly}
        onChange={(ev) =>
          onChange({
            ...filter,
            operator: ev.target.value as DatabaseFilterOperator,
          })
        }
      >
        {operators.map((operator) => (
          <option key={operator} value={operator}>
            {operatorLabels[operator]}
          </option>
        ))}
      </Select>
      {valueInput}
      {!readOnly && (
        <HeaderButton type="button" aria-label={t("Remove")} onClick={onRemove}>
          ×
        </HeaderButton>
      )}
    </FilterLine>
  );
}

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

const Filters = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 8px;
`;

const FilterLine = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
`;

const FilterInput = styled.input`
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
  background: ${s("background")};
  color: ${s("text")};
  font-size: 13px;
  padding: 3px 6px;
  width: 160px;
  color-scheme: light dark;
`;

const Scroll = styled.div`
  overflow-x: auto;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
`;

const Table = styled.table`
  border-collapse: collapse;
  width: 100%;
  font-size: 14px;
`;

const Th = styled.th`
  text-align: left;
  font-weight: 500;
  font-size: 13px;
  color: ${s("textSecondary")};
  background: ${s("backgroundSecondary")};
  padding: 6px 8px;
  border-bottom: 1px solid ${s("divider")};
  border-right: 1px solid ${s("divider")};
  white-space: nowrap;
  min-width: 140px;

  &:last-child {
    border-right: 0;
  }
`;

const Td = styled.td`
  padding: 2px 2px;
  border-bottom: 1px solid ${s("divider")};
  border-right: 1px solid ${s("divider")};
  vertical-align: middle;
  height: 34px;

  &:last-child {
    border-right: 0;
  }

  tr:last-child > & {
    border-bottom: 0;
  }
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

export default Database;
