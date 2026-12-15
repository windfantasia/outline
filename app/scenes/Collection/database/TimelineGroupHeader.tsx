import { ArrowIcon, HiddenIcon, MoreIcon } from "outline-icons";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { DatabasePropertyChoice } from "@shared/types";
import NudeButton from "~/components/NudeButton";
import {
  Menu,
  MenuButton,
  MenuContent,
  MenuTrigger,
} from "~/components/primitives/Menu";
import { MenuProvider } from "~/components/primitives/Menu/MenuContext";
import { Chip } from "./cells/cellStyles";
import { defaultChoiceColor } from "./cells/choices";

type Props = {
  /** The choice the section is of, undefined for the rows without a value. */
  choice?: DatabasePropertyChoice;
  /** The name of the property the rows are grouped by. */
  propertyName: string;
  /** Whether the section is the one of rows without a value. */
  empty: boolean;
  /** The number of rows in the section. */
  count: number;
  /** Whether the rows of the section are hidden. */
  collapsed: boolean;
  /** Called to show or hide the rows of the section. */
  onToggle: () => void;
  /**
   * Called to hide the section from the timeline. The menu of the header is
   * left out when none of its actions are given, as for readers.
   */
  onHide?: () => void;
  /** Called to move the section earlier, undefined when it cannot move. */
  onMoveUp?: () => void;
  /** Called to move the section later, undefined when it cannot move. */
  onMoveDown?: () => void;
};

/**
 * The header of a section in the left panel of a timeline: a button to
 * collapse it, the value the rows share as a chip, and the number of rows.
 */
export function TimelineGroupHeader({
  choice,
  propertyName,
  empty,
  count,
  collapsed,
  onToggle,
  onHide,
  onMoveUp,
  onMoveDown,
}: Props) {
  const { t } = useTranslation();
  const name = empty
    ? t("No {{ property }}", { property: propertyName })
    : (choice?.name ?? t("Unknown"));

  return (
    <Inner>
      <ToggleButton
        type="button"
        aria-label={collapsed ? t("Expand group") : t("Collapse group")}
        aria-expanded={!collapsed}
        onClick={onToggle}
      >
        {collapsed ? "▸" : "▾"}
      </ToggleButton>
      <Chip $color={choice?.color ?? defaultChoiceColor}>
        {choice?.group && (
          <Dot style={{ background: choice.color ?? defaultChoiceColor }} />
        )}
        {name}
      </Chip>
      <Count>{count}</Count>
      {(onHide || onMoveUp || onMoveDown) && (
        <MenuProvider variant="dropdown">
          <Menu>
            <MenuTrigger>
              <NudeButton size={24} aria-label={t("Group options")}>
                <MoreIcon size={18} />
              </NudeButton>
            </MenuTrigger>
            <MenuContent align="start" aria-label={t("Group options")}>
              {onHide && (
                <MenuButton
                  label={t("Hide")}
                  icon={<HiddenIcon size={20} />}
                  onClick={onHide}
                />
              )}
              {onMoveUp && (
                <MenuButton
                  label={t("Move up")}
                  icon={<UpArrow size={20} />}
                  onClick={onMoveUp}
                />
              )}
              {onMoveDown && (
                <MenuButton
                  label={t("Move down")}
                  icon={<DownArrow size={20} />}
                  onClick={onMoveDown}
                />
              )}
            </MenuContent>
          </Menu>
        </MenuProvider>
      )}
    </Inner>
  );
}

const UpArrow = styled(ArrowIcon)`
  transform: rotate(-90deg);
`;

const DownArrow = styled(ArrowIcon)`
  transform: rotate(90deg);
`;

const Inner = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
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

/** Marks the choices of a status property. */
const Dot = styled.span`
  width: 8px;
  height: 8px;
  margin-inline-end: 3px;
  border-radius: 50%;
`;

const Count = styled.span`
  color: ${s("textTertiary")};
  font-size: 13px;
`;
