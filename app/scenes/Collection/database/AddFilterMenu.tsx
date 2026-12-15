import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { DatabasePropertyType } from "@shared/types";
import Input from "~/components/Input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import {
  MenuButton,
  MenuLabel,
  MenuSeparator,
} from "~/components/primitives/components/Menu";
import type { DatabaseProperty } from "~/stores/DatabaseStore";

type Props = {
  /** The properties of the collection. */
  properties: DatabaseProperty[];
  /** Whether no more conditions can be added. */
  disabled?: boolean;
  /** Called with the property to filter by, undefined for the title. */
  onAdd: (property: DatabaseProperty | undefined) => void;
  /** Called to add a group of conditions. */
  onAddAdvanced: () => void;
  /** The element that opens the menu. */
  children: ReactNode;
};

/**
 * A popover with a searchable list of properties. Choosing one adds a
 * condition on it to the filters, with a final choice for an advanced filter.
 * Closing does not return the focus to the trigger, as the popover of the
 * new condition takes it.
 */
export function AddFilterMenu({
  properties,
  disabled,
  onAdd,
  onAddAdvanced,
  children,
}: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    setQuery("");
  };

  const choose = (action: () => void) => {
    handleOpenChange(false);
    action();
  };

  const needle = query.trim().toLowerCase();
  const title = t("Title");
  const matches = (name: string) =>
    !needle || name.toLowerCase().includes(needle);

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger disabled={disabled}>{children}</PopoverTrigger>
      <PopoverContent
        width={240}
        align="start"
        shrink
        aria-label={t("Filter")}
        onCloseAutoFocus={(ev) => ev.preventDefault()}
      >
        <Search>
          <Input
            type="search"
            label={t("Search")}
            labelHidden
            placeholder={t("Search")}
            margin={0}
            value={query}
            autoFocus
            onChange={(ev) => setQuery(ev.target.value)}
          />
        </Search>
        {matches(title) && (
          <MenuButton
            type="button"
            onClick={() => choose(() => onAdd(undefined))}
          >
            <MenuLabel>{title}</MenuLabel>
          </MenuButton>
        )}
        {properties
          .filter(
            (property) =>
              property.type !== DatabasePropertyType.Rollup &&
              property.type !== DatabasePropertyType.Formula &&
              property.type !== DatabasePropertyType.Button &&
              matches(property.name)
          )
          .map((property) => (
            <MenuButton
              key={property.id}
              type="button"
              onClick={() => choose(() => onAdd(property))}
            >
              <MenuLabel>{property.name}</MenuLabel>
            </MenuButton>
          ))}
        <MenuSeparator />
        <MenuButton type="button" onClick={() => choose(onAddAdvanced)}>
          <MenuLabel>{t("Add advanced filter")}</MenuLabel>
        </MenuButton>
      </PopoverContent>
    </Popover>
  );
}

const Search = styled.div`
  padding: 2px 8px 6px;
`;
