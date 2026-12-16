/** The address of the page that shows a document inside another document. */
const embedBasePath = "/embed/document";

const documentPathPattern = /^\/doc\/([A-Za-z0-9-]+)$/;

/**
 * The query parameter that tells the address of an embed apart from a plain
 * link to a document. Markdown holds an embed as its address only, so without
 * it every link on a line of its own would turn into an embed.
 */
const embedParam = "embed";

function readDocumentUrl(href: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(href.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return undefined;
  }
  return documentPathPattern.test(url.pathname) ? url : undefined;
}

/**
 * Marks the address of a document as one to embed. A database view keeps its
 * own address, which is already told apart by the view.
 *
 * @param href the address of the document.
 * @returns the address to store in the embed, or the same address when it is
 * not the address of a document.
 */
export function toDocumentEmbedUrl(href: string): string {
  const url = readDocumentUrl(href);
  if (!url || url.searchParams.has("view")) {
    return href;
  }
  return `${url.origin}${url.pathname}?${embedParam}=1`;
}

/**
 * Tells whether an address was marked as a document to embed.
 *
 * @param href the address to check.
 * @returns true if the address is a document address with the mark.
 */
export function isDocumentEmbedUrl(href: string): boolean {
  return readDocumentUrl(href)?.searchParams.get(embedParam) === "1";
}

/**
 * Reads the document of an address on the given origin.
 *
 * @param href the address of the embed.
 * @param origin the origin of the site, such as `window.location.origin`.
 * @returns the slug of the document, or undefined when the address is not a
 * document address of the same site.
 */
export function parseDocumentEmbedUrl(
  href: string,
  origin: string
): string | undefined {
  const url = readDocumentUrl(href);
  return url?.origin === origin
    ? url.pathname.match(documentPathPattern)?.[1]
    : undefined;
}

/**
 * Builds the path of the page that shows a document without the navigation of
 * the app.
 *
 * @param slug the slug of the document.
 * @returns a path on the same site, to use as the source of a frame.
 */
export function documentEmbedPath(slug: string): string {
  return `${embedBasePath}/${encodeURIComponent(slug)}`;
}

/**
 * Tells whether a page can show an embedded document in a frame. A page that
 * is in a frame itself cannot, so that documents that embed each other do not
 * load forever, and neither can a shared page, whose visitor may not be
 * signed in.
 *
 * @param pathname the path of the page that holds the embed.
 * @returns false if the embed must be shown as a link instead.
 */
export function canFrameDocument(pathname: string): boolean {
  return !/^\/(embed|s|share)\//.test(pathname);
}
