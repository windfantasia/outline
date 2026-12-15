import { observer } from "mobx-react";
import type { KeyboardEvent } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import type Document from "~/models/Document";
import { showError } from "./common";

/** The most characters a description can have. */
const maxLength = 1000;

type Props = {
  /** The database document the description belongs to. */
  document: Document;
};

/**
 * The description of a database, shown below its title as plain text. People
 * who can edit the database click it to change it. The change is saved when
 * the field loses focus or with Cmd or Ctrl and Enter, and Esc discards it.
 */
export const DatabaseDescription = observer(function DatabaseDescription_({
  document,
}: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  const can = usePolicy(document);
  const description = database.databases.get(document.id)?.description ?? "";
  const [draft, setDraft] = useState<string>();
  const field = useRef<HTMLTextAreaElement>(null);
  const discard = useRef(false);

  // The field grows with the text it holds.
  useLayoutEffect(() => {
    const element = field.current;
    if (element) {
      element.style.height = "auto";
      element.style.height = `${element.scrollHeight}px`;
    }
  }, [draft]);

  if (!description && !can.update) {
    return null;
  }

  const handleStart = () => {
    discard.current = false;
    setDraft(description);
  };

  const handleSave = () => {
    const next = (draft ?? "").trim();
    const skip = discard.current;
    setDraft(undefined);
    if (skip || next === description) {
      return;
    }
    database
      .updateDatabase(document.id, { description: next || null })
      .catch(showError);
  };

  const handleKeyDown = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      discard.current = true;
      setDraft(undefined);
    } else if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) {
      ev.preventDefault();
      handleSave();
    }
  };

  return (
    <Container>
      {draft !== undefined ? (
        <Field
          ref={field}
          autoFocus
          rows={1}
          value={draft}
          maxLength={maxLength}
          aria-label={t("Description")}
          placeholder={t("Add a description")}
          onChange={(ev) => setDraft(ev.target.value)}
          onBlur={handleSave}
          onKeyDown={handleKeyDown}
        />
      ) : can.update ? (
        <Text
          type="button"
          $empty={!description}
          aria-label={description ? t("Edit description") : undefined}
          onClick={handleStart}
        >
          {description || t("Add a description")}
        </Text>
      ) : (
        <ReadOnlyText>{description}</ReadOnlyText>
      )}
    </Container>
  );
});

const Container = styled.div`
  margin-bottom: 8px;
  min-height: 24px;
  font-size: 15px;
`;

const Text = styled.button<{ $empty: boolean }>`
  display: block;
  width: 100%;
  margin: 0;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: ${s("textSecondary")};
  font: inherit;
  text-align: start;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  cursor: text;

  /* The prompt to add a description is shown when the area is pointed at or
     focused, and always on devices that cannot point. */
  ${(props) =>
    props.$empty &&
    `
    opacity: 0;
    color: ${props.theme.placeholder};
    &:focus-visible {
      opacity: 1;
    }
    @media (hover: none) {
      opacity: 1;
    }
  `}

  ${Container}:hover & {
    opacity: 1;
  }
`;

const ReadOnlyText = styled.p`
  margin: 0;
  padding: 2px 0;
  color: ${s("textSecondary")};
  white-space: pre-wrap;
  overflow-wrap: anywhere;
`;

const Field = styled.textarea`
  display: block;
  width: 100%;
  box-sizing: border-box;
  margin: 0;
  padding: 2px 0;
  border: 0;
  outline: 0;
  resize: none;
  overflow: hidden;
  background: transparent;
  color: ${s("text")};
  font: inherit;
`;
