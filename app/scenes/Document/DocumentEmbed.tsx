import { observer } from "mobx-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import styled from "styled-components";
import { embedHeightMessage } from "@shared/editor/embeds/databaseViewUrl";
import CodeWordBreak from "@shared/editor/extensions/CodeWordBreak";
import { richExtensions, withComments } from "@shared/editor/nodes";
import { s } from "@shared/styles";
import { isInternalUrl } from "@shared/utils/urls";
import Editor from "~/components/Editor";
import useStores from "~/hooks/useStores";
import Database from "~/scenes/Collection/database/Database";
import { documentPath } from "~/utils/routeHelpers";

/** The least height reported for a database, so that its menus are not cut. */
const minDatabaseHeight = 420;

const extensions = [CodeWordBreak, ...withComments(richExtensions)];

/**
 * Opens the links of the embedded document to other pages of the app in the
 * whole window, or in a new tab with a modifier key. Without it the app would
 * load them inside the frame.
 *
 * @param event the click, before the editor handles it.
 */
function handleLinkClick(event: MouseEvent) {
  const link =
    event.target instanceof Element ? event.target.closest("a") : undefined;
  const href = link?.getAttribute("href");
  if (!link || !href || href.startsWith("#") || !isInternalUrl(href)) {
    return;
  }
  const url = new URL(link.href);
  if (url.pathname.startsWith("/api/")) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  const newTab =
    event.button === 1 || event.metaKey || event.ctrlKey || event.shiftKey;
  window.open(url.href, newTab ? "_blank" : "_top");
}

/**
 * The page that a document is shown with inside another document, in a frame.
 * It has no sidebar or header of the app, only the title above the body, which
 * is read only, and it reports its height to the document that holds it.
 */
const DocumentEmbed = observer(function DocumentEmbed_() {
  const { t } = useTranslation();
  const { documents, database } = useStores();
  const { documentSlug = "" } = useParams<{ documentSlug?: string }>();
  const document = documents.get(documentSlug);
  const collectionId = document?.collectionId;
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Changes of the document do not reach the frame while it is open, so it is
  // loaded again when the user comes back to the page.
  useEffect(() => {
    let stale = false;
    const load = () => {
      documents.fetch(documentSlug, { force: true }).then(
        () => {
          if (!stale) {
            setFailed(false);
            setLoaded(true);
          }
        },
        () => {
          if (!stale) {
            setFailed(true);
          }
        }
      );
    };
    const handleVisibility = () => {
      if (window.document.visibilityState === "visible") {
        load();
      }
    };
    load();
    window.document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      stale = true;
      window.document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [documents, documentSlug]);

  // Whether the document is a database is known once the databases of its
  // collection are loaded.
  useEffect(() => {
    if (collectionId) {
      void database.fetchDatabasesIfNeeded(collectionId).catch(() => undefined);
    }
  }, [database, collectionId]);

  const ready = !!document && loaded && !failed;
  const isDatabase = !!document && database.isDatabase(document.id);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || window.parent === window) {
      return;
    }
    const report = () =>
      window.parent.postMessage(
        {
          type: embedHeightMessage,
          height: Math.max(
            isDatabase ? minDatabaseHeight : 0,
            Math.ceil(root.getBoundingClientRect().height)
          ),
        },
        window.location.origin
      );
    const resize = new ResizeObserver(report);
    resize.observe(root);
    report();
    return () => resize.disconnect();
  }, [ready, isDatabase]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    root.addEventListener("click", handleLinkClick, true);
    root.addEventListener("auxclick", handleLinkClick, true);
    return () => {
      root.removeEventListener("click", handleLinkClick, true);
      root.removeEventListener("auxclick", handleLinkClick, true);
    };
  }, [ready]);

  if (!ready) {
    return (
      <Root ref={rootRef}>
        <Status>
          {failed ? t("You do not have access to this document") : t("Loading")}
        </Status>
      </Root>
    );
  }

  return (
    <Root ref={rootRef}>
      <Title href={documentPath(document)} target="_top">
        {document.displayTitle}
      </Title>
      {isDatabase ? (
        <Database document={document} embedded />
      ) : (
        <Editor
          key={`${document.id}:${document.updatedAt}`}
          defaultValue={document.data}
          extensions={extensions}
          dir={document.dir}
          readOnly
        />
      )}
    </Root>
  );
});

const Root = styled.div`
  // Contains the margins of the body, so that the height includes them, and
  // wide tables, which would bring up scrollbars around the page.
  overflow: hidden;
  background: ${s("background")};
  color: ${s("text")};
  padding: 12px 20px;
`;

const Status = styled.div`
  color: ${s("textTertiary")};
  font-size: 14px;
`;

const Title = styled.a`
  display: block;
  margin-bottom: 8px;
  font-size: 14px;
  font-weight: 500;
  color: ${s("textSecondary")};
  text-decoration: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;

  &:hover {
    color: ${s("text")};
  }
`;

export default DocumentEmbed;
