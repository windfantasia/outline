import * as React from "react";
import type { EmbedProps } from ".";
import {
  changeEmbedView,
  embedEditableMessage,
  embedHeightMessage,
  embedPath,
  isEmbedReadyMessage,
  parseDatabaseViewUrl,
  readEmbedViewChange,
} from "./databaseViewUrl";

type Props = EmbedProps & {
  /**
   * Called with a new address for the embed. Without it the page in the frame
   * cannot change the view the embed shows.
   */
  onChangeHref?: (href: string) => void;
};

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
    type !== embedHeightMessage ||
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
  const { onChangeHref } = props;
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const [height, setHeight] = React.useState(defaultHeight);
  const [available, setAvailable] = React.useState(0);

  // The page in the frame may only change the view when the document can be
  // edited and the address of the embed can be written.
  const editable = props.isEditable && !!onChangeHref;

  const target = React.useMemo(
    () => parseDatabaseViewUrl(href, window.location.origin),
    [href]
  );

  const sendEditable = React.useCallback(() => {
    frameRef.current?.contentWindow?.postMessage(
      { type: embedEditableMessage, editable },
      window.location.origin
    );
  }, [editable]);

  React.useEffect(() => {
    if (!target) {
      return;
    }
    const handleMessage = (event: MessageEvent) => {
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
        return;
      }
      if (isEmbedReadyMessage(event.data)) {
        sendEditable();
        return;
      }
      const change = readEmbedViewChange(event.data);
      if (!change || !editable || !onChangeHref) {
        return;
      }
      const nextHref = changeEmbedView(href, change);
      if (nextHref && nextHref !== href) {
        onChangeHref(nextHref);
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [target, href, editable, onChangeHref, sendEditable]);

  // The page in the frame asks once it listens, and is told again whenever
  // the document becomes editable or read only.
  React.useEffect(() => {
    sendEditable();
  }, [sendEditable]);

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
