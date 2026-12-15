import { ArrowIcon, EyeIcon, HiddenIcon } from "outline-icons";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import NudeButton from "~/components/NudeButton";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import { TextButton } from "./common";
import { moveSection, reorderSection } from "./timelineSections";

/** A section of the timeline, as listed in the panel. */
export type GroupItem = {
  /** The key of the section, see `orderedSectionKeys`. */
  key: string;
  /** The name shown for the section. */
  name: string;
  /** Whether the section is left out of the timeline. */
  hidden: boolean;
};

type Props = {
  /** Every section, in the order the timeline shows them. */
  groups: GroupItem[];
  /** Called to show or hide a section. */
  onToggle: (key: string) => void;
  /** Called with the keys of every section in their new order. */
  onReorder: (keys: string[]) => void;
};

/** The keys of no sections, for moving past none. */
const noKeys: ReadonlySet<string> = new Set();

/**
 * A button that opens a list of the sections of a grouped timeline, to show or
 * hide each of them and to put them in order by dragging or with buttons.
 */
export function TimelineGroupsPanel({ groups, onToggle, onReorder }: Props) {
  const { t } = useTranslation();
  const [dragging, setDragging] = useState<string>();
  const keys = groups.map((group) => group.key);

  return (
    <Popover>
      <PopoverTrigger>
        <TextButton type="button">{t("Edit groups")}</TextButton>
      </PopoverTrigger>
      <PopoverContent width={280} align="end" shrink aria-label={t("Groups")}>
        <List>
          {groups.map((group) => (
            <Item
              key={group.key}
              draggable
              $dragging={dragging === group.key}
              onDragStart={(ev) => {
                ev.dataTransfer.effectAllowed = "move";
                setDragging(group.key);
              }}
              onDragOver={(ev) => {
                if (dragging) {
                  ev.preventDefault();
                }
              }}
              onDrop={(ev) => {
                ev.preventDefault();
                if (dragging) {
                  onReorder(reorderSection(keys, dragging, group.key));
                }
                setDragging(undefined);
              }}
              onDragEnd={() => setDragging(undefined)}
            >
              <NudeButton
                size={24}
                aria-label={group.hidden ? t("Show group") : t("Hide group")}
                onClick={() => onToggle(group.key)}
              >
                {group.hidden ? (
                  <HiddenIcon size={18} />
                ) : (
                  <EyeIcon size={18} />
                )}
              </NudeButton>
              <Name $hidden={group.hidden}>{group.name}</Name>
              <NudeButton
                size={24}
                aria-label={t("Move up")}
                onClick={() =>
                  onReorder(moveSection(keys, group.key, -1, noKeys))
                }
              >
                <UpArrow size={18} />
              </NudeButton>
              <NudeButton
                size={24}
                aria-label={t("Move down")}
                onClick={() =>
                  onReorder(moveSection(keys, group.key, 1, noKeys))
                }
              >
                <DownArrow size={18} />
              </NudeButton>
            </Item>
          ))}
        </List>
      </PopoverContent>
    </Popover>
  );
}

const List = styled.ul`
  margin: 0;
  padding: 0;
  list-style: none;
`;

const Item = styled.li<{ $dragging: boolean }>`
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 4px;
  border-radius: 4px;
  cursor: grab;
  opacity: ${(props) => (props.$dragging ? 0.4 : 1)};

  &:hover {
    background: ${s("backgroundSecondary")};
  }
`;

const Name = styled.span<{ $hidden: boolean }>`
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  color: ${(props) => (props.$hidden ? props.theme.textTertiary : props.theme.text)};
`;

const UpArrow = styled(ArrowIcon)`
  transform: rotate(-90deg);
`;

const DownArrow = styled(ArrowIcon)`
  transform: rotate(90deg);
`;
