import type { ProsemirrorData } from "@shared/types";

const imagePattern = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)/;

/**
 * Returns the address of the first image of a markdown text.
 *
 * @param text the markdown text of a document.
 * @returns the url of the first `![…](url)` image, or undefined if none.
 */
export function firstImage(text: string): string | undefined {
  return imagePattern.exec(text)?.[1];
}

/**
 * Returns the beginning of a markdown text as plain text, without markdown
 * symbols, images or link syntax.
 *
 * @param text the markdown text of a document.
 * @param length the most characters to return.
 * @returns the plain text, cut to the length, with spaces for line breaks.
 */
export function excerpt(text: string, length = 160): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>\n]+>/g, " ")
    .replace(/^\s{0,3}(#{1,6}|>+|[-*+]|\d+\.)\s+(\[[ xX]\]\s+)?/gm, "")
    .replace(/^\s*([-*_]\s*){3,}$/gm, " ")
    .replace(/[*_~`|\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > length ? `${plain.slice(0, length).trimEnd()}…` : plain;
}

/**
 * Returns the address of the first image of a document.
 *
 * @param data the document as ProseMirror JSON.
 * @returns the source of the first image node, or undefined if none.
 */
export function firstImageOf(
  data: ProsemirrorData | undefined
): string | undefined {
  if (!data) {
    return undefined;
  }
  if (data.type === "image") {
    const src = data.attrs?.src;
    return typeof src === "string" && src ? src : undefined;
  }
  for (const child of data.content ?? []) {
    const src = firstImageOf(child);
    if (src) {
      return src;
    }
  }
  return undefined;
}

/**
 * Returns the beginning of the text of a document.
 *
 * @param data the document as ProseMirror JSON.
 * @param length the most characters to return.
 * @returns the text of the blocks in order, cut to the length.
 */
export function excerptOf(
  data: ProsemirrorData | undefined,
  length = 160
): string {
  const parts: string[] = [];
  let size = 0;
  // Set when the walk stopped early, so the text goes on past what was read.
  let cut = false;

  const walk = (node: ProsemirrorData) => {
    if (size > length) {
      cut = true;
      return;
    }
    if (node.text) {
      parts.push(node.text);
      size += node.text.length;
    }
    const children = node.content ?? [];
    children.forEach(walk);
    // Blocks are told apart by a space, inline nodes run together.
    if (children.length > 0 && node.type !== "text") {
      parts.push(" ");
      size += 1;
    }
  };

  if (data) {
    walk(data);
  }
  const plain = parts.join("").replace(/\s+/g, " ").trim();
  return cut || plain.length > length
    ? `${plain.slice(0, length).trimEnd()}…`
    : plain;
}
