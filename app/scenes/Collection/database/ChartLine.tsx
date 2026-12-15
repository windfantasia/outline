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
  /** The groups to draw as the points of the line. */
  items: ChartItem[];
  /** Whether the value is written above each point. */
  showValues: boolean;
  /** The id of the group whose rows are listed, if any. */
  selectedId?: string;
  /** Describes the chart to a screen reader. */
  label: string;
  /** Called when the mouse or focus comes to a point or leaves it. */
  onHover: ChartHoverHandler;
  /** Called when a point is clicked or chosen with the keyboard. */
  onSelect: (item: ChartItem) => void;
};

const bandWidth = 56;

/** A line chart, with a point for each group. */
export function ChartLine({
  items,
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
  const points = items.map((item, index) => ({
    item,
    x: margin.left + band * index + band / 2,
    y: y(item.value),
  }));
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
      <GridLine
        x1={margin.left}
        x2={margin.left}
        y1={margin.top}
        y2={height - margin.bottom}
      />
      <Path
        fill="none"
        d={points
          .map(
            (point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`
          )
          .join(" ")}
      />
      {points.map(({ item, x, y: py }, index) => (
        <g key={item.id}>
          {index % labelEvery === 0 && (
            <TickLabel
              x={x}
              y={height - margin.bottom + 16}
              textAnchor="middle"
              aria-hidden="true"
            >
              {truncateLabel(item.label, labelChars)}
            </TickLabel>
          )}
          <Point
            cx={x}
            cy={py}
            r={selectedId === item.id ? 6 : 4.5}
            tabIndex={0}
            role="button"
            aria-label={t("{{ name }}, {{ value }}, {{ count }} rows", {
              name: item.label,
              value: formatChartValue(item.hasValue ? item.value : null),
              count: item.count,
            })}
            aria-pressed={selectedId === item.id}
            onClick={() => onSelect(item)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect(item);
              }
            }}
            onMouseEnter={(event) =>
              onHover(item, event.clientX, event.clientY)
            }
            onMouseMove={(event) => onHover(item, event.clientX, event.clientY)}
            onMouseLeave={() => onHover(null)}
            onFocus={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              onHover(item, box.left + box.width / 2, box.top);
            }}
            onBlur={() => onHover(null)}
          />
          {showValues && (
            <ValueLabel
              x={x}
              y={py - 10}
              textAnchor="middle"
              aria-hidden="true"
            >
              {formatChartValue(item.hasValue ? item.value : null)}
            </ValueLabel>
          )}
        </g>
      ))}
    </Svg>
  );
}

const Svg = styled.svg`
  display: block;
  width: 100%;
  height: auto;
`;

const Path = styled.path`
  stroke: ${s("accent")};
  stroke-width: 2;
  stroke-linejoin: round;
`;

const Point = styled.circle`
  fill: ${s("background")};
  stroke: ${s("accent")};
  stroke-width: 2;
  cursor: var(--pointer);
  outline: none;

  &:hover {
    fill: ${s("accent")};
  }

  &:focus-visible {
    stroke: ${s("text")};
    fill: ${s("accent")};
  }
`;
