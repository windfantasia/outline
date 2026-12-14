import { observer } from "mobx-react";
import { useEffect, useState } from "react";
import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useHistory } from "react-router-dom";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { DatabaseRelatedDocument } from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import useStores from "~/hooks/useStores";
import { isPlainClick, openInTop, useRowPeek } from "../RowPeekContext";
import { CellButton, Chip, Chips } from "./cellStyles";
import type { CellProps } from "./CellProps";
import { defaultChoiceColor } from "./choices";

/** How long to wait after typing before the rows are searched. */
const searchDelay = 250;

/**
 * Displays a relation value as chips of the related rows. Clicking a chip
 * opens the row, in the side panel for a row of the same collection and as
 * its page for a row of another. Clicking the cell opens a popover with a
 * search input and the rows of the related collection to pick from.
 */
export const RelationCell = observer(function RelationCell_({
  property,
  value,
  documentId,
  readOnly,
  onChange,
}: CellProps) {
  const { t } = useTranslation();
  const { database } = useStores();
  const history = useHistory();
  const { openRow, available, embedded } = useRowPeek();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<DatabaseRelatedDocument[]>([]);
  const targetId = DatabasePropertyHelper.relationTarget(property);
  const ids = Array.isArray(value) ? value : [];

  useEffect(() => {
    if (!open) {
      return;
    }
    let stale = false;
    const timer = setTimeout(
      () => {
        database
          .searchRows(targetId, search)
          .then((rows) => !stale && setFound(rows))
          .catch(() => !stale && setFound([]));
      },
      search ? searchDelay : 0
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [database, open, search, targetId]);

  const update = (next: string[]) => onChange(next.length === 0 ? null : next);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    setSearch("");
    setFound([]);
  };

  const pick = (id: string) => {
    update(
      ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]
    );
    setSearch("");
  };

  const handleOpenDocument =
    (related: DatabaseRelatedDocument) => (event: MouseEvent) => {
      event.stopPropagation();
      if (!isPlainClick(event)) {
        return;
      }
      event.preventDefault();
      if (available && related.collectionId === property.collectionId) {
        openRow(related.id);
      } else if (embedded) {
        openInTop(related.path);
      } else {
        history.push(related.path);
      }
    };

  const related = ids
    .map((id) => database.relatedDocument(id))
    .filter((item): item is DatabaseRelatedDocument => !!item);

  const chips = (
    <Chips>
      {related.map((item) => (
        <ChipLink
          key={item.id}
          to={item.path}
          target={embedded ? "_top" : undefined}
          onClick={handleOpenDocument(item)}
        >
          <Chip $color={defaultChoiceColor}>{item.title || t("Untitled")}</Chip>
        </ChipLink>
      ))}
    </Chips>
  );

  if (readOnly) {
    return <CellButton $editable={false}>{chips}</CellButton>;
  }

  const entries = found.filter((item) => item.id !== documentId);

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger>
        <CellButton
          $editable
          role="button"
          tabIndex={0}
          aria-label={property.name}
          style={{ whiteSpace: "normal" }}
        >
          {chips}
        </CellButton>
      </PopoverTrigger>
      <PopoverContent
        width={260}
        align="start"
        shrink
        aria-label={property.name}
      >
        <Search>
          {related.map((item) => (
            <Chip key={item.id} $color={defaultChoiceColor}>
              {item.title || t("Untitled")}
              <RemoveChip
                type="button"
                aria-label={t("Remove")}
                onClick={() => update(ids.filter((other) => other !== item.id))}
              >
                ×
              </RemoveChip>
            </Chip>
          ))}
          <SearchInput
            autoFocus
            value={search}
            placeholder={t("Search")}
            aria-label={t("Search")}
            onChange={(ev) => setSearch(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === "Enter") {
                ev.preventDefault();
                if (entries.length > 0 && search.trim()) {
                  pick(entries[0].id);
                }
              }
            }}
          />
        </Search>
        <List>
          {entries.map((item) => (
            <Option
              key={item.id}
              type="button"
              $selected={ids.includes(item.id)}
              onClick={() => pick(item.id)}
            >
              <Chip $color={defaultChoiceColor}>
                {item.title || t("Untitled")}
              </Chip>
            </Option>
          ))}
        </List>
      </PopoverContent>
    </Popover>
  );
});

const ChipLink = styled(Link)`
  color: inherit;
  text-decoration: none;
`;

const Search = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  border-bottom: 1px solid ${s("divider")};
`;

const SearchInput = styled.input`
  flex: 1;
  min-width: 80px;
  border: 0;
  outline: 0;
  background: transparent;
  color: ${s("text")};
  font-size: 14px;
  padding: 2px 0;
`;

const List = styled.div`
  max-height: 240px;
  overflow-y: auto;
  padding: 4px;
`;

const Option = styled.button<{ $selected: boolean }>`
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  border: 0;
  border-radius: 4px;
  padding: 4px 8px;
  background: ${(props) =>
    props.$selected ? props.theme.backgroundSecondary : "transparent"};
  color: ${s("textSecondary")};
  font-size: 13px;
  text-align: left;
  cursor: var(--pointer);

  &:hover,
  &:focus-visible {
    background: ${s("backgroundSecondary")};
    outline: 0;
  }
`;

const RemoveChip = styled.button`
  border: 0;
  padding: 0 0 0 2px;
  background: none;
  color: ${s("textTertiary")};
  cursor: var(--pointer);
  font-size: 14px;
  line-height: 1;

  &:hover {
    color: ${s("text")};
  }
`;
