import * as React from "react";
import Frame from "../components/Frame";
import type { EmbedProps as Props } from ".";
import { embedPath, parseDatabaseViewUrl } from "./databaseViewUrl";

const defaultHeight = 480;
const minHeight = 240;
const maxHeight = 1200;

// The page is of our own site, so it keeps its origin, and it may take the
// whole window to a document when the user clicks a row.
const sandbox =
  "allow-same-origin allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-downloads allow-storage-access-by-user-activation allow-top-navigation-by-user-activation";

/**
 * Reads the height that the page in the frame reports.
 *
 * @param data the data of a message event.
 * @returns the height clamped to the allowed range, or undefined when the
 * data is not a height message.
 */
function readHeight(data: unknown): number | undefined {
  if (typeof data !== "object" || data === null) {
    return undefined;
  }
  const { type, height } = data as { type?: unknown; height?: unknown };
  if (
    type !== "database-embed-height" ||
    typeof height !== "number" ||
    !Number.isFinite(height)
  ) {
    return undefined;
  }
  return Math.min(maxHeight, Math.max(minHeight, Math.round(height)));
}

/**
 * Shows a database view of this site inside a document, in a frame that loads
 * the page of the view without the navigation of the app. An address of
 * another site is shown as a link.
 */
function DatabaseView(props: Props) {
  const { href } = props.attrs;
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = React.useState(defaultHeight);

  const target = React.useMemo(
    () => parseDatabaseViewUrl(href, window.location.origin),
    [href]
  );

  React.useEffect(() => {
    if (!target) {
      return;
    }
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin ||
        !frameRef.current ||
        event.source !== frameRef.current.contentWindow
      ) {
        return;
      }
      const next = readHeight(event.data);
      if (next !== undefined) {
        setHeight(next);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [target]);

  if (!target) {
    return <FallbackLink href={href} />;
  }

  return (
    <Frame
      ref={frameRef}
      src={embedPath(target)}
      sandbox={sandbox}
      className={props.isSelected ? "ProseMirror-selectednode" : ""}
      width="100%"
      height={`${height}px`}
      title="Database"
    />
  );
}

/** A plain link for an address that is not a database view of this site. */
function FallbackLink({ href }: { href: string }) {
  let safe = false;
  try {
    const { protocol } = new URL(href);
    safe = protocol === "http:" || protocol === "https:";
  } catch {
    safe = false;
  }

  return safe ? (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {href}
    </a>
  ) : (
    <span>{href}</span>
  );
}

export default DatabaseView;
