import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { DatabaseRelatedDocument } from "@shared/types";
import useStores from "~/hooks/useStores";
import type { ChartItem } from "./chartLayout";
import { Message, TextButton } from "./common";
import { PeekLink } from "./PeekLink";

/** The most rows listed for a group. */
const rowLimit = 50;

type Props = {
  /** The database the chart is of. */
  databaseId: string;
  /** The chart view. */
  viewId: string;
  /** The group whose rows are listed. */
  group: ChartItem;
  /** The text rows are searched for, empty when there is no search. */
  query: string;
  /** Changes when the chart is calculated again, to list the rows again. */
  refreshKey: number;
  /** Called to close the list. */
  onClose: () => void;
};

/**
 * The rows of a group of a chart, listed below the chart when a bar, point or
 * slice is chosen. A row opens the way rows of the other views do.
 */
export function ChartRows({
  databaseId,
  viewId,
  group,
  query,
  refreshKey,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  const [rows, setRows] = useState<DatabaseRelatedDocument[]>();
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    let active = true;
    database
      .chartRows(databaseId, viewId, group.id, {
        query: query || undefined,
        limit: rowLimit,
      })
      .then((items) => {
        if (active) {
          setRows(items);
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [database, databaseId, viewId, group.id, query, refreshKey]);

  const ids = rows?.map((row) => row.id);

  return (
    <Panel
      aria-label={t("Rows of {{ name }}", { name: group.label })}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onClose();
        }
      }}
    >
      <Header>
        <Heading ref={heading} tabIndex={-1}>
          <Swatch style={{ background: group.color }} />
          {group.label}
        </Heading>
        <TextButton type="button" onClick={onClose}>
          {t("Close")}
        </TextButton>
      </Header>
      {failed && <Message>{t("The rows could not be loaded.")}</Message>}
      {!failed && !rows && <Message>{t("Loading…")}</Message>}
      {rows && rows.length === 0 && <Message>{t("No rows")}</Message>}
      {rows && rows.length > 0 && (
        <List>
          {rows.map((row) => (
            <li key={row.id}>
              <PeekLink to={row.path} rowId={row.id} rowIds={ids}>
                {row.icon && <span aria-hidden="true">{row.icon} </span>}
                {row.title || t("Untitled")}
              </PeekLink>
            </li>
          ))}
        </List>
      )}
      {rows && group.count > rows.length && (
        <Note>
          {t("Showing the first {{ count }} of {{ total }} rows.", {
            count: rows.length,
            total: group.count,
          })}
        </Note>
      )}
    </Panel>
  );
}

const Panel = styled.section`
  margin-top: 16px;
  border: 1px solid ${s("divider")};
  border-radius: 8px;
  padding: 8px 12px;
  max-width: 480px;
`;

const Header = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
`;

const Heading = styled.h3`
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  overflow-wrap: anywhere;

  &:focus {
    outline: none;
  }
`;

const Swatch = styled.span`
  flex-shrink: 0;
  width: 10px;
  height: 10px;
  border-radius: 2px;
`;

const List = styled.ul`
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
  max-height: 280px;
  overflow-y: auto;

  li {
    padding: 4px 0;
    font-size: 14px;
    overflow-wrap: anywhere;
  }

  a {
    color: ${s("text")};
  }

  a:hover {
    text-decoration: underline;
  }
`;

const Note = styled.p`
  margin: 8px 0 0;
  font-size: 12px;
  color: ${s("textTertiary")};
`;
