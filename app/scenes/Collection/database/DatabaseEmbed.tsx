import { observer } from "mobx-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useParams } from "react-router-dom";
import styled from "styled-components";
import { s } from "@shared/styles";
import CollectionIcon from "~/components/Icons/CollectionIcon";
import useStores from "~/hooks/useStores";
import { collectionPath } from "~/utils/routeHelpers";
import { CollectionTab } from "../components/Navigation";
import Database from "./Database";

/** The least height reported to the document, so that popovers are not cut. */
const minReportedHeight = 420;

/**
 * The page that a database view of a document is shown with, in a frame. It
 * has no sidebar or header of the app, only the name of the collection above
 * the database, and it reports its height to the document that holds it.
 */
const DatabaseEmbed = observer(function DatabaseEmbed_() {
  const { t } = useTranslation();
  const { collections } = useStores();
  const { collectionSlug = "" } = useParams<{ collectionSlug?: string }>();
  const location = useLocation();
  const viewId = new URLSearchParams(location.search).get("view") ?? undefined;
  const collection = collections.get(collectionSlug);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stale = false;
    setFailed(false);
    collections.fetch(collectionSlug).catch(() => {
      if (!stale) {
        setFailed(true);
      }
    });
    return () => {
      stale = true;
    };
  }, [collections, collectionSlug]);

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
        { type: "database-embed-height", height },
        window.location.origin
      );
    };
    const resize = new ResizeObserver(report);
    resize.observe(root);
    report();
    return () => resize.disconnect();
  }, [collection, failed]);

  if (!collection) {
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
      <Header
        href={collectionPath(collection, CollectionTab.Database)}
        target="_top"
      >
        <CollectionIcon collection={collection} size={18} />
        <span>{collection.name}</span>
      </Header>
      <Database collection={collection} embedded viewId={viewId} />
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
