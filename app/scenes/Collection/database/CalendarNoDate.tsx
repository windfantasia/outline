import { useDraggable } from "@dnd-kit/core";
import { observer } from "mobx-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import useStores from "~/hooks/useStores";
import { TextButton } from "./common";
import { PeekLink } from "./PeekLink";

type Props = {
  /** The ids of the rows that have no date. */
  rowIds: string[];
  /** The ids of the rows in the order the view shows them. */
  allRowIds: string[];
  /** Turns off dragging the rows onto the calendar, as on narrow screens. */
  dragDisabled?: boolean;
};

/**
 * A button that opens the list of rows without a date. A row of the list can
 * be dragged onto a day of the calendar to give it that date, when the user
 * may edit it. Must be rendered inside the drag context of the calendar.
 */
export const CalendarNoDate = observer(function CalendarNoDate_({
  rowIds,
  allRowIds,
  dragDisabled,
}: Props) {
  const { t } = useTranslation();
  const { documents, policies } = useStores();
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger disabled={rowIds.length === 0}>
        <TextButton type="button">
          {t("No date ({{count}})", { count: rowIds.length })}
        </TextButton>
      </PopoverTrigger>
      <PopoverContent width={260} align="end" shrink aria-label={t("No date")}>
        <List>
          {rowIds.map((id) => (
            <NoDateItem
              key={id}
              id={id}
              title={documents.get(id)?.title || t("Untitled")}
              path={documents.get(id)?.path ?? ""}
              rowIds={allRowIds}
              disabled={dragDisabled || !policies.abilities(id).update}
              onOpen={() => setOpen(false)}
            />
          ))}
        </List>
      </PopoverContent>
    </Popover>
  );
});

type ItemProps = {
  id: string;
  title: string;
  path: string;
  rowIds: string[];
  disabled: boolean;
  onOpen: () => void;
};

/** A row without a date, which can be dragged onto a day. */
function NoDateItem({ id, title, path, rowIds, disabled, onOpen }: ItemProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `nodate:${id}`,
    data: { kind: "nodate", rowId: id },
    disabled,
  });

  return (
    <Item
      ref={setNodeRef}
      $dragging={isDragging}
      $draggable={!disabled}
      {...listeners}
      {...attributes}
    >
      <ItemLink
        to={path}
        rowId={id}
        rowIds={rowIds}
        title={title}
        onClick={onOpen}
      >
        {title}
      </ItemLink>
    </Item>
  );
}

const List = styled.div`
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 320px;
`;

const Item = styled.div<{ $dragging: boolean; $draggable: boolean }>`
  padding: 3px 8px;
  border-radius: 4px;
  opacity: ${(props) => (props.$dragging ? 0.4 : 1)};
  cursor: ${(props) => (props.$draggable ? "grab" : "var(--pointer)")};
  touch-action: ${(props) => (props.$draggable ? "none" : "auto")};

  &:hover {
    background: ${s("backgroundSecondary")};
  }
`;

const ItemLink = styled(PeekLink)`
  display: block;
  font-size: 13px;
  color: ${s("text")};
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

/** The preview that follows the pointer while a row without a date is dragged. */
export const NoDatePreview = styled.div`
  max-width: 240px;
  padding: 1px 8px;
  border-radius: 4px;
  border: 1px solid ${s("divider")};
  background: ${s("background")};
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  font-size: 12px;
  line-height: 18px;
  color: ${s("text")};
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;
