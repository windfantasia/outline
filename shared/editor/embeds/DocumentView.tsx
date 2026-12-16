import * as React from "react";
import styled from "styled-components";
import { s } from "../../styles";
import type { EmbedProps } from ".";
import FallbackLink from "./FallbackLink";
import { readEmbedHeight } from "./databaseViewUrl";
import {
  canFrameDocument,
  documentEmbedPath,
  parseDocumentEmbedUrl,
} from "./documentUrl";

const defaultHeight = 160;
const minHeight = 60;
/** A document taller than this scrolls inside the frame. */
const maxHeight = 20000;

// The page is of our own site, so it keeps its origin, and it may take the
// whole window to a document when the user clicks a link.
const sandbox =
  "allow-same-origin allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-downloads allow-storage-access-by-user-activation allow-top-navigation-by-user-activation";

/**
 * Shows the body of another document of this site inside a document, read
 * only, in a frame that is as tall as the body. The page in the frame loads
 * the document as the user who looks at it, so it shows nothing that the user
 * cannot open.
 */
function DocumentView({ attrs, isSelected }: EmbedProps) {
  const { href } = attrs;
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = React.useState(defaultHeight);

  const slug = React.useMemo(
    () =>
      canFrameDocument(window.location.pathname)
        ? parseDocumentEmbedUrl(href, window.location.origin)
        : undefined,
    [href]
  );

  React.useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin ||
        !frameRef.current ||
        event.source !== frameRef.current.contentWindow
      ) {
        return;
      }
      const next = readEmbedHeight(event.data, minHeight, maxHeight);
      if (next !== undefined) {
        setHeight(next);
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  if (!slug) {
    return <FallbackLink href={href} />;
  }

  return (
    <Wrapper className={isSelected ? "ProseMirror-selectednode" : ""}>
      <iframe
        ref={frameRef}
        src={documentEmbedPath(slug)}
        sandbox={sandbox}
        title="Document"
        loading="lazy"
        style={{ display: "block", border: 0, width: "100%", height }}
      />
    </Wrapper>
  );
}

const Wrapper = styled.div`
  width: 100%;
  overflow: hidden;
  border: 1px solid ${s("divider")};
  border-radius: 8px;
`;

export default DocumentView;
