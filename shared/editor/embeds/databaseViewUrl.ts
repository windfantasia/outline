/** The address of the page that shows a database view inside a document. */
const embedBasePath = "/embed/database";

const slugPattern = /^[A-Za-z0-9-]+$/;

const viewIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const databasePathPattern = /^\/doc\/([A-Za-z0-9-]+)$/;

/** The parts of a database view address that an embed is built from. */
export type DatabaseViewTarget = {
  /** The slug of the database document, made of letters, digits and hyphens. */
  slug: string;
  /** The id of the view to show, in the shape of a UUID. */
  viewId: string;
  /**
   * The id of the view that a linked view of the embed was copied from, kept
   * so that the embed can return to it.
   */
  sourceViewId?: string;
};

/** The message a database embed frame sends with the height of its content. */
export const embedHeightMessage = "database-embed-height";

/** The message a database embed frame sends once it listens for messages. */
export const embedReadyMessage = "database-embed-ready";

/** The message a document sends to tell a frame whether the embed may change. */
export const embedEditableMessage = "database-embed-editable";

/** The message a database embed frame sends to show another view. */
export const embedViewMessage = "database-embed-view";

/**
 * Tells whether a value is in the shape of a view id.
 *
 * @param value the value to check.
 * @returns true if the value is a string in the shape of a UUID.
 */
export function isViewId(value: unknown): value is string {
  return typeof value === "string" && viewIdPattern.test(value);
}

/**
 * Reads the type of a message from another window.
 *
 * @param data the data of a message event.
 * @returns the type, or undefined when the data is not an object with one.
 */
function messageType(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null || !("type" in data)) {
    return undefined;
  }
  return typeof data.type === "string" ? data.type : undefined;
}

/**
 * Tells whether a message is the one a frame sends once it listens.
 *
 * @param data the data of a message event.
 * @returns true if the data is a ready message.
 */
export function isEmbedReadyMessage(data: unknown): boolean {
  return messageType(data) === embedReadyMessage;
}

/**
 * Reads the height that the page in a frame reports.
 *
 * @param data the data of a message event.
 * @param min the least height to return.
 * @param max the greatest height to return.
 * @returns the height clamped to the allowed range, or undefined when the
 * data is not a height message.
 */
export function readEmbedHeight(
  data: unknown,
  min: number,
  max: number
): number | undefined {
  if (
    messageType(data) !== embedHeightMessage ||
    typeof data !== "object" ||
    data === null ||
    !("height" in data) ||
    typeof data.height !== "number" ||
    !Number.isFinite(data.height)
  ) {
    return undefined;
  }
  return Math.min(max, Math.max(min, Math.round(data.height)));
}

/**
 * Reads whether the embed may change from a message of the document.
 *
 * @param data the data of a message event.
 * @returns whether the embed may change, or undefined when the data is not
 * such a message.
 */
export function readEmbedEditable(data: unknown): boolean | undefined {
  if (
    messageType(data) !== embedEditableMessage ||
    typeof data !== "object" ||
    data === null ||
    !("editable" in data) ||
    typeof data.editable !== "boolean"
  ) {
    return undefined;
  }
  return data.editable;
}

/** The view that a frame asks the embed to show. */
export type EmbedViewChange = {
  /** The id of the view to show. */
  viewId: string;
  /** The id of the view that the view to show was copied from, if any. */
  sourceViewId?: string;
};

/**
 * Reads the view that a frame asks the embed to show.
 *
 * @param data the data of a message event.
 * @returns the view ids, or undefined when the data is not such a message or
 * an id is not in the shape of a UUID.
 */
export function readEmbedViewChange(
  data: unknown
): EmbedViewChange | undefined {
  if (
    messageType(data) !== embedViewMessage ||
    typeof data !== "object" ||
    data === null ||
    !("viewId" in data) ||
    !isViewId(data.viewId)
  ) {
    return undefined;
  }
  if (!("sourceViewId" in data) || data.sourceViewId === undefined) {
    return { viewId: data.viewId };
  }
  if (!isViewId(data.sourceViewId)) {
    return undefined;
  }
  return { viewId: data.viewId, sourceViewId: data.sourceViewId };
}

/**
 * Changes the view of a database view address. The other parts of the
 * address are kept.
 *
 * @param href the address of the embed.
 * @param change the view to show, and the view it was copied from, which is
 * removed from the address when unset.
 * @returns the changed address, or undefined when the address cannot be read.
 */
export function changeEmbedView(
  href: string,
  change: EmbedViewChange
): string | undefined {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }
  url.searchParams.set("view", change.viewId);
  if (change.sourceViewId) {
    url.searchParams.set("source", change.sourceViewId);
  } else {
    url.searchParams.delete("source");
  }
  return url.toString();
}

/**
 * Reads the address of a database view, `/doc/<slug>` with a required `view`
 * parameter, on the given origin. A plain link to a document is not one. An
 * optional `source` parameter holds the view that a linked view was copied
 * from.
 *
 * @param href the address that was pasted into the document.
 * @param origin the origin of the site, such as `window.location.origin`.
 * @returns the document slug and view id, or undefined when the address is
 * not a database view address of the same site.
 */
export function parseDatabaseViewUrl(
  href: string,
  origin: string
): DatabaseViewTarget | undefined {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return undefined;
  }
  if (url.origin !== origin) {
    return undefined;
  }

  const match = url.pathname.match(databasePathPattern);
  if (!match || !slugPattern.test(match[1])) {
    return undefined;
  }

  const view = url.searchParams.get("view");
  if (!view || !viewIdPattern.test(view)) {
    return undefined;
  }
  const source = url.searchParams.get("source");
  return isViewId(source)
    ? { slug: match[1], viewId: view, sourceViewId: source }
    : { slug: match[1], viewId: view };
}

/**
 * Builds the path of the page that shows a database view without the
 * navigation of the app. Other parts of the original address are dropped.
 *
 * @param target the document slug and view id to show, with the view a
 * linked view was copied from.
 * @returns a path on the same site, to use as the source of a frame.
 */
export function embedPath(target: DatabaseViewTarget): string {
  const path = `${embedBasePath}/${encodeURIComponent(target.slug)}`;
  const view = `${path}?view=${encodeURIComponent(target.viewId)}`;
  return target.sourceViewId
    ? `${view}&source=${encodeURIComponent(target.sourceViewId)}`
    : view;
}
