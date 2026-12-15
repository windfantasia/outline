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
};

/**
 * Reads the address of a database view, `/doc/<slug>` with a required `view`
 * parameter, on the given origin. A plain link to a document is not one.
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
  return { slug: match[1], viewId: view };
}

/**
 * Builds the path of the page that shows a database view without the
 * navigation of the app. Other parts of the original address are dropped.
 *
 * @param target the document slug and view id to show.
 * @returns a path on the same site, to use as the source of a frame.
 */
export function embedPath(target: DatabaseViewTarget): string {
  const path = `${embedBasePath}/${encodeURIComponent(target.slug)}`;
  return `${path}?view=${encodeURIComponent(target.viewId)}`;
}
