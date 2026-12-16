import type MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import { isDocumentEmbedUrl } from "../embeds/documentUrl";

/**
 * The address of a database view, the path of the document of the database,
 * `/doc/<slug>`, with a `view` query parameter that holds the id of the view,
 * on any host. The parameter is required, so that a link to a document is
 * never read as a view. The embed itself only shows views of its own site and
 * falls back to a link for others.
 */
const databaseViewPattern =
  /^https?:\/\/[^/?#\s]+\/doc\/[A-Za-z0-9-]+\?(?:[^#\s]*&)?view=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:&[^#\s]*)?$/i;

/** Tells whether an address is one of a database view or an embedded document. */
const isEmbedAddress = (value: string) =>
  databaseViewPattern.test(value) || isDocumentEmbedUrl(value);

/** Undoes the escaping of underscores the embed is written to markdown with. */
const normalize = (value: string) => value.trim().replace(/%5F/gi, "_");

/**
 * Tells the address a paragraph links to when the paragraph holds nothing but
 * the address of a database view or of an embedded document: either a link whose text is the address
 * itself, which is how an embed is written to markdown, or the bare address.
 *
 * @param inline the inline token of the paragraph.
 * @returns the address, undefined when the paragraph is anything else.
 */
function embedHref(inline: Token): string | undefined {
  const children = (inline.children ?? []).filter(
    (child) => !(child.type === "text" && !child.content)
  );
  // The address written on its own, without the link syntax.
  if (children.length === 1 && children[0].type === "text") {
    const address = normalize(children[0].content);
    return isEmbedAddress(address) ? address : undefined;
  }
  if (children.length !== 3) {
    return undefined;
  }
  const [open, text, close] = children;
  if (
    open.type !== "link_open" ||
    text.type !== "text" ||
    close.type !== "link_close"
  ) {
    return undefined;
  }

  const href = open.attrGet("href") ?? "";
  if (normalize(text.content) !== normalize(href)) {
    return undefined;
  }
  return isEmbedAddress(normalize(href)) ? normalize(href) : undefined;
}

/**
 * Reads a paragraph that only holds the address of a database view or of an
 * embedded document as an embed, so that an embed survives being written to markdown and
 * read back, and can be inserted by writing markdown.
 *
 * @param md the markdown parser to add the rule to.
 */
export default function databaseViewsRule(md: MarkdownIt) {
  md.core.ruler.push("database_views", (state) => {
    const tokens = state.tokens;

    for (let i = 1; i < tokens.length - 1; i++) {
      if (
        tokens[i].type !== "inline" ||
        tokens[i - 1].type !== "paragraph_open" ||
        tokens[i + 1].type !== "paragraph_close" ||
        // A paragraph inside a list item or a quote is left as a link.
        tokens[i - 1].level !== 0
      ) {
        continue;
      }

      const href = embedHref(tokens[i]);
      if (!href) {
        continue;
      }

      const token = new state.Token("embed", "iframe", 0);
      token.attrSet("href", href);
      token.block = true;
      tokens.splice(i - 1, 3, token);
      i -= 1;
    }

    return false;
  });
}
