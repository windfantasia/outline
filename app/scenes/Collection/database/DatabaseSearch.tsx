import { CloseIcon, SearchIcon } from "outline-icons";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { ToolbarButton, mobileQuery } from "./common";

/** The most characters a search can have, as the server accepts. */
const maxLength = 200;

/** How long to wait after the last key before searching. */
const searchDelay = 300;

type Props = {
  /** Called with the text to search for, empty when the search is closed. */
  onSearch: (query: string) => void;
};

/**
 * A magnifier button that opens a field to search the rows of a database. The
 * search is sent a moment after typing stops. Esc or the clear button empties
 * the field and closes it.
 */
export function DatabaseSearch({ onSearch }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const first = useRef(true);

  useEffect(() => {
    // The search that was passed in is not repeated when this mounts.
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => onSearch(text.trim()), searchDelay);
    return () => clearTimeout(timer);
  }, [text, onSearch]);

  useEffect(() => {
    if (open) {
      input.current?.focus();
    }
  }, [open]);

  const handleClose = () => {
    setText("");
    setOpen(false);
    onSearch("");
  };

  if (!open) {
    return (
      <ToolbarButton
        type="button"
        aria-label={t("Search")}
        $active={text.length > 0}
        onClick={() => setOpen(true)}
      >
        <SearchIcon size={20} />
      </ToolbarButton>
    );
  }

  return (
    <Field role="search">
      <SearchIcon size={18} />
      <Input
        ref={input}
        type="text"
        value={text}
        maxLength={maxLength}
        aria-label={t("Search rows")}
        placeholder={`${t("Search")}…`}
        onChange={(ev) => setText(ev.target.value)}
        onKeyDown={(ev) => {
          if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            handleClose();
          }
        }}
      />
      <ClearButton
        type="button"
        aria-label={t("Clear search")}
        onClick={handleClose}
      >
        <CloseIcon size={16} />
      </ClearButton>
    </Field>
  );
}

const Field = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 4px 0 8px;
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
  color: ${s("textTertiary")};
  min-width: 0;

  &:focus-within {
    border-color: ${s("inputBorderFocused")};
  }
`;

const Input = styled.input`
  width: 160px;
  min-width: 0;
  border: 0;
  outline: 0;
  padding: 4px 0;
  background: transparent;
  color: ${s("text")};
  font-size: 13px;

  ${mobileQuery} {
    width: 100px;
  }
`;

const ClearButton = styled.button`
  display: inline-flex;
  align-items: center;
  border: 0;
  padding: 2px;
  border-radius: 4px;
  background: transparent;
  color: ${s("textTertiary")};
  cursor: var(--pointer);

  &:hover {
    color: ${s("text")};
  }
`;
