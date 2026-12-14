import { OpenIcon, TrashIcon } from "outline-icons";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { isPlainClick, useRowPeek } from "./RowPeekContext";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import {
  MenuButton,
  MenuIconWrapper,
  MenuInternalLink,
  MenuLabel,
} from "~/components/primitives/components/Menu";

type Props = {
  /** The id of the document the row is of. */
  rowId: string;
  /** The ids of the rows in the order the view shows them. */
  rowIds?: string[];
  /** The path of the page of the document the row is of. */
  path: string;
  /** Called to move the row to the trash. */
  onDelete: () => void;
};

/**
 * A "⋮⋮" button shown on a row of the table when hovering it, that opens a
 * menu to open the row as a page or to delete it.
 */
export function RowMenu({ rowId, rowIds, path, onDelete }: Props) {
  const { t } = useTranslation();
  const { openRow, embedded } = useRowPeek();
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger>
        <Handle type="button" aria-label={t("Row actions")}>
          ⋮⋮
        </Handle>
      </PopoverTrigger>
      <PopoverContent
        width={200}
        align="start"
        shrink
        aria-label={t("Row actions")}
      >
        <MenuInternalLink
          to={path}
          target={embedded ? "_top" : undefined}
          onClick={(event) => {
            setOpen(false);
            if (isPlainClick(event)) {
              event.preventDefault();
              openRow(rowId, rowIds);
            }
          }}
        >
          <MenuIconWrapper aria-hidden>
            <OpenIcon size={20} />
          </MenuIconWrapper>
          <MenuLabel>{t("Open")}</MenuLabel>
        </MenuInternalLink>
        <MenuButton
          type="button"
          $dangerous
          onClick={() => {
            setOpen(false);
            onDelete();
          }}
        >
          <MenuIconWrapper aria-hidden>
            <TrashIcon size={20} />
          </MenuIconWrapper>
          <MenuLabel>{t("Delete")}</MenuLabel>
        </MenuButton>
      </PopoverContent>
    </Popover>
  );
}

const Handle = styled.button`
  flex: 0 0 18px;
  width: 18px;
  border: 0;
  padding: 0;
  border-radius: 4px;
  background: none;
  color: ${s("textTertiary")};
  font-size: 12px;
  letter-spacing: -2px;
  line-height: 20px;
  cursor: var(--pointer);
  opacity: 0;

  tr:hover &,
  &:focus-visible,
  &[data-state="open"] {
    opacity: 1;
  }

  &:hover {
    background: ${s("backgroundSecondary")};
  }
`;
