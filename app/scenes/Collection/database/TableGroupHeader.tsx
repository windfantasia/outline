import { observer } from "mobx-react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabasePropertyType } from "@shared/types";
import useStores from "~/hooks/useStores";
import { Chip } from "./cells/cellStyles";
import { defaultChoiceColor } from "./cells/choices";
import { noValueKey, type GroupProperty, type TableGroup } from "./tableGroups";

type Props = {
  /** The section the header is of. */
  group: TableGroup;
  /** The property the table is grouped by. */
  property: GroupProperty;
  /** The number of rows in the section. */
  count: number;
  /** Whether the rows of the section are hidden. */
  collapsed: boolean;
  /** Called to show or hide the rows of the section. */
  onToggle: () => void;
  /** The number of columns of the table the header spans. */
  colSpan: number;
};

/**
 * The header row of a section of the table: a button to collapse it, the value
 * the rows share as a chip, and the number of rows.
 */
export const TableGroupHeader = observer(function TableGroupHeader_({
  group,
  property,
  count,
  collapsed,
  onToggle,
  colSpan,
}: Props) {
  const { t } = useTranslation();
  const { users } = useStores();

  let name: string;
  let color = defaultChoiceColor;
  if (group.key === noValueKey) {
    name = t("No value");
  } else if (property.type === DatabasePropertyType.Checkbox) {
    name = group.value === true ? t("Checked") : t("Unchecked");
  } else if (property.type === DatabasePropertyType.Person) {
    name = users.get(String(group.value))?.name ?? t("Unknown");
  } else {
    const choice = property.options.choices?.find(
      (item) => item.id === group.value
    );
    name = choice?.name ?? t("Unknown");
    color = choice?.color ?? defaultChoiceColor;
  }

  return (
    <tr>
      <HeaderCell colSpan={colSpan}>
        <Inner>
          <ToggleButton
            type="button"
            aria-label={collapsed ? t("Expand group") : t("Collapse group")}
            aria-expanded={!collapsed}
            onClick={onToggle}
          >
            {collapsed ? "▸" : "▾"}
          </ToggleButton>
          <Chip $color={color}>{name}</Chip>
          <Count>{count}</Count>
        </Inner>
      </HeaderCell>
    </tr>
  );
});

const HeaderCell = styled.td`
  padding: 6px 8px;
  border-bottom: 1px solid ${s("divider")};
  background: ${s("background")};
`;

const Inner = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  position: sticky;
  left: 8px;
  width: max-content;
`;

const ToggleButton = styled.button`
  flex: 0 0 16px;
  width: 16px;
  border: 0;
  padding: 0;
  background: none;
  color: ${s("textTertiary")};
  cursor: var(--pointer);
`;

const Count = styled.span`
  color: ${s("textTertiary")};
  font-size: 13px;
`;
