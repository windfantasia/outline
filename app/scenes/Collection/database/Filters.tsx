import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseRowField,
  type DatabaseFilter,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { InputSelect, type Option } from "~/components/InputSelect";
import useStores from "~/hooks/useStores";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { needsValue, newFilterFor, operatorsFor } from "./filterOperators";

/** The types of property whose value is picked from a list of choices. */
const choiceTypes = new Set<DatabasePropertyType>([
  DatabasePropertyType.Select,
  DatabasePropertyType.MultiSelect,
  DatabasePropertyType.Status,
  DatabasePropertyType.Person,
  DatabasePropertyType.CreatedBy,
  DatabasePropertyType.UpdatedBy,
  DatabasePropertyType.Relation,
]);

/** @returns the text of each filter operator. */
export function useOperatorLabels(): Record<DatabaseFilterOperator, string> {
  const { t } = useTranslation();
  return {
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
}

/**
 * Finds what a filter on a property can be set to, for the properties whose
 * value is picked from a list.
 *
 * @returns a function that returns the choices for a property.
 */
function useChoices() {
  const { t } = useTranslation();
  const { users, database } = useStores();

  return (property: DatabaseProperty | undefined) => {
    if (!property) {
      return [];
    }
    if (property.type === DatabasePropertyType.Relation) {
      return database
        .rowDocumentsOf(DatabasePropertyHelper.relationTarget(property))
        .map((document) => ({
          id: document.id,
          name: document.title || t("Untitled"),
        }));
    }
    if (
      property.type === DatabasePropertyType.Person ||
      property.type === DatabasePropertyType.CreatedBy ||
      property.type === DatabasePropertyType.UpdatedBy
    ) {
      return users.orderedData.map((user) => ({
        id: user.id,
        name: user.name,
      }));
    }
    return property.options.choices ?? [];
  };
}

/**
 * Describes filters in a few words, for the chips of the filter bar.
 *
 * @param properties the properties of the collection.
 * @returns a function that returns the name of the property of a filter and
 * a summary of what it compares with.
 */
export function useFilterSummary(properties: DatabaseProperty[]) {
  const { t } = useTranslation();
  const labels = useOperatorLabels();
  const choicesOf = useChoices();

  return (filter: DatabaseFilter): { name: string; summary: string } => {
    const property = properties.find((item) => item.id === filter.propertyId);
    const name = property?.name ?? t("Title");
    const parts: string[] = [];
    if (
      filter.operator !== DatabaseFilterOperator.Is &&
      filter.operator !== DatabaseFilterOperator.Contains
    ) {
      parts.push(labels[filter.operator]);
    }
    if (needsValue(filter.operator) && filter.value !== undefined) {
      if (property?.type === DatabasePropertyType.Checkbox) {
        parts.push(filter.value === false ? t("Unchecked") : t("Checked"));
      } else if (typeof filter.value === "string" && property) {
        parts.push(
          choicesOf(property).find((choice) => choice.id === filter.value)
            ?.name ?? filter.value
        );
      } else if (
        typeof filter.value === "string" ||
        typeof filter.value === "number"
      ) {
        parts.push(String(filter.value));
      }
    }
    return { name, summary: parts.join(" ") };
  };
}

type FilterConditionProps = {
  /** The condition to edit. */
  filter: DatabaseFilter;
  /** The properties of the collection. */
  properties: DatabaseProperty[];
  /** Whether the user may only look at the condition. */
  readOnly: boolean;
  /** Whether to offer a choice of the property, otherwise it is fixed. */
  pickProperty?: boolean;
  /** Called with the changed condition. */
  onChange: (filter: DatabaseFilter) => void;
};

/**
 * Edits one condition: what it applies to, the comparison and the value.
 * Selects are single valued, also for properties that hold several values.
 */
export function FilterCondition({
  filter,
  properties,
  readOnly,
  pickProperty = true,
  onChange,
}: FilterConditionProps) {
  const { t } = useTranslation();
  const labels = useOperatorLabels();
  const choicesOf = useChoices();
  const property = properties.find((item) => item.id === filter.propertyId);
  const type = property?.type ?? "title";
  const choices = choicesOf(property);

  const setValue = (value: DatabaseFilter["value"]) =>
    onChange({ ...filter, value });

  const propertyOptions: Option[] = [
    { type: "item", label: t("Title"), value: DatabaseRowField.Title },
    ...properties
      .filter(
        (item) =>
          item.type !== DatabasePropertyType.Rollup &&
          item.type !== DatabasePropertyType.Formula &&
          item.type !== DatabasePropertyType.Button
      )
      .map((item): Option => ({
        type: "item",
        label: item.name,
        value: item.id,
      })),
  ];

  const operatorOptions: Option[] = operatorsFor(type).map(
    (operator): Option => ({
      type: "item",
      label: labels[operator],
      value: operator,
    })
  );

  let valueInput = null;
  if (needsValue(filter.operator)) {
    if (choiceTypes.has(type as DatabasePropertyType)) {
      valueInput = (
        <Cell>
          <InputSelect
            label={t("Value")}
            labelHidden
            disabled={readOnly}
            value={typeof filter.value === "string" ? filter.value : undefined}
            options={choices.map((choice): Option => ({
              type: "item",
              label: choice.name,
              value: choice.id,
            }))}
            onChange={(value) => setValue(value)}
          />
        </Cell>
      );
    } else if (type === DatabasePropertyType.Checkbox) {
      valueInput = (
        <Cell>
          <InputSelect
            label={t("Value")}
            labelHidden
            disabled={readOnly}
            value={filter.value === false ? "false" : "true"}
            options={[
              { type: "item", label: t("Checked"), value: "true" },
              { type: "item", label: t("Unchecked"), value: "false" },
            ]}
            onChange={(value) => setValue(value === "true")}
          />
        </Cell>
      );
    } else {
      const numeric =
        type === DatabasePropertyType.Number ||
        type === DatabasePropertyType.UniqueId;
      valueInput = (
        <Cell>
          <ValueInput
            key={`${filter.propertyId ?? filter.field}-${type}`}
            inputType={
              type === DatabasePropertyType.Date ||
              type === DatabasePropertyType.CreatedTime ||
              type === DatabasePropertyType.UpdatedTime
                ? "date"
                : numeric
                  ? "number"
                  : "text"
            }
            value={
              typeof filter.value === "string" ||
              typeof filter.value === "number"
                ? String(filter.value)
                : ""
            }
            readOnly={readOnly}
            placeholder={t("Value")}
            onCommit={(text) =>
              setValue(text === "" ? undefined : numeric ? Number(text) : text)
            }
          />
        </Cell>
      );
    }
  }

  return (
    <>
      {pickProperty && (
        <Cell>
          <InputSelect
            label={t("Property")}
            labelHidden
            disabled={readOnly}
            value={filter.propertyId ?? DatabaseRowField.Title}
            options={propertyOptions}
            onChange={(target) => {
              if (target !== (filter.propertyId ?? DatabaseRowField.Title)) {
                // The value and operator of another type do not carry over.
                onChange(
                  newFilterFor(properties.find((item) => item.id === target))
                );
              }
            }}
          />
        </Cell>
      )}
      <Cell>
        <InputSelect
          label={t("Operator")}
          labelHidden
          disabled={readOnly}
          value={filter.operator}
          options={operatorOptions}
          onChange={(operator) =>
            onChange({
              ...filter,
              operator: operator as DatabaseFilterOperator,
            })
          }
        />
      </Cell>
      {valueInput}
    </>
  );
}

type ValueInputProps = {
  value: string;
  inputType: "text" | "number" | "date";
  readOnly: boolean;
  placeholder: string;
  onCommit: (text: string) => void;
};

/**
 * A text, number or date field that saves what was typed when it loses focus,
 * on Enter, and when the popover it is in closes.
 */
function ValueInput({
  value,
  inputType,
  readOnly,
  placeholder,
  onCommit,
}: ValueInputProps) {
  const [text, setText] = useState(value);
  const latest = useRef({ text, value, onCommit });
  useEffect(() => {
    latest.current = { text, value, onCommit };
  });

  const commit = () => {
    if (latest.current.text !== latest.current.value) {
      latest.current.onCommit(latest.current.text);
    }
  };

  // Closing the popover removes the field without a blur event.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => commit, []);

  return (
    <FilterInput
      type={inputType}
      value={text}
      disabled={readOnly}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={(ev) => setText(ev.target.value)}
      onBlur={commit}
      onKeyDown={(ev) => {
        if (ev.key === "Enter") {
          commit();
        }
      }}
    />
  );
}

const Cell = styled.div`
  flex: 1 1 0;
  min-width: 90px;
`;

const FilterInput = styled.input`
  width: 100%;
  height: 32px;
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
  background: ${s("background")};
  color: ${s("text")};
  font-size: 14px;
  padding: 0 8px;
  color-scheme: light dark;

  &:focus {
    outline: none;
    border-color: ${s("inputBorderFocused")};
  }

  &:disabled {
    color: ${s("placeholder")};
  }
`;
