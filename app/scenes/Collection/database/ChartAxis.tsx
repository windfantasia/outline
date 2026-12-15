import styled from "styled-components";
import { s } from "@shared/styles";
import { formatChartValue, type ChartScale } from "./chartLayout";

/** The space around the plot of a chart with a vertical value axis. */
export const verticalMargin = { top: 16, right: 16, bottom: 56, left: 52 };

type Props = {
  /** The ticks of the axis. */
  scale: ChartScale;
  /** The top of the plot. */
  top: number;
  /** The height of the plot. */
  height: number;
  /** The left edge of the plot. */
  left: number;
  /** The right edge of the plot. */
  right: number;
};

/**
 * The value axis of a chart that runs up: a grid line and a number for each
 * tick.
 */
export function ChartYAxis({ scale, top, height, left, right }: Props) {
  const range = scale.max - scale.min || 1;

  return (
    <g aria-hidden="true">
      {scale.ticks.map((tick) => {
        const y = top + height * (1 - (tick - scale.min) / range);
        return (
          <g key={tick}>
            <GridLine x1={left} x2={right} y1={y} y2={y} $zero={tick === 0} />
            <TickLabel x={left - 6} y={y} textAnchor="end" dy="0.32em">
              {formatChartValue(tick)}
            </TickLabel>
          </g>
        );
      })}
    </g>
  );
}

export const GridLine = styled.line<{ $zero?: boolean }>`
  stroke: ${(props) => (props.$zero ? s("textTertiary") : s("divider"))};
  stroke-width: 1;
`;

export const TickLabel = styled.text`
  fill: ${s("textTertiary")};
  font-size: 11px;
`;

export const ValueLabel = styled.text`
  fill: ${s("textSecondary")};
  font-size: 11px;
  font-weight: 500;
`;
