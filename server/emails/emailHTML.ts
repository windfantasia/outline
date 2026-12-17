import { parseToRgb } from "polished";

/** The width of the content of an email, in pixels. */
export const emailWidth = 550;

/** The width used when the content includes a table, which needs more room. */
const emailWidthWithTable = 760;

/** The room taken by the border and padding around a content preview. */
const previewInset = 34;

const textColor = "#111319";
const mutedColor = "#66778F";
const borderColor = "#DAE1E9";
const panelColor = "#F4F7FA";
const insertedColor = "#D9ECDD";
const deletedColor = "#FFECEA";
const monospace = "Consolas,Menlo,'Courier New',monospace";

const panelStyle = `padding:8px 12px;background-color:${panelColor};color:${textColor}`;

/** Properties kept from the document, with the property to write them as. */
const authorProperties: Record<string, string | undefined> = {
  color: "color",
  "background-color": "background-color",
  "text-align": "text-align",
  "--cell-bg-color": "background-color",
  "--cell-text-color": "color",
};

/** The color of the bar beside a notice, by its style. */
const noticeColors: Record<string, string> = {
  info: "#3181E3",
  success: "#3AD984",
  tip: "#F5BE31",
  warning: "#D73A49",
};

/** Elements that only work or make sense in the editor. */
const removedSelector = [
  "style",
  "script",
  "link",
  "meta",
  "button",
  "svg",
  "iframe",
  ".ProseMirror-separator",
  ".ProseMirror-trailingBreak",
  ".heading-position-anchor",
  ".heading-anchor",
  ".code-block-toggle",
].join(",");

/**
 * Styles by selector, applied in order so that later entries take precedence.
 * Desktop Outlook lays out emails with Word, which has no support for
 * positioning, flexbox, CSS variables or colors with transparency.
 */
const styles: [string, string][] = [
  ["p", "margin:0 0 8px 0"],
  ["h1", "margin:16px 0 8px 0;font-size:24px;font-weight:bold"],
  ["h2", "margin:16px 0 8px 0;font-size:20px;font-weight:bold"],
  ["h3", "margin:12px 0 6px 0;font-size:17px;font-weight:bold"],
  ["h4,h5,h6", "margin:12px 0 6px 0;font-size:16px;font-weight:bold"],
  ["ul,ol", "margin:0 0 8px 0;padding:0 0 0 24px"],
  ["li", "margin:0 0 4px 0"],
  ["a", "color:#0366D6;text-decoration:underline"],
  ["hr", `border:0;border-top:1px solid ${borderColor};margin:16px 0`],
  ["code", `font-family:${monospace};font-size:14px`],
  [".mention", "font-weight:bold"],
  [
    "td[data-cell],th[data-cell]",
    `border:1px solid ${borderColor};padding:6px 8px;vertical-align:top;font-size:14px;word-break:break-word`,
  ],
  [
    "th[data-cell]",
    `background-color:${panelColor};font-weight:bold;text-align:left`,
  ],
  ["[data-cell] p", "margin:0 0 4px 0"],
  ["[data-cell] ul,[data-cell] ol", "margin:0;padding:0 0 0 18px"],
  ["li > p", "margin:0"],
  [".diff-context-break", `color:${mutedColor};padding:4px 0`],
  [
    ".diff-insertion,.diff-node-insertion,.diff-modification,.diff-node-modification",
    `background-color:${insertedColor}`,
  ],
  [
    ".diff-deletion,.diff-node-deletion",
    `background-color:${deletedColor};color:${mutedColor};text-decoration:line-through`,
  ],
];

/**
 * Converts the HTML of a document, rendered without styles, to HTML that email
 * clients can display. The styles of the editor are not usable in emails, so
 * the few that are needed are set on the elements instead.
 *
 * @param html The HTML of a document or a diff between documents.
 * @returns The HTML to place within the body of an email.
 */
export async function toEmailHTML(html: string): Promise<string> {
  // Loaded lazily to keep jsdom off the startup path.
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM(html);

  try {
    const doc = dom.window.document;
    const root = doc.querySelector("#content") ?? doc.body;

    // Formulas are laid out with a stylesheet, show their source instead.
    root.querySelectorAll(".katex").forEach((el) => {
      const source = el.querySelector("annotation")?.textContent;
      el.replaceWith(doc.createTextNode(source ?? el.textContent ?? ""));
    });

    const width = emailWidthFor(root.innerHTML) - previewInset;
    convertTables(root);
    convertCheckboxLists(root);
    root.querySelectorAll(removedSelector).forEach((el) => el.remove());
    root.querySelectorAll("[style]").forEach(keepAuthorStyle);
    convertPanels(root);
    limitImages(root, width);
    applyStyles(root);

    return root.innerHTML;
  } finally {
    dom.window.close();
  }
}

/**
 * Returns the width an email needs for the content it previews.
 *
 * @param html The HTML of the preview, if any.
 * @returns The width in pixels.
 */
export function emailWidthFor(html: string | undefined) {
  // Tables used for layout have a role, those of a document do not.
  return html && /<table(?![^>]*role="presentation")/.test(html)
    ? emailWidthWithTable
    : emailWidth;
}

/** Sets the email styles, formatting chosen by the author takes precedence. */
function applyStyles(root: Element) {
  const result = new Map<Element, string[]>();
  for (const [selector, style] of styles) {
    root.querySelectorAll(selector).forEach((el) => {
      result.set(el, [...(result.get(el) ?? []), style]);
    });
  }
  result.forEach((declarations, el) => {
    const own = el.getAttribute("style");
    el.setAttribute("style", [...declarations, own].filter(Boolean).join(";"));
  });
}

/**
 * Reduces the style attribute to the formatting chosen by the author, with the
 * colors written in a form every client understands.
 */
function keepAuthorStyle(el: Element) {
  const kept: string[] = [];
  for (const declaration of (el.getAttribute("style") ?? "").split(";")) {
    const index = declaration.indexOf(":");
    const name = authorProperties[declaration.slice(0, index).trim()];
    const value = declaration.slice(index + 1).trim();
    const result = name === "text-align" ? value : name && toOpaqueColor(value);
    if (result) {
      kept.push(`${name}:${result}`);
    }
  }

  if (kept.length) {
    el.setAttribute("style", kept.join(";"));
  } else {
    el.removeAttribute("style");
  }
}

/** Returns the color blended with a white background, as a hex value. */
function toOpaqueColor(value: string) {
  const fallback = /^var\([^,]+,(.+)\)$/.exec(value)?.[1].trim() ?? value;
  try {
    const color = parseToRgb(fallback);
    const alpha = "alpha" in color ? color.alpha : 1;
    return `#${[color.red, color.green, color.blue]
      .map((channel) =>
        Math.round(channel * alpha + 255 * (1 - alpha))
          .toString(16)
          .padStart(2, "0")
      )
      .join("")}`;
  } catch {
    return undefined;
  }
}

/**
 * Fits tables to the width of the email. Columns keep their proportions, as
 * their widths in the document are usually more than an email has room for.
 */
function convertTables(root: Element) {
  root.querySelectorAll("table").forEach((table) => {
    const columns = Array.from(table.querySelectorAll("col"));
    const widths = columns.map((col) => parseFloat(col.style.width) || 0);
    const total = widths.reduce((sum, width) => sum + width, 0);

    table.removeAttribute("style");
    table.setAttribute("width", "100%");
    table.setAttribute("cellspacing", "0");
    table.setAttribute("cellpadding", "0");
    table.setAttribute("border", "0");
    table.style.borderCollapse = "collapse";

    const cells = Array.from(table.querySelectorAll("td,th"));
    cells.forEach((cell) => cell.setAttribute("data-cell", ""));

    if (
      widths.length &&
      widths.every((width) => width > 0) &&
      cells.every((cell) => !cell.hasAttribute("rowspan"))
    ) {
      const percent = widths.map(
        (width) => `${Math.round((width / total) * 100)}%`
      );
      columns.forEach((col, i) => col.setAttribute("width", percent[i]));
      table.querySelectorAll("tr").forEach((row) => {
        if (row.children.length === percent.length) {
          Array.from(row.children).forEach((cell, i) =>
            cell.setAttribute("width", percent[i])
          );
        }
      });
    }
  });
}

/** Replaces checkboxes, which are drawn with vector graphics, with symbols. */
function convertCheckboxLists(root: Element) {
  const doc = root.ownerDocument;

  root.querySelectorAll("li[data-type='checkbox_item']").forEach((item) => {
    const checked =
      item.querySelector("[role='checkbox']")?.getAttribute("aria-checked") ===
      "true";
    item.querySelector("[role='checkbox']")?.remove();
    const target = item.querySelector("p") ?? item;
    target.prepend(doc.createTextNode(checked ? "☑ " : "☐ "));
  });

  // A list would show a bullet beside the symbol.
  root
    .querySelectorAll("ul.checkbox_list, ul.checkbox_list > li")
    .forEach((el) => {
      const div = doc.createElement("div");
      div.className = el.className;
      div.append(...Array.from(el.childNodes));
      el.replaceWith(div);
    });
}

/** Replaces blocks with a background or bar with a table of a single cell. */
function convertPanels(root: Element) {
  const doc = root.ownerDocument;

  root
    .querySelectorAll(".notice-block, .code-block, blockquote")
    .forEach((block) => {
      const code = block.classList.contains("code-block");
      const style = Object.keys(noticeColors).find((name) =>
        block.classList.contains(name)
      );
      const bar = `border-left:3px solid ${style ? noticeColors[style] : borderColor}`;

      const table = doc.createElement("table");
      table.setAttribute("role", "presentation");
      table.setAttribute("width", "100%");
      table.setAttribute("cellspacing", "0");
      table.setAttribute("cellpadding", "0");
      table.setAttribute("border", "0");
      table.setAttribute("style", "margin:0 0 8px 0");

      const cell = table.insertRow().insertCell();
      cell.setAttribute(
        "style",
        block.nodeName === "BLOCKQUOTE"
          ? `padding:4px 12px;${bar}`
          : code
            ? panelStyle
            : `${panelStyle};${bar}`
      );
      cell.append(...Array.from(block.childNodes));
      block.replaceWith(table);
    });

  // Preformatted text does not wrap in every client, and would widen the email.
  root.querySelectorAll("pre").forEach((pre) => {
    const walker = doc.createTreeWalker(pre, 4 /* NodeFilter.SHOW_TEXT */);
    const texts: Node[] = [];
    while (walker.nextNode()) {
      texts.push(walker.currentNode);
    }
    texts.forEach((text) => {
      const nodes: (Node | string)[] = [];
      (text.textContent ?? "").split("\n").forEach((line, i) => {
        if (i > 0) {
          nodes.push(doc.createElement("br"));
        }
        nodes.push(line.replace(/ {2}/g, "\u00a0 ").replace(/^ /, "\u00a0"));
      });
      (text as ChildNode).replaceWith(...nodes);
    });
    const div = doc.createElement("div");
    div.append(...Array.from(pre.childNodes));
    pre.replaceWith(div);
  });
}

/** Scales images down to the width of the email. */
function limitImages(root: Element, available: number) {
  root.querySelectorAll("img").forEach((img) => {
    const width = parseInt(img.getAttribute("width") ?? "", 10);
    const height = parseInt(img.getAttribute("height") ?? "", 10);

    // Within a table the width of the column is not known, assume a narrow one.
    const limit = img.closest("[data-cell]") ? available / 4 : available;

    img.removeAttribute("height");
    if (!width || width > limit) {
      img.setAttribute(
        "width",
        String(Math.round(width ? limit : Math.min(limit, 480)))
      );
    } else if (height) {
      img.setAttribute("height", String(height));
    }
    img.setAttribute("style", "max-width:100%");
  });
}
