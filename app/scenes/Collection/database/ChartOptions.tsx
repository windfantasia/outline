import { useTranslation } from "react-i18next";
import styled from "styled-components";
import type { DatabaseChartConfig, DatabaseViewConfig } from "@shared/types";
import { DatabaseChartGroupTypes, DatabasePropertyType } from "@shared/types";
import { InputSelect, type Option } from "~/components/InputSelect";
import Switch from "~/components/Switch";
import type { DatabaseProperty, DatabaseView } from "~/stores/DatabaseStore";

type Props = {
  /** The chart view the options are of. */
  view: DatabaseView;
  /** The database of the view. */
  databaseId: string;
  /** The properties of the database. */
  properties: DatabaseProperty[];
  /** Whether the user may only look at the options. */
  readOnly: boolean;
  /** Called with the part of the view configuration that changed. */
  onChange: (config: DatabaseViewConfig) => void;
};

/** The value standing for no property in a select. */
const none = "none";

/** The value standing for a property that was deleted. */
const deleted = "deleted";

const dateTypes: DatabasePropertyType[] = [
  DatabasePropertyType.Date,
  DatabasePropertyType.CreatedTime,
  DatabasePropertyType.UpdatedTime,
];

/**
 * The options of a chart view, shown in its view options: the kind of chart,
 * what the rows are grouped by and the calculation applied to each group.
 */
export function ChartOptions({ view, properties, readOnly, onChange }: Props) {
  const { t } = useTranslation();
  const chart: DatabaseChartConfig = view.config.chart ?? { kind: "bar" };
  const calculation = chart.calculation ?? "count";

  const groupProperties = properties.filter((property) =>
    DatabaseChartGroupTypes.includes(property.type)
  );
  const numberProperties = properties.filter(
    (property) => property.type === DatabasePropertyType.Number
  );
  const groupProperty = properties.find(
    (property) => property.id === chart.groupPropertyId
  );
  const groupMissing = !!chart.groupPropertyId && !groupProperty;
  const valueMissing =
    !!chart.valuePropertyId &&
    !numberProperties.some((property) => property.id === chart.valuePropertyId);

  const save = (next: DatabaseChartConfig) => {
    onChange({ ...view.config, chart: next });
  };

  const propertyOptions = (
    list: DatabaseProperty[],
    optional: boolean,
    missing: boolean
  ): Option[] => [
    ...(optional
      ? [{ type: "item", label: "—", value: none } satisfies Option]
      : []),
    ...(missing
      ? [
          {
            type: "item",
            label: t("Deleted property"),
            value: deleted,
          } satisfies Option,
        ]
      : []),
    ...list.map((property): Option => ({
      type: "item",
      label: property.name,
      value: property.id,
    })),
  ];

  const kindOptions: Option[] = [
    { type: "item", label: t("Vertical bar"), value: "bar" },
    { type: "item", label: t("Horizontal bar"), value: "horizontal_bar" },
    { type: "item", label: t("Line"), value: "line" },
    { type: "item", label: t("Donut"), value: "donut" },
  ];

  const unitOptions: Option[] = [
    { type: "item", label: t("Day"), value: "day" },
    { type: "item", label: t("Week"), value: "week" },
    { type: "item", label: t("Month"), value: "month" },
    { type: "item", label: t("Quarter"), value: "quarter" },
    { type: "item", label: t("Year"), value: "year" },
  ];

  const calculationOptions: Option[] = [
    { type: "item", label: t("Count"), value: "count" },
    { type: "item", label: t("Sum"), value: "sum" },
    { type: "item", label: t("Average"), value: "average" },
    { type: "item", label: t("Minimum"), value: "min" },
    { type: "item", label: t("Maximum"), value: "max" },
  ];

  const sortOptions: Option[] = [
    { type: "item", label: t("Group order"), value: "group" },
    { type: "item", label: t("Value, ascending"), value: "asc" },
    { type: "item", label: t("Value, descending"), value: "desc" },
  ];

  const handleGroupChange = (id: string) => {
    const { groupPropertyId: _group, ...rest } = chart;
    if (id === none || id === deleted) {
      save(rest);
      return;
    }
    save({ ...rest, groupPropertyId: id });
  };

  const handleCalculationChange = (value: string) => {
    const { valuePropertyId: _value, ...rest } = chart;
    switch (value) {
      case "sum":
      case "average":
      case "min":
      case "max":
        save({
          ...rest,
          calculation: value,
          ...(chart.valuePropertyId && !valueMissing
            ? { valuePropertyId: chart.valuePropertyId }
            : {}),
        });
        return;
      default: {
        const { calculation: _calculation, ...plain } = rest;
        save(plain);
      }
    }
  };

  const handleValuePropertyChange = (id: string) => {
    const { valuePropertyId: _value, ...rest } = chart;
    save(
      id === none || id === deleted ? rest : { ...rest, valuePropertyId: id }
    );
  };

  const handleKindChange = (value: string) => {
    switch (value) {
      case "bar":
      case "horizontal_bar":
      case "line":
      case "donut":
        save({ ...chart, kind: value });
        return;
      default:
        return;
    }
  };

  const handleUnitChange = (value: string) => {
    switch (value) {
      case "day":
      case "week":
      case "month":
      case "quarter":
      case "year":
        save({ ...chart, dateUnit: value });
        return;
      default:
        return;
    }
  };

  const handleSortChange = (value: string) => {
    switch (value) {
      case "group":
      case "asc":
      case "desc":
        save({ ...chart, sort: value });
        return;
      default:
        return;
    }
  };

  return (
    <>
      <Field>
        <InputSelect
          label={t("Chart type")}
          disabled={readOnly}
          value={chart.kind}
          options={kindOptions}
          onChange={handleKindChange}
        />
      </Field>
      <Field>
        <InputSelect
          label={t("Group by")}
          disabled={readOnly}
          value={groupMissing ? deleted : (chart.groupPropertyId ?? none)}
          options={propertyOptions(groupProperties, true, groupMissing)}
          onChange={handleGroupChange}
        />
      </Field>
      {groupProperty && dateTypes.includes(groupProperty.type) && (
        <Field>
          <InputSelect
            label={t("Date unit")}
            disabled={readOnly}
            value={chart.dateUnit ?? "month"}
            options={unitOptions}
            onChange={handleUnitChange}
          />
        </Field>
      )}
      <Field>
        <InputSelect
          label={t("Calculation")}
          disabled={readOnly}
          value={calculation}
          options={calculationOptions}
          onChange={handleCalculationChange}
        />
      </Field>
      {calculation !== "count" && (
        <Field>
          <InputSelect
            label={t("Calculate on")}
            disabled={readOnly || numberProperties.length === 0}
            value={valueMissing ? deleted : (chart.valuePropertyId ?? none)}
            options={propertyOptions(numberProperties, true, valueMissing)}
            onChange={handleValuePropertyChange}
          />
        </Field>
      )}
      <Field>
        <InputSelect
          label={t("Sort")}
          disabled={readOnly}
          value={chart.sort ?? "group"}
          options={sortOptions}
          onChange={handleSortChange}
        />
      </Field>
      <Field>
        <Switch
          label={t("Show values")}
          checked={chart.showValues === true}
          disabled={readOnly}
          onChange={(checked) => save({ ...chart, showValues: checked })}
        />
      </Field>
    </>
  );
}

const Field = styled.div`
  margin-bottom: 12px;

  &:last-child {
    margin-bottom: 0;
  }
`;
