import styled from "styled-components";
import { s } from "@shared/styles";

/**
 * The clickable area of a value that is displayed, and edited when clicked. A
 * number is aligned to the right only in a table, which sets
 * `--database-number-align`, and to the left in a list of properties.
 */
export const CellButton = styled.div<{
  $number?: boolean;
  $editable: boolean;
}>`
  display: block;
  min-height: 28px;
  padding: 4px 6px;
  border-radius: 4px;
  font-size: 14px;
  line-height: 20px;
  color: ${s("text")};
  text-align: ${(props) =>
    props.$number ? "var(--database-number-align, left)" : "left"};
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  outline: 0;
  cursor: ${(props) => (props.$editable ? "var(--pointer)" : "default")};

  ${(props) =>
    props.$editable &&
    `
    &:hover {
      background: ${props.theme.backgroundSecondary};
    }
    &:focus-visible {
      box-shadow: inset 0 0 0 2px ${props.theme.accent};
    }
  `}
`;

export const CellInput = styled.input<{ $number?: boolean }>`
  width: 100%;
  min-width: 0;
  border: 0;
  outline: 0;
  padding: 4px 6px;
  border-radius: 4px;
  background: ${s("backgroundSecondary")};
  color: ${s("text")};
  font-size: 14px;
  text-align: ${(props) =>
    props.$number ? "var(--database-number-align, left)" : "left"};
`;

export const Chips = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
`;

export const Chip = styled.span<{ $color: string }>`
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 8px;
  border-radius: 10px;
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  color: ${s("text")};
  background: ${(props) => `${props.$color}33`};
  border: 1px solid ${(props) => `${props.$color}66`};
`;
