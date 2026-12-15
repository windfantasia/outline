import { observer } from "mobx-react";
import { useMemo, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabaseViewType } from "@shared/types";
import { DocumentIcon } from "~/components/Icons/DocumentIcon";
import Button from "~/components/Button";
import type { DatabaseView } from "~/stores/DatabaseStore";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import {
  Message,
  TextButton,
  mobileQuery,
  showError,
  type ViewProps,
} from "./common";
import { RowValues } from "./RowValues";
import { PeekLink } from "./PeekLink";
import { isPlainClick, useRowPeek } from "./RowPeekContext";
import { useRowColorBackground } from "./useRowColorBackground";
import usePagedRows from "./usePagedRows";
import { viewProperties } from "./viewProperties";

/**
 * Displays rows as lines, each with the icon and title of the document on the
 * left and the values of the shown properties on the right.
 */
const ListView = observer(function ListView_({
  document: databaseDocument,
  view,
  properties,
  filters,
  filterOperator,
  sorts,
}: ViewProps) {
  const { t } = useTranslation();
  const { database, documents } = useStores();
  const can = usePolicy(databaseDocument);
  const { openRow } = useRowPeek();
  const { rowIds, loaded, hasMore, loadMore, addRow } = usePagedRows(
    databaseDocument.id,
    {
      filters,
      filterOperator,
      sorts,
    }
  );

  const shown = useMemo(
    () =>
      viewProperties(
        properties,
        DatabaseViewType.List,
        view.config.visiblePropertyIds
      ),
    [properties, view.config.visiblePropertyIds]
  );
  const ids = rowIds.filter((id) => documents.get(id));

  // Pressing a link or a control inside the line does what it does itself.
  const handleClick = (
    ev: MouseEvent<HTMLDivElement>,
    id: string,
    rowIds: string[]
  ) => {
    if (
      isPlainClick(ev) &&
      !(ev.target as HTMLElement).closest("a, button, input, [role=button]")
    ) {
      openRow(id, rowIds);
    }
  };

  const handleAdd = async () => {
    try {
      addRow(
        await database.createRow(databaseDocument.id, { viewId: view.id })
      );
    } catch (err) {
      showError(err);
    }
  };

  return (
    <>
      <Lines>
        {ids.map((id) => {
          const document = documents.get(id);
          return (
            <ColoredLine
              key={id}
              view={view}
              rowId={id}
              onClick={(ev) => handleClick(ev, id, ids)}
            >
              <Title to={document?.path ?? ""} rowId={id} rowIds={ids}>
                <DocumentIcon size={18} empty={document?.isEmpty} />
                <span>{document?.title || t("Untitled")}</span>
              </Title>
              <Values>
                <RowValues documentId={id} properties={shown} />
              </Values>
            </ColoredLine>
          );
        })}
      </Lines>
      {loaded && ids.length === 0 && !hasMore && (
        <Message>{t("No rows match this view.")}</Message>
      )}
      <Footer>
        {can.createChildDocument && (
          <TextButton type="button" onClick={() => void handleAdd()}>
            {t("+ New")}
          </TextButton>
        )}
        {hasMore && (
          <Button neutral onClick={() => void loadMore()}>
            {t("Load more")}
          </Button>
        )}
      </Footer>
    </>
  );
});

type ColoredLineProps = {
  view: DatabaseView;
  rowId: string;
  onClick: (ev: MouseEvent<HTMLDivElement>) => void;
  children: React.ReactNode;
};

/**
 * A line of the list, tinted with the color the color rules of the view give
 * the row. It reads the values of the row itself, so a change re-renders this
 * line and not the whole list.
 */
const ColoredLine = observer(function ColoredLine_({
  view,
  rowId,
  onClick,
  children,
}: ColoredLineProps) {
  const background = useRowColorBackground(view, rowId);
  return (
    <Line $background={background} onClick={onClick}>
      {children}
    </Line>
  );
});

const Lines = styled.div`
  display: flex;
  flex-direction: column;
`;

const Line = styled.div<{ $background?: string }>`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 34px;
  padding: 4px 8px;
  border-bottom: 1px solid ${s("divider")};
  color: ${s("text")};
  background: ${(props) => props.$background ?? "transparent"};
  cursor: var(--pointer);

  &:hover {
    background: ${s("backgroundSecondary")};
  }

  ${mobileQuery} {
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    gap: 2px;
  }
`;

const Title = styled(PeekLink)`
  display: flex;
  align-items: center;
  flex: 1 1 40%;
  gap: 8px;
  min-width: 0;
  font-size: 14px;
  font-weight: 500;
  color: inherit;

  svg {
    flex: 0 0 auto;
    color: ${s("textTertiary")};
  }

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  ${mobileQuery} {
    flex: 0 0 auto;
  }
`;

const Values = styled.span`
  display: flex;
  align-items: center;
  flex: 0 1 auto;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 4px 12px;
  min-width: 0;

  ${mobileQuery} {
    justify-content: flex-start;
    padding-left: 26px;
  }
`;

const Footer = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 8px 0 32px;
`;

export default ListView;
