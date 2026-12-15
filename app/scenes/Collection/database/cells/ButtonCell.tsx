import { observer } from "mobx-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import useStores from "~/hooks/useStores";
import { showError } from "../common";
import type { CellProps } from "./CellProps";

type Props = Pick<
  CellProps,
  "property" | "documentId" | "readOnly" | "compact"
>;

/**
 * Shows the button of a button property on a row. Clicking it runs the actions
 * of the property on the row of the document. Nothing is stored in the row.
 * When readOnly is set the user cannot change the row and the button is off.
 */
export const ButtonCell = observer(function ButtonCell_({
  property,
  documentId,
  readOnly,
  compact,
}: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  const [running, setRunning] = useState(false);
  const hasActions = (property.options.actions?.length ?? 0) > 0;
  const label = property.options.label?.trim() || property.name;
  const disabled = !hasActions || !documentId || !!readOnly || running;

  // The button sits on cards and rows that are dragged or opened by a click.
  const handleClick = async (ev: React.MouseEvent) => {
    ev.stopPropagation();
    if (!documentId || running) {
      return;
    }
    setRunning(true);
    try {
      await database.runButton(documentId, property.id);
    } catch (err) {
      showError(err);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Run
      type="button"
      $compact={!!compact}
      disabled={disabled}
      aria-busy={running}
      title={hasActions ? undefined : t("This button has no actions")}
      onPointerDown={(ev) => ev.stopPropagation()}
      onKeyDown={(ev) => ev.stopPropagation()}
      onClick={(ev) => void handleClick(ev)}
    >
      {label}
    </Run>
  );
});

const Run = styled.button<{ $compact: boolean }>`
  max-width: 100%;
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
  padding: ${(props) => (props.$compact ? "1px 6px" : "3px 10px")};
  background: ${s("background")};
  color: ${s("text")};
  font-size: ${(props) => (props.$compact ? "12px" : "13px")};
  line-height: 20px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: var(--pointer);

  &:hover:not(:disabled) {
    background: ${s("backgroundSecondary")};
  }

  &:focus-visible {
    outline: 2px solid ${s("accent")};
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }

  &[aria-busy="true"] {
    cursor: progress;
  }
`;
