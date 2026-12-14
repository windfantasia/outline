import { observer } from "mobx-react";
import { CloseIcon, ExpandedIcon } from "outline-icons";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import styled from "styled-components";
import { richExtensions, withComments } from "@shared/editor/nodes";
import { breakpoints, depths, s } from "@shared/styles";
import Editor from "~/components/Editor";
import NudeButton from "~/components/NudeButton";
import Tooltip from "~/components/Tooltip";
import useStores from "~/hooks/useStores";
import DocumentProperties from "~/scenes/Document/components/DocumentProperties";
import { client } from "~/utils/ApiClient";
import { showError } from "./common";

type Props = {
  /** The id of the document of the row that is open. */
  rowId: string;
  /** The ids of the rows in the order the view shows them. */
  rowIds?: string[];
  /** Whether the row opens in a panel at the side or a window in the middle. */
  mode: "side" | "center";
  /** Called to close the peek. */
  onClose: () => void;
  /** Called to move the peek to another row. */
  onOpenRow: (id: string) => void;
};

/**
 * The peek of a row of a database: its title, the values of its properties
 * and its content, shown over the page without leaving the database. The
 * header goes to the page of the document and to the previous and next row.
 */
export const RowPeek = observer(function RowPeek_({
  rowId,
  rowIds,
  mode,
  onClose,
  onOpenRow,
}: Props) {
  const { t } = useTranslation();
  const { documents, policies } = useStores();
  const document = documents.get(rowId);
  const [loadedId, setLoadedId] = useState<string>();
  const canUpdate = !!policies.abilities(rowId).update;
  const extensions = useMemo(() => withComments(richExtensions), []);

  const index = rowIds ? rowIds.indexOf(rowId) : -1;
  const previousId = rowIds && index > 0 ? rowIds[index - 1] : undefined;
  const nextId =
    rowIds && index >= 0 && index < rowIds.length - 1
      ? rowIds[index + 1]
      : undefined;

  // The content of a row is loaded when it is opened.
  useEffect(() => {
    let cancelled = false;
    documents
      .fetch(rowId)
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) {
          setLoadedId(rowId);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [documents, rowId]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        onClose();
      }
    };
    window.document.addEventListener("keydown", handleKeyDown);
    return () => window.document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const panel = (
    <Panel
      $mode={mode}
      role="dialog"
      aria-label={document?.title || t("Untitled")}
    >
      <Header>
        <Tooltip content={t("Close")}>
          <NudeButton aria-label={t("Close")} onClick={onClose}>
            <CloseIcon size={20} />
          </NudeButton>
        </Tooltip>
        {document && (
          <FullLink to={document.path} onClick={onClose}>
            {t("Open as full page")}
          </FullLink>
        )}
        <Spacer />
        {rowIds && (
          <>
            <NudeButton
              aria-label={t("Previous row")}
              disabled={!previousId}
              onClick={() => previousId && onOpenRow(previousId)}
            >
              <Up size={20} />
            </NudeButton>
            <NudeButton
              aria-label={t("Next row")}
              disabled={!nextId}
              onClick={() => nextId && onOpenRow(nextId)}
            >
              <Down size={20} />
            </NudeButton>
          </>
        )}
      </Header>
      <Body>
        {document ? (
          <>
            <PeekTitle
              key={`title:${document.id}`}
              id={document.id}
              title={document.title}
              readOnly={!canUpdate}
              placeholder={t("Untitled")}
            />
            <DocumentProperties document={document} />
            {loadedId === rowId && document.data && (
              <Editor
                key={`editor:${document.id}`}
                id={document.id}
                value={document.data}
                defaultValue={document.data}
                extensions={extensions}
                dir={document.dir}
                readOnly
              />
            )}
          </>
        ) : null}
      </Body>
    </Panel>
  );

  if (mode === "center") {
    return createPortal(
      <Backdrop
        onMouseDown={(event) =>
          event.target === event.currentTarget && onClose()
        }
      >
        {panel}
      </Backdrop>,
      window.document.body
    );
  }
  return createPortal(panel, window.document.body);
});

type TitleProps = {
  id: string;
  title: string;
  readOnly: boolean;
  placeholder: string;
};

/** Edits the title of the row, saving when the input loses focus. */
const PeekTitle = observer(function PeekTitle_({
  id,
  title,
  readOnly,
  placeholder,
}: TitleProps) {
  const { documents } = useStores();
  const [draft, setDraft] = useState(title);
  const [previous, setPrevious] = useState(title);

  // A title changed elsewhere replaces the draft.
  if (previous !== title) {
    setPrevious(title);
    setDraft(title);
  }

  const commit = async () => {
    const next = draft.trim();
    if (next === title) {
      return;
    }
    try {
      const res = await client.post("/documents.update", { id, title: next });
      documents.add(res.data);
    } catch (err) {
      setDraft(title);
      showError(err);
    }
  };

  return (
    <TitleField
      value={draft}
      readOnly={readOnly}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        }
      }}
    />
  );
});

const Backdrop = styled.div`
  position: fixed;
  inset: 0;
  z-index: ${depths.modal};
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
`;

const Panel = styled.div<{ $mode: "side" | "center" }>`
  display: flex;
  flex-direction: column;
  background: ${s("background")};
  color: ${s("text")};
  box-shadow: ${s("menuShadow")};

  ${(props) =>
    props.$mode === "side"
      ? `
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: ${depths.modal};
    width: 560px;
    max-width: 100%;
    border-left: 1px solid ${props.theme.divider};
  `
      : `
    width: 900px;
    max-width: 100%;
    max-height: 90vh;
    border-radius: 8px;
  `}

  @media (max-width: ${breakpoints.tablet - 1}px) {
    ${(props) =>
      props.$mode === "side"
        ? "width: 100%; border-left: 0;"
        : "width: 100%; max-height: 100vh; height: 100%; border-radius: 0;"}
  }
`;

const Header = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 12px;
  border-bottom: 1px solid ${s("divider")};
`;

const Spacer = styled.div`
  flex: 1;
`;

const FullLink = styled(Link)`
  margin-inline-start: 8px;
  font-size: 13px;
  color: ${s("textTertiary")};

  &:hover {
    color: ${s("text")};
  }
`;

const Up = styled(ExpandedIcon)`
  transform: rotate(180deg);
`;

const Down = styled(ExpandedIcon)``;

const Body = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 16px 24px 48px;
`;

const TitleField = styled.input`
  width: 100%;
  margin: 0 0 12px;
  border: 0;
  padding: 0;
  outline: none;
  background: none;
  color: ${s("text")};
  font-size: 32px;
  font-weight: 600;
  line-height: 1.25;

  &::placeholder {
    color: ${s("placeholder")};
  }
`;
