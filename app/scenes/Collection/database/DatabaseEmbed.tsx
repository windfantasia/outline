import { observer } from "mobx-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useParams } from "react-router-dom";
import styled from "styled-components";
import {
  embedHeightMessage,
  embedReadyMessage,
  isViewId,
  readEmbedEditable,
} from "@shared/editor/embeds/databaseViewUrl";
import { s } from "@shared/styles";
import useStores from "~/hooks/useStores";
import { documentPath } from "~/utils/routeHelpers";
import Database from "./Database";

/** The least height reported to the document, so that popovers are not cut. */
const minReportedHeight = 420;

/**
 * The page that a database view of a document is shown with, in a frame. It
 * has no sidebar or header of the app, only the title of the document above
 * the database, and it reports its height to the document that holds it.
 */
const DatabaseEmbed = observer(function DatabaseEmbed_() {
  const { t } = useTranslation();
  const { documents } = useStores();
  const { documentSlug = "" } = useParams<{ documentSlug?: string }>();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const viewId = params.get("view") ?? undefined;
  const source = params.get("source");
  const sourceViewId = isViewId(source) ? source : undefined;
  const document = documents.get(documentSlug);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // Whether the document that holds the frame can change the embed, which it
  // tells the frame once the frame is ready.
  const [parentEditable, setParentEditable] = useState(false);

  useEffect(() => {
    if (window.parent === window) {
      return;
    }
    const handleMessage = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin ||
        event.source !== window.parent
      ) {
        return;
      }
      const editable = readEmbedEditable(event.data);
      if (editable !== undefined) {
        setParentEditable(editable);
      }
    };
    window.addEventListener("message", handleMessage);
    window.parent.postMessage(
      { type: embedReadyMessage },
      window.location.origin
    );
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  useEffect(() => {
    let stale = false;
    setFailed(false);
    documents.fetch(documentSlug).catch(() => {
      if (!stale) {
        setFailed(true);
      }
    });
    return () => {
      stale = true;
    };
  }, [documents, documentSlug]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || window.parent === window) {
      return;
    }
    const report = () => {
      const height = Math.max(
        minReportedHeight,
        Math.ceil(root.getBoundingClientRect().height)
      );
      window.parent.postMessage(
        { type: embedHeightMessage, height },
        window.location.origin
      );
    };
    const resize = new ResizeObserver(report);
    resize.observe(root);
    report();
    return () => resize.disconnect();
  }, [document, failed]);

  if (!document) {
    return (
      <Root ref={rootRef}>
        <Status>
          {failed ? t("You do not have access to this database") : t("Loading")}
        </Status>
      </Root>
    );
  }

  return (
    <Root ref={rootRef}>
      <Header href={documentPath(document)} target="_top">
        <span>{document.title || t("Untitled")}</span>
      </Header>
      <Database
        document={document}
        embedded
        viewId={viewId}
        sourceViewId={sourceViewId}
        parentEditable={parentEditable}
      />
    </Root>
  );
});

const Root = styled.div`
  background: ${s("background")};
  color: ${s("text")};
  margin: 0;
  padding: 0;
`;

const Status = styled.div`
  padding: 16px 0;
  color: ${s("textTertiary")};
  font-size: 14px;
`;

const Header = styled.a`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  font-size: 14px;
  font-weight: 500;
  color: ${s("textSecondary")};
  text-decoration: none;

  &:hover {
    color: ${s("text")};
  }

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;

export default DatabaseEmbed;
