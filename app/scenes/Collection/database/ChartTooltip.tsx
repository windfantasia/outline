import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { depths, s } from "@shared/styles";
import type { ChartItem } from "./chartLayout";
import { formatChartValue } from "./chartLayout";

/** What a chart tells when a mouse is over one of its groups. */
export type ChartHover = {
  /** The group the mouse is over. */
  item: ChartItem;
  /** The horizontal position of the mouse in the window. */
  x: number;
  /** The vertical position of the mouse in the window. */
  y: number;
};

/** Tells which group the mouse or focus is on, null when it left. */
export type ChartHoverHandler = (
  item: ChartItem | null,
  x?: number,
  y?: number
) => void;

type Props = {
  /** The group and the position of the mouse. */
  hover: ChartHover;
};

/** A small box near the mouse with the name, value and row count of a group. */
export function ChartTooltip({ hover }: Props) {
  const { t } = useTranslation();
  const { item } = hover;

  return (
    <Box aria-hidden="true" style={{ left: hover.x + 12, top: hover.y + 12 }}>
      <Name>
        <Swatch style={{ background: item.color }} />
        {item.label}
      </Name>
      <div>{formatChartValue(item.hasValue ? item.value : null)}</div>
      <Rows>{t("{{ count }} rows", { count: item.count })}</Rows>
    </Box>
  );
}

const Box = styled.div`
  position: fixed;
  z-index: ${depths.tooltip};
  max-width: 260px;
  padding: 6px 10px;
  border-radius: 4px;
  background: ${s("tooltipBackground")};
  color: ${s("tooltipText")};
  font-size: 13px;
  pointer-events: none;
  overflow-wrap: anywhere;
`;

const Name = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 500;
`;

const Swatch = styled.span`
  flex-shrink: 0;
  width: 8px;
  height: 8px;
  border-radius: 2px;
`;

const Rows = styled.div`
  opacity: 0.7;
  font-size: 12px;
`;
