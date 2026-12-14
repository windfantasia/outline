import { observer } from "mobx-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabasePropertyType, type DatabaseStatusGroup } from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import useStores from "~/hooks/useStores";
import { showError } from "../common";
import { CellButton, Chip, Chips } from "./cellStyles";
import type { CellProps } from "./CellProps";
import { createChoice, defaultChoiceColor, statusGroups } from "./choices";

/** An entry of the list a value is picked from. */
type Entry = {
  id: string;
  name: string;
  color?: string;
  group?: DatabaseStatusGroup;
};

/**
 * Displays select, status, multi-select, person and relation values as chips.
 * Clicking the cell opens a popover with a search input and the list of
 * values to pick from, and for choices a way to create a new one.
 */
export const ChoiceCell = observer(function ChoiceCell_({
  property,
  value,
  documentId,
  readOnly,
  onChange,
}: CellProps) {
  const { t } = useTranslation();
  const { users, documents, database, policies } = useStores();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const single = DatabasePropertyHelper.isSingleChoice(property.type);
  const hasChoices =
    property.type === DatabasePropertyType.Select ||
    property.type === DatabasePropertyType.MultiSelect ||
    property.type === DatabasePropertyType.Status;
  const canCreate =
    hasChoices && !!policies.abilities(property.collectionId).update;
  const ids = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? [value]
      : [];

  const entries: Entry[] =
    property.type === DatabasePropertyType.Relation
      ? documents
          .inCollection(property.collectionId)
          .filter((document) => document.id !== documentId)
          .map((document) => ({
            id: document.id,
            name: document.title || t("Untitled"),
          }))
      : property.type === DatabasePropertyType.Person
        ? users.orderedData
            .filter((user) => !user.isSuspended)
            .map((user) => ({ id: user.id, name: user.name }))
        : (property.options.choices ?? []);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));

  const needle = search.trim().toLowerCase();
  const matches = entries.filter(
    (entry) => !needle || entry.name.toLowerCase().includes(needle)
  );
  const exact = entries.some((entry) => entry.name.toLowerCase() === needle);
  const showCreate = canCreate && needle !== "" && !exact;

  const update = (next: string[]) =>
    onChange(next.length === 0 ? null : single ? next[0] : next);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    setSearch("");
  };

  const pick = (id: string) => {
    if (ids.includes(id)) {
      update(ids.filter((other) => other !== id));
    } else {
      update(single ? [id] : [...ids, id]);
    }
    setSearch("");
    if (single) {
      setOpen(false);
    }
  };

  const create = async () => {
    const choices = property.options.choices ?? [];
    const choice = createChoice(
      choices,
      search.trim(),
      property.type === DatabasePropertyType.Status ? "todo" : undefined
    );
    try {
      await database.updateProperty(property, {
        options: { ...property.options, choices: [...choices, choice] },
      });
      pick(choice.id);
    } catch (err) {
      showError(err);
    }
  };

  const chips = (
    <Chips>
      {ids.map((id) => {
        const entry = byId.get(id);
        return (
          <Chip key={id} $color={entry?.color ?? defaultChoiceColor}>
            {entry?.name ?? t("Unknown")}
          </Chip>
        );
      })}
    </Chips>
  );

  if (readOnly) {
    return <CellButton $editable={false}>{chips}</CellButton>;
  }

  const renderEntry = (entry: Entry) => (
    <Option
      key={entry.id}
      type="button"
      $selected={ids.includes(entry.id)}
      onClick={() => pick(entry.id)}
    >
      <Chip $color={entry.color ?? defaultChoiceColor}>{entry.name}</Chip>
    </Option>
  );

  const isStatus = property.type === DatabasePropertyType.Status;
  const groupLabels: Record<DatabaseStatusGroup, string> = {
    todo: t("To-do"),
    in_progress: t("In progress"),
    done: t("Complete"),
  };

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
          {ids.map((id) => {
            const entry = byId.get(id);
            return (
              <Chip key={id} $color={entry?.color ?? defaultChoiceColor}>
                {entry?.name ?? t("Unknown")}
                <RemoveChip
                  type="button"
                  aria-label={t("Remove")}
                  onClick={() => update(ids.filter((other) => other !== id))}
                >
                  ×
                </RemoveChip>
              </Chip>
            );
          })}
          <SearchInput
            autoFocus
            value={search}
            placeholder={t("Search")}
            aria-label={t("Search")}
            onChange={(ev) => setSearch(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === "Enter") {
                ev.preventDefault();
                if (showCreate) {
                  void create();
                } else if (matches.length > 0 && needle) {
                  pick(matches[0].id);
                }
              }
            }}
          />
        </Search>
        <List>
          {isStatus
            ? statusGroups.map((group) => {
                const inGroup = matches.filter(
                  (entry) => (entry.group ?? "todo") === group
                );
                return inGroup.length === 0 ? null : (
                  <div key={group}>
                    <GroupHeader>{groupLabels[group]}</GroupHeader>
                    {inGroup.map(renderEntry)}
                  </div>
                );
              })
            : matches.map(renderEntry)}
          {showCreate && (
            <Option
              type="button"
              $selected={false}
              onClick={() => void create()}
            >
              {t("Create")}{" "}
              <Chip $color={defaultChoiceColor}>{search.trim()}</Chip>
            </Option>
          )}
        </List>
      </PopoverContent>
    </Popover>
  );
});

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

const GroupHeader = styled.div`
  padding: 6px 8px 2px;
  font-size: 12px;
  font-weight: 500;
  color: ${s("textTertiary")};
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
