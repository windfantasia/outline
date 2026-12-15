import { observe } from "mobx";
import { observer } from "mobx-react";
import * as VisuallyHidden from "radix-ui/visually-hidden";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type {
  DatabaseAggregateResult,
  DatabaseChartConfig,
} from "@shared/types";
import { DatabasePropertyType } from "@shared/types";
import useStores from "~/hooks/useStores";
import { ChartBars } from "./ChartBars";
import { ChartDonut } from "./ChartDonut";
import { ChartLine } from "./ChartLine";
import { ChartRows } from "./ChartRows";
import type { ChartHover } from "./ChartTooltip";
import { ChartTooltip } from "./ChartTooltip";
import type { ChartDateUnit, ChartItem } from "./chartLayout";
import { chartItems, chartTableRows } from "./chartLayout";
import type { ViewProps } from "./common";
import { Message, TextButton } from "./common";
import { useDatabaseSearch } from "./DatabaseSearchContext";
import useStructureKey from "./useStructureKey";

type Props = ViewProps & {
  /** Whether the user may only look at the chart and not change the database. */
  readOnly: boolean;
};

/** How long changes are collected before the chart is calculated again. */
const settleDelay = 300;

const dateTypes: DatabasePropertyType[] = [
  DatabasePropertyType.Date,
  DatabasePropertyType.CreatedTime,
  DatabasePropertyType.UpdatedTime,
];

/**
 * Shows the rows of a database as a chart: the rows are grouped and a value is
 * calculated for each group, as set in the configuration of the view.
 */
export const ChartView = observer(function ChartView({
  document,
  view,
  properties,
  filters,
  filterOperator,
  sorts,
}: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  const databaseId = document.id;
  const search = useDatabaseSearch();
  const structure = useStructureKey(databaseId);
  const formulaRevision = database.formulaRevision;
  const [result, setResult] = useState<DatabaseAggregateResult>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [generation, setGeneration] = useState(0);
  const [valuesTick, setValuesTick] = useState(0);
  const [hover, setHover] = useState<ChartHover | null>(null);
  const [selectedId, setSelectedId] = useState<string>();

  const config: DatabaseChartConfig = view.config.chart ?? { kind: "bar" };
  const settings = JSON.stringify({ config, filters, filterOperator, sorts });
  const groupProperty = properties.find(
    (property) => property.id === config.groupPropertyId
  );
  const dateUnit: ChartDateUnit | undefined =
    groupProperty && dateTypes.includes(groupProperty.type)
      ? (config.dateUnit ?? "month")
      : undefined;
  const checkbox = groupProperty?.type === DatabasePropertyType.Checkbox;

  // Rows whose values were changed, here or by someone else, change the chart.
  useEffect(
    () =>
      observe(database.values, (change) => {
        if (change.type !== "add") {
          setValuesTick((tick) => tick + 1);
        }
      }),
    [database]
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await database.aggregate(
          databaseId,
          view.id,
          search || undefined
        );
        // A newer request has replaced this one, its result wins.
        if (active) {
          setResult(res);
          setGeneration((n) => n + 1);
          setFailed(false);
          setLoading(false);
        }
      } catch {
        if (active) {
          setFailed(true);
          setLoading(false);
        }
      }
    }, settleDelay);
    return () => {
      window.clearTimeout(timer);
      active = false;
    };
  }, [
    database,
    databaseId,
    view,
    settings,
    search,
    structure,
    formulaRevision,
    valuesTick,
    retry,
  ]);

  const labels = useMemo(
    () => ({
      none: t("No value"),
      other: t("Other"),
      all: t("All"),
      yes: t("Checked"),
      no: t("Unchecked"),
    }),
    [t]
  );

  const items = useMemo(
    () =>
      result ? chartItems(result.groups, { labels, dateUnit, checkbox }) : [],
    [result, labels, dateUnit, checkbox]
  );
  const tableRows = useMemo(() => chartTableRows(items), [items]);

  const selected: ChartItem | undefined = items.find(
    (item) => item.id === selectedId
  );
  const showValues = config.showValues === true;
  const description = t("Chart of {{ rows }} rows in {{ count }} groups.", {
    rows: result?.total ?? 0,
    count: items.length,
  });

  const handleHover = (item: ChartItem | null, x?: number, y?: number) => {
    if (!item || x === undefined || y === undefined) {
      setHover(null);
      return;
    }
    setHover({ item, x, y });
  };

  const handleSelect = (item: ChartItem) => {
    setSelectedId((id) => (id === item.id ? undefined : item.id));
  };

  if (!result) {
    if (failed) {
      return (
        <Wrapper>
          <Message>{t("The chart could not be loaded.")}</Message>
          <TextButton type="button" onClick={() => setRetry((n) => n + 1)}>
            {t("Try again")}
          </TextButton>
        </Wrapper>
      );
    }
    return (
      <Wrapper>
        <Message role="status">{t("Loading…")}</Message>
      </Wrapper>
    );
  }

  if (items.length === 0) {
    return (
      <Wrapper>
        <Message role="status">{t("No data")}</Message>
      </Wrapper>
    );
  }

  function renderChart() {
    switch (config.kind) {
      case "donut":
        return <ChartDonut {...shared} />;
      case "line":
        return <ChartLine {...shared} />;
      default:
        return (
          <ChartBars
            {...shared}
            horizontal={config.kind === "horizontal_bar"}
          />
        );
    }
  }

  const shared = {
    items,
    showValues,
    selectedId,
    label: description,
    onHover: handleHover,
    onSelect: handleSelect,
  };

  return (
    <Wrapper aria-busy={loading}>
      {failed && (
        <Message role="alert">
          {t("The chart could not be updated.")}{" "}
          <TextButton type="button" onClick={() => setRetry((n) => n + 1)}>
            {t("Try again")}
          </TextButton>
        </Message>
      )}
      <Scroll $dimmed={loading}>{renderChart()}</Scroll>
      <VisuallyHidden.Root asChild>
        <table>
          <caption>{description}</caption>
          <thead>
            <tr>
              <th scope="col">{t("Group")}</th>
              <th scope="col">{t("Value")}</th>
              <th scope="col">{t("Rows")}</th>
            </tr>
          </thead>
          <tbody>
            {tableRows.map((row, index) => (
              <tr key={items[index].id}>
                <th scope="row">{row.label}</th>
                <td>{row.value}</td>
                <td>{row.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </VisuallyHidden.Root>
      {hover && <ChartTooltip hover={hover} />}
      {selected && (
        <ChartRows
          key={selected.id}
          databaseId={databaseId}
          viewId={view.id}
          group={selected}
          query={search}
          refreshKey={generation}
          onClose={() => setSelectedId(undefined)}
        />
      )}
    </Wrapper>
  );
});

const Wrapper = styled.div`
  padding: 16px 0;
  color: ${s("text")};
`;

const Scroll = styled.div<{ $dimmed: boolean }>`
  overflow-x: auto;
  opacity: ${(props) => (props.$dimmed ? 0.6 : 1)};
  transition: opacity 100ms ease-in-out;
`;
