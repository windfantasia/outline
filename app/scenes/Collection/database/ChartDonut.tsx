import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { ChartItem } from "./chartLayout";
import { donutSlices, formatChartValue, slicePath } from "./chartLayout";
import type { ChartHoverHandler } from "./ChartTooltip";

type Props = {
  /** The groups to draw as the slices. */
  items: ChartItem[];
  /** Whether the value is written on each slice. */
  showValues: boolean;
  /** The id of the group whose rows are listed, if any. */
  selectedId?: string;
  /** Describes the chart to a screen reader. */
  label: string;
  /** Called when the mouse or focus comes to a slice or leaves it. */
  onHover: ChartHoverHandler;
  /** Called when a slice is clicked or chosen with the keyboard. */
  onSelect: (item: ChartItem) => void;
};

const size = 320;
const center = size / 2;
const outer = 140;
const inner = 80;

/** A donut chart that shares a ring among the groups, with a legend. */
export function ChartDonut({
  items,
  showValues,
  selectedId,
  label,
  onHover,
  onSelect,
}: Props) {
  const { t } = useTranslation();
  const slices = donutSlices(items.map((item) => item.value));
  const total = items.reduce(
    (sum, item) => sum + (item.value > 0 ? item.value : 0),
    0
  );

  return (
    <Wrapper>
      <Svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`}>
        {items.map((item, index) => {
          const slice = slices[index];
          if (!slice || slice.end <= slice.start) {
            return null;
          }
          const middle = (slice.start + slice.end) / 2;
          const radius = (outer + inner) / 2;
          return (
            <g key={item.id}>
              <Slice
                d={slicePath(center, center, outer, inner, slice)}
                fill={item.color}
                tabIndex={0}
                role="button"
                aria-label={t("{{ name }}, {{ value }}, {{ count }} rows", {
                  name: item.label,
                  value: formatChartValue(item.hasValue ? item.value : null),
                  count: item.count,
                })}
                aria-pressed={selectedId === item.id}
                $selected={selectedId === item.id}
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
                onMouseMove={(event) =>
                  onHover(item, event.clientX, event.clientY)
                }
                onMouseLeave={() => onHover(null)}
                onFocus={(event) => {
                  const box = event.currentTarget.getBoundingClientRect();
                  onHover(item, box.left + box.width / 2, box.top);
                }}
                onBlur={() => onHover(null)}
              />
              {showValues && slice.end - slice.start > 0.25 && (
                <SliceValue
                  x={center + radius * Math.sin(middle)}
                  y={center - radius * Math.cos(middle)}
                  textAnchor="middle"
                  dy="0.32em"
                  aria-hidden="true"
                >
                  {formatChartValue(item.hasValue ? item.value : null)}
                </SliceValue>
              )}
            </g>
          );
        })}
        <Total x={center} y={center} textAnchor="middle" dy="0.32em">
          {formatChartValue(total)}
        </Total>
      </Svg>
      <Legend aria-hidden="true">
        {items.map((item) => (
          <li key={item.id}>
            <Swatch style={{ background: item.color }} />
            <span>{item.label}</span>
          </li>
        ))}
      </Legend>
    </Wrapper>
  );
}

const Wrapper = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 24px;
`;

const Svg = styled.svg`
  display: block;
  width: 100%;
  max-width: 320px;
  height: auto;
`;

const Slice = styled.path<{ $selected: boolean }>`
  cursor: var(--pointer);
  outline: none;
  stroke: ${(props) => (props.$selected ? s("text") : s("background"))};
  stroke-width: 2px;

  &:hover {
    opacity: 0.85;
  }

  &:focus-visible {
    stroke: ${s("accent")};
  }
`;

const SliceValue = styled.text`
  fill: #fff;
  font-size: 12px;
  font-weight: 600;
  pointer-events: none;
`;

const Total = styled.text`
  fill: ${s("text")};
  font-size: 22px;
  font-weight: 600;
`;

const Legend = styled.ul`
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 320px;
  max-width: 260px;
  overflow-y: auto;
  font-size: 13px;
  color: ${s("textSecondary")};

  li {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 0;
  }

  span:last-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;

const Swatch = styled.span`
  flex-shrink: 0;
  width: 10px;
  height: 10px;
  border-radius: 2px;
`;
