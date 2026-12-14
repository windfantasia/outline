import * as React from "react";
import type { EmbedProps as Props } from ".";
import { embedPath, parseDatabaseViewUrl } from "./databaseViewUrl";

const defaultHeight = 480;
/**
 * The least width the page is laid out at, just above the width at which the
 * app switches to its layout for phones. A document column is often a little
 * narrower than that, so the frame is then laid out at this width and scaled
 * down to fit.
 */
const desktopWidth = 760;
/** Below this width the page is shown as is, in its layout for phones. */
const scaleFromWidth = 560;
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
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const [height, setHeight] = React.useState(defaultHeight);
  const [available, setAvailable] = React.useState(0);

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

  React.useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!target || !wrapper) {
      return;
    }
    const measure = () => setAvailable(wrapper.getBoundingClientRect().width);
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);
    measure();
    return () => observer.disconnect();
  }, [target]);

  if (!target) {
    return <FallbackLink href={href} />;
  }

  const scaled = available >= scaleFromWidth && available < desktopWidth;
  const scale = scaled ? available / desktopWidth : 1;

  // The height the page reports is the whole of its content, so the frame
  // never scrolls, and it is not the height the embed node was resized to.
  return (
    <div
      ref={wrapperRef}
      className={props.isSelected ? "ProseMirror-selectednode" : ""}
      style={{
        width: "100%",
        height: Math.ceil(height * scale),
        overflow: "hidden",
        borderRadius: 6,
      }}
    >
      <iframe
        ref={frameRef}
        src={embedPath(target)}
        sandbox={sandbox}
        title="Database"
        loading="lazy"
        style={{
          display: "block",
          border: 0,
          width: scaled ? desktopWidth : "100%",
          height,
          transform: scaled ? `scale(${scale})` : undefined,
          transformOrigin: "top left",
        }}
      />
    </div>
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
