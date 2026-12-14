import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseRowField,
  type DatabaseFilter,
  type DatabaseFilterItem,
  type DatabaseViewConfig,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import useStores from "~/hooks/useStores";
import { HeaderButton, Select, TextButton } from "./common";
import {
  addFilter,
  addGroup,
  newFilter,
  removeFilter,
  removeGroup,
  setGroupOperator,
  updateFilter,
  type FilterJoin,
} from "./filterTree";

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

type FiltersProps = {
  /** The filters and groups of the view. */
  filters: DatabaseFilterItem[];
  /** How the top level filters are combined, "and" when unset. */
  filterOperator?: FilterJoin;
  /** The properties of the collection. */
  properties: DatabaseProperty[];
  /** Whether the user may only look at the filters. */
  readOnly: boolean;
  /** Called with the part of the view configuration that changed. */
  onChange: (config: DatabaseViewConfig) => void;
};

/** Edits the filters of a view: conditions, and groups of conditions. */
export function Filters({
  filters,
  filterOperator,
  properties,
  readOnly,
  onChange,
}: FiltersProps) {
  const { t } = useTranslation();

  if (filters.length === 0) {
    return null;
  }

  const row = (filter: DatabaseFilter, index: number, groupIndex?: number) => (
    <FilterRow
      key={index}
      filter={filter}
      properties={properties}
      readOnly={readOnly}
      onChange={(next) =>
        onChange({ filters: updateFilter(filters, index, next, groupIndex) })
      }
      onRemove={() =>
        onChange({ filters: removeFilter(filters, index, groupIndex) })
      }
    />
  );

  return (
    <FilterList>
      {filters.length > 1 && (
        <JoinSelect
          value={filterOperator ?? "and"}
          readOnly={readOnly}
          onChange={(next) => onChange({ filterOperator: next })}
        />
      )}
      {filters.map((item, index) => {
        if (!DatabasePropertyHelper.isFilterGroup(item)) {
          return row(item, index);
        }
        return (
          <GroupBox key={index}>
            <FilterLine>
              <JoinSelect
                value={item.operator}
                readOnly={readOnly}
                onChange={(next) =>
                  onChange({ filters: setGroupOperator(filters, index, next) })
                }
              />
              {!readOnly && (
                <HeaderButton
                  type="button"
                  aria-label={t("Remove")}
                  onClick={() =>
                    onChange({ filters: removeGroup(filters, index) })
                  }
                >
                  ×
                </HeaderButton>
              )}
            </FilterLine>
            {item.filters.map((filter, i) => row(filter, i, index))}
            {!readOnly && (
              <div>
                <TextButton
                  type="button"
                  onClick={() =>
                    onChange({
                      filters: addFilter(filters, newFilter(), index),
                    })
                  }
                >
                  + {t("Filter")}
                </TextButton>
              </div>
            )}
          </GroupBox>
        );
      })}
    </FilterList>
  );
}

type AddFilterButtonsProps = {
  /** The filters and groups of the view. */
  filters: DatabaseFilterItem[];
  /** Called with the part of the view configuration that changed. */
  onChange: (config: DatabaseViewConfig) => void;
};

/** Buttons that add a condition, or a group of conditions, to the view. */
export function AddFilterButtons({ filters, onChange }: AddFilterButtonsProps) {
  const { t } = useTranslation();
  return (
    <>
      <TextButton
        type="button"
        onClick={() => onChange({ filters: addFilter(filters, newFilter()) })}
      >
        + {t("Filter")}
      </TextButton>
      <TextButton
        type="button"
        onClick={() => onChange({ filters: addGroup(filters) })}
      >
        {t("+ Filter group")}
      </TextButton>
    </>
  );
}

type JoinSelectProps = {
  value: FilterJoin;
  readOnly: boolean;
  onChange: (value: FilterJoin) => void;
};

/** Chooses whether all, or any, of a set of conditions must match. */
function JoinSelect({ value, readOnly, onChange }: JoinSelectProps) {
  const { t } = useTranslation();
  return (
    <Select
      value={value}
      disabled={readOnly}
      onChange={(ev) => onChange(ev.target.value as FilterJoin)}
    >
      <option value="and">{t("All conditions")}</option>
      <option value="or">{t("Any condition")}</option>
    </Select>
  );
}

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

const GroupBox = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
`;

const FilterList = styled.div`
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
