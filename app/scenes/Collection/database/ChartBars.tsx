import { useRef } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  ChartYAxis,
  GridLine,
  TickLabel,
  ValueLabel,
  verticalMargin,
} from "./ChartAxis";
import type { ChartItem } from "./chartLayout";
import { formatChartValue, niceScale, truncateLabel } from "./chartLayout";
import type { ChartHoverHandler } from "./ChartTooltip";
import useAvailableWidth from "./useAvailableWidth";

type Props = {
  /** The groups to draw as bars. */
  items: ChartItem[];
  /** Whether the bars lie, running to the right, instead of standing. */
  horizontal: boolean;
  /** Whether the value is written at the end of each bar. */
  showValues: boolean;
  /** The id of the group whose rows are listed, if any. */
  selectedId?: string;
  /** Describes the chart to a screen reader. */
  label: string;
  /** Called when the mouse or focus comes to a bar or leaves it. */
  onHover: ChartHoverHandler;
  /** Called when a bar is clicked or chosen with the keyboard. */
  onSelect: (item: ChartItem) => void;
};

const bandWidth = 56;
const rowHeight = 30;

/** A bar chart, with vertical or horizontal bars. */
export function ChartBars({
  items,
  horizontal,
  showValues,
  selectedId,
  label,
  onHover,
  onSelect,
}: Props) {
  const { t } = useTranslation();
  const svgRef = useRef<SVGSVGElement>(null);
  const available = useAvailableWidth(svgRef, 640);
  const scale = niceScale(
    Math.min(0, ...items.map((item) => item.value)),
    Math.max(0, ...items.map((item) => item.value))
  );
  const range = scale.max - scale.min || 1;

  const describe = (item: ChartItem) =>
    t("{{ name }}, {{ value }}, {{ count }} rows", {
      name: item.label,
      value: formatChartValue(item.hasValue ? item.value : null),
      count: item.count,
    });

  const bar = (item: ChartItem, rect: Rect, valueLabel: ValueAt) => (
    <g key={item.id}>
      <Bar
        {...rect}
        rx={2}
        fill={item.color}
        tabIndex={0}
        role="button"
        aria-label={describe(item)}
        aria-pressed={selectedId === item.id}
        $selected={selectedId === item.id}
        onClick={() => onSelect(item)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSelect(item);
          }
        }}
        onMouseEnter={(event) => onHover(item, event.clientX, event.clientY)}
        onMouseMove={(event) => onHover(item, event.clientX, event.clientY)}
        onMouseLeave={() => onHover(null)}
        onFocus={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          onHover(item, box.left + box.width / 2, box.top);
        }}
        onBlur={() => onHover(null)}
      />
      {showValues && (
        <ValueLabel {...valueLabel} aria-hidden="true">
          {formatChartValue(item.hasValue ? item.value : null)}
        </ValueLabel>
      )}
    </g>
  );

  if (horizontal) {
    const margin = { top: 8, right: 56, bottom: 28, left: 140 };
    const width = Math.max(320, Math.min(available, 1024));
    const plotWidth = width - margin.left - margin.right;
    const height = margin.top + items.length * rowHeight + margin.bottom;
    const x = (value: number) =>
      margin.left + (plotWidth * (value - scale.min)) / range;
    const zero = x(0);

    return (
      <Svg
        ref={svgRef}
        role="img"
        aria-label={label}
        viewBox={`0 0 ${width} ${height}`}
        style={{ maxWidth: width }}
      >
        <g aria-hidden="true">
          {scale.ticks.map((tick) => (
            <g key={tick}>
              <GridLine
                x1={x(tick)}
                x2={x(tick)}
                y1={margin.top}
                y2={height - margin.bottom}
                $zero={tick === 0}
              />
              <TickLabel
                x={x(tick)}
                y={height - margin.bottom + 16}
                textAnchor="middle"
              >
                {formatChartValue(tick)}
              </TickLabel>
            </g>
          ))}
        </g>
        {items.map((item, index) => {
          const top = margin.top + index * rowHeight;
          const end = x(item.value);
          const rect = {
            x: Math.min(zero, end),
            y: top + 5,
            width: Math.max(Math.abs(end - zero), item.value === 0 ? 0 : 1),
            height: rowHeight - 10,
          };
          return (
            <g key={item.id}>
              <CategoryLabel
                x={margin.left - 8}
                y={top + rowHeight / 2}
                textAnchor="end"
                dy="0.32em"
                aria-hidden="true"
              >
                {truncateLabel(item.label, 20)}
              </CategoryLabel>
              {bar(item, rect, {
                x: item.value < 0 ? rect.x - 4 : rect.x + rect.width + 4,
                y: top + rowHeight / 2,
                dy: "0.32em",
                textAnchor: item.value < 0 ? "end" : "start",
              })}
            </g>
          );
        })}
      </Svg>
    );
  }

  const margin = verticalMargin;
  // Charts with many groups are wider than the space and scroll.
  const width = Math.max(
    280,
    available,
    items.length > 12
      ? items.length * bandWidth + margin.left + margin.right
      : 0
  );
  const height = 320;
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const band = plotWidth / Math.max(1, items.length);
  const y = (value: number) =>
    margin.top + plotHeight * (1 - (value - scale.min) / range);
  const zero = y(0);
  const barWidth = Math.min(64, band * 0.7);
  const labelEvery = Math.max(1, Math.ceil(28 / band));
  const labelChars = Math.max(3, Math.floor((band * labelEvery) / 6.5));

  return (
    <Svg
      ref={svgRef}
      role="img"
      aria-label={label}
      viewBox={`0 0 ${width} ${height}`}
      style={{ minWidth: width }}
    >
      <ChartYAxis
        scale={scale}
        top={margin.top}
        height={plotHeight}
        left={margin.left}
        right={width - margin.right}
      />
      {items.map((item, index) => {
        const cx = margin.left + band * index + band / 2;
        const end = y(item.value);
        const rect = {
          x: cx - barWidth / 2,
          y: Math.min(zero, end),
          width: barWidth,
          height: Math.max(Math.abs(zero - end), item.value === 0 ? 0 : 1),
        };
        return (
          <g key={item.id}>
            {index % labelEvery === 0 && (
              <CategoryLabel
                x={cx}
                y={height - margin.bottom + 16}
                textAnchor="middle"
                aria-hidden="true"
              >
                {truncateLabel(item.label, labelChars)}
              </CategoryLabel>
            )}
            {bar(item, rect, {
              x: cx,
              y: item.value < 0 ? rect.y + rect.height + 12 : rect.y - 5,
              textAnchor: "middle",
            })}
          </g>
        );
      })}
    </Svg>
  );
}

type Rect = { x: number; y: number; width: number; height: number };

type ValueAt = {
  x: number;
  y: number;
  dy?: string;
  textAnchor: "start" | "middle" | "end";
};

const Svg = styled.svg`
  display: block;
  width: 100%;
  height: auto;
`;

const Bar = styled.rect<{ $selected: boolean }>`
  cursor: var(--pointer);
  outline: none;
  stroke: ${(props) => (props.$selected ? s("text") : "transparent")};
  stroke-width: 2px;

  &:hover {
    opacity: 0.85;
  }

  &:focus-visible {
    stroke: ${s("accent")};
  }
`;

const CategoryLabel = styled.text`
  fill: ${s("textSecondary")};
  font-size: 11px;
`;
